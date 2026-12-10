import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { toOpportunity } from '../src/ingest/connex.js';
import { countyFipsForAgency } from '../src/ingest/counties.js';
import { createTestDb, MIGRATIONS_DIR, migrationFiles } from './d1.js';

const PROVENANCE = [
  'source_id',
  'source_record_id',
  'fetched_at',
  'source_as_of',
  'content_hash',
  'first_seen_at',
  'changed_at',
  'removed_at',
];

const STORED_TABLES = [
  'parcels',
  'licenses',
  'opportunities',
  'contract_awards',
  'permits',
  'inspections',
  'business_licenses',
  'environmental_sites',
  'payments',
  'meetings',
];

const ALL_TABLES = [
  ...STORED_TABLES,
  'agencies',
  'ingest_state',
  'live_cache',
  'parcel_sales',
  'license_events',
  'award_bidders',
  'permit_contacts',
  'inspection_violations',
  'license_contacts',
  'meeting_bills',
  'people_index',
  'customers',
  'api_keys',
  'usage',
  'watch_items',
  'ingest_ticks',
  'normalize_state',
].sort();

async function columns(db: D1Database, table: string): Promise<string[]> {
  const { results } = await db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all<{ name: string }>();
  return results.map((row) => row.name);
}

async function indexedColumns(db: D1Database, table: string): Promise<string[][]> {
  const { results } = await db.prepare(`SELECT name FROM pragma_index_list('${table}')`).all<{ name: string }>();
  const lists: string[][] = [];
  for (const { name } of results) {
    const info = await db.prepare(`SELECT name FROM pragma_index_info('${name}')`).all<{ name: string }>();
    lists.push(info.results.map((row) => row.name));
  }
  return lists;
}

// A database migrated up to, not including, `file`, and a step that applies `file` and the rest.
function migratedBefore(file: string) {
  const db = new DatabaseSync(':memory:');
  const files = migrationFiles();
  const at = files.indexOf(file);
  if (at === -1) throw new Error(`no migration ${file}`);
  for (const name of files.slice(0, at)) db.exec(readFileSync(join(MIGRATIONS_DIR, name), 'utf8'));
  const migrateRest = () => {
    for (const name of files.slice(at)) db.exec(readFileSync(join(MIGRATIONS_DIR, name), 'utf8'));
  };
  return { db, migrateRest };
}

const PROVENANCE_VALUES = "'2026-12-06T00:00:00Z', NULL, 'abcd', '2026-12-06T00:00:00Z', '2026-12-06T00:00:00Z'";

function insertPermit(db: D1Database, recordId: string, status = 'issued') {
  return db
    .prepare(
      `INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
        permit_number, status) VALUES ('logis-epermits', ?, ${PROVENANCE_VALUES}, ?, ?)`,
    )
    .bind(recordId, recordId, status)
    .run();
}

describe('migrations', () => {
  it('are numbered from 0001 with no gaps', () => {
    const numbers = migrationFiles().map((file) => Number(file.slice(0, 4)));
    expect(numbers).toEqual(numbers.map((_, index) => index + 1));
    for (const file of migrationFiles()) expect(file).toMatch(/^\d{4}_[a-z0-9_]+\.sql$/);
  });

  it('create every table in docs/schema/normalized.md', async () => {
    const db = createTestDb();
    const { results } = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all<{ name: string }>();
    expect(results.map((row) => row.name)).toEqual(ALL_TABLES);
  });

  it.each(STORED_TABLES)('give %s the provenance columns, a source key and change indexes', async (table) => {
    const db = createTestDb();
    expect(await columns(db, table)).toEqual(expect.arrayContaining(PROVENANCE));
    const indexes = await indexedColumns(db, table);
    expect(indexes).toContainEqual(['source_id', 'source_record_id']);
    expect(indexes).toContainEqual(['changed_at']);
    expect(indexes).toContainEqual(['first_seen_at']);
  });

  it('index the permit dates new_permits lists by', async () => {
    const indexes = await indexedColumns(createTestDb(), 'permits');
    expect(indexes).toContainEqual(['issued_on']);
    expect(indexes).toContainEqual(['applied_on']);
  });

  it("index meetings by date and agency, and drop a meeting's bills with it", async () => {
    const db = createTestDb();
    const indexes = await indexedColumns(db, 'meetings');
    expect(indexes).toContainEqual(['meeting_date']);
    expect(indexes).toContainEqual(['agency_id', 'meeting_date']);
    expect(await indexedColumns(db, 'meeting_bills')).toContainEqual(['bill', 'session_year']);
    const meeting = await db
      .prepare(
        `INSERT INTO meetings (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          chamber, meeting_date) VALUES ('leg-schedule', 'h_1', ${PROVENANCE_VALUES}, 'house', '2026-03-17')`,
      )
      .run();
    await db
      .prepare("INSERT INTO meeting_bills (source_id, meeting_id, bill, session_year) VALUES ('leg-schedule', ?, 'HF1316', 2026)")
      .bind(meeting.meta.last_row_id)
      .run();
    await db.prepare("DELETE FROM meetings WHERE source_record_id = 'h_1'").run();
    expect(await db.prepare('SELECT COUNT(*) AS n FROM meeting_bills').first('n')).toBe(0);
  });

  it('refuse a meeting chamber outside house, senate and joint', async () => {
    const insert = createTestDb()
      .prepare(
        `INSERT INTO meetings (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          chamber) VALUES ('leg-schedule', 'x_1', ${PROVENANCE_VALUES}, 'council')`,
      )
      .run();
    await expect(insert).rejects.toThrow(/CHECK/);
  });

  it('let an upsert on the source key change nothing when the hash is the same', async () => {
    const db = createTestDb();
    await insertPermit(db, 'MG1');
    const upsert = await db
      .prepare(
        `INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
          permit_number, status) VALUES ('logis-epermits', 'MG1', '2026-12-07T00:00:00Z', NULL, 'abcd',
          '2026-12-07T00:00:00Z', '2026-12-07T00:00:00Z', 'MG1', 'issued')
         ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at,
           changed_at = excluded.changed_at WHERE permits.content_hash != excluded.content_hash`,
      )
      .run();
    expect(upsert.meta.changes).toBe(0);
    expect(await db.prepare("SELECT changed_at FROM permits WHERE source_record_id = 'MG1'").first('changed_at')).toBe(
      '2026-12-06T00:00:00Z',
    );
  });

  it('reject a status outside the enum', async () => {
    const db = createTestDb();
    await expect(insertPermit(db, 'MG2', 'done')).rejects.toThrow(/CHECK constraint failed/);
  });

  const LICENSE = `INSERT INTO licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
    changed_at, license_number, holder_kind, status) VALUES ('dli-licenses', 'BC1', ${PROVENANCE_VALUES}, 'BC1'`;
  const OPPORTUNITY = `INSERT INTO opportunities (source_id, source_record_id, fetched_at, source_as_of, content_hash,
    first_seen_at, changed_at, title, solicitation_type, status) VALUES ('connex', '1', ${PROVENANCE_VALUES}, 'T'`;
  const PERSON = `INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id,
    first_seen_at) VALUES ('A', 'A'`;

  it.each([
    ['licenses.holder_kind', `${LICENSE}, 'firm', 'issued')`],
    ['licenses.status', `${LICENSE}, 'business', 'LICENSED')`],
    ['opportunities.solicitation_type', `${OPPORTUNITY}, 'itb', 'open')`],
    ['opportunities.status', `${OPPORTUNITY}, 'bid', 'posted')`],
    ['people_index.entity_kind', `${PERSON}, 'company', 'awardee', 'contract_awards', 1, 'connex', 'x')`],
    ['people_index.role', `${PERSON}, 'business', 'officer', 'contract_awards', 1, 'connex', 'x')`],
    ['agencies.level', "INSERT INTO agencies (agency_id, name, level) VALUES ('a', 'A', 'township')"],
    ['license_events.event', "INSERT INTO license_events (license_number, event, observed_at) VALUES ('BC1', 'renewed', 'x')"],
  ])('reject a value outside the %s enum', async (_, sql) => {
    const db = createTestDb();
    await expect(db.prepare(sql).run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it('accept the documented enum values', async () => {
    const db = createTestDb();
    await db.prepare(`${LICENSE}, 'business', 'issued')`).run();
    await db.prepare(`${OPPORTUNITY}, 'bid', 'open')`).run();
    await db.prepare(`${PERSON}, 'business', 'awardee', 'contract_awards', 1, 'connex', 'x')`).run();
    const { meta } = await insertPermit(db, 'MG4');
    const role = "INSERT INTO permit_contacts (source_id, permit_id, role, name) VALUES ('logis-epermits', ?, ?, 'Acme')";
    await db.prepare(role).bind(meta.last_row_id, 'licensed_professional').run();
    await expect(db.prepare(role).bind(meta.last_row_id, 'architect').run()).rejects.toThrow(/CHECK constraint failed/);
  });

  it('keep one sale per parcel and date', async () => {
    const db = createTestDb();
    const sale = "INSERT INTO parcel_sales (state_pin, sale_date, sale_value_cents, source_id) VALUES ('27053-1', '2026-01-02', NULL, 'm')";
    await db.prepare(sale).run();
    await expect(db.prepare(sale).run()).rejects.toThrow(/UNIQUE/);
  });

  it('delete a permit with its contacts', async () => {
    const db = createTestDb();
    const { meta } = await insertPermit(db, 'MG3');
    await db
      .prepare("INSERT INTO permit_contacts (source_id, permit_id, role, name) VALUES ('logis-epermits', ?, 'contractor', 'Acme')")
      .bind(meta.last_row_id)
      .run();
    await db.prepare('DELETE FROM permits WHERE id = ?').bind(meta.last_row_id).run();
    expect(await db.prepare('SELECT count(*) AS n FROM permit_contacts').first('n')).toBe(0);
  });

  const BUSINESS_LICENSE = `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash,
    first_seen_at, changed_at, category, status) VALUES ('minneapolis-licenses', ?, ${PROVENANCE_VALUES}, ?, ?)`;

  it.each([
    ['business_licenses.category', BUSINESS_LICENSE, ['L1', 'bar', 'active']],
    ['business_licenses.status', BUSINESS_LICENSE, ['L1', 'liquor', 'LICENSED']],
    [
      'environmental_sites.active',
      `INSERT INTO environmental_sites (source_id, source_record_id, fetched_at, source_as_of,
      content_hash, first_seen_at, changed_at, site_id, active) VALUES ('mpca-wimn', '1', ${PROVENANCE_VALUES}, '1', ?)`,
      [2],
    ],
  ])('reject a value outside the %s enum', async (_, sql, values) => {
    await expect(
      createTestDb()
        .prepare(sql)
        .bind(...values)
        .run(),
    ).rejects.toThrow(/CHECK constraint failed/);
  });

  it('delete a business license with its contacts and check the contact role', async () => {
    const db = createTestDb();
    const { meta } = await db.prepare(BUSINESS_LICENSE).bind('L2', 'rental', 'active').run();
    const contact =
      "INSERT INTO license_contacts (source_id, business_license_id, role, name) VALUES ('minneapolis-licenses', ?, ?, 'Jane Doe')";
    await db.prepare(contact).bind(meta.last_row_id, 'owner').run();
    await db.prepare(contact).bind(meta.last_row_id, 'other').run();
    await expect(db.prepare(contact).bind(meta.last_row_id, 'tenant').run()).rejects.toThrow(/CHECK constraint failed/);
    await db.prepare('DELETE FROM business_licenses WHERE id = ?').bind(meta.last_row_id).run();
    expect(await db.prepare('SELECT count(*) AS n FROM license_contacts').first('n')).toBe(0);
    expect(await indexedColumns(db, 'license_contacts')).toEqual(expect.arrayContaining([['business_license_id'], ['name_norm']]));
  });

  it('keep existing license_contacts rows when 0011 rebuilds the table', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    const files = migrationFiles();
    const rebuild = files.indexOf('0011_license_contacts_other.sql');
    for (const file of files.slice(0, rebuild)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    db.exec(`INSERT INTO business_licenses (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at,
      changed_at, category, status) VALUES (5, 'minneapolis-licenses', 'L1', 'x', 'x', 'x', 'x', 'rental', 'active')`);
    db.exec(`INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm, address)
      VALUES ('minneapolis-licenses', 5, 'owner', 'Owner', 'Jane Doe', 'JANE DOE', '1 Main St')`);
    for (const file of files.slice(rebuild)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    expect({ ...db.prepare('SELECT * FROM license_contacts').get() }).toEqual({
      id: 1,
      source_id: 'minneapolis-licenses',
      business_license_id: 5,
      role: 'owner',
      role_raw: 'Owner',
      name: 'Jane Doe',
      name_norm: 'JANE DOE',
      address: '1 Main St',
    });
  });

  it('give every existing customer its own random upgrade token when 0014 adds the column', () => {
    const db = new DatabaseSync(':memory:');
    const files = migrationFiles();
    const added = files.indexOf('0014_upgrade_tokens.sql');
    for (const file of files.slice(0, added)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    db.exec(`INSERT INTO customers (email, created_at, updated_at) VALUES ('a@example.com', 'x', 'x'), ('b@example.com', 'x', 'x')`);
    for (const file of files.slice(added)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    const tokens = db
      .prepare('SELECT upgrade_token FROM customers ORDER BY id')
      .all()
      .map((row) => row.upgrade_token);
    expect(tokens).toEqual([expect.stringMatching(/^[0-9a-f]{64}$/), expect.stringMatching(/^[0-9a-f]{64}$/)]);
    expect(tokens[0]).not.toBe(tokens[1]);
    expect(() => db.exec(`UPDATE customers SET upgrade_token = '${tokens[0]}' WHERE id = 2`)).toThrow(/UNIQUE constraint failed/);
  });

  it('give customers an alert email and its last send time, and watch items an email cursor, all empty at first', async () => {
    const db = createTestDb();
    expect(await columns(db, 'customers')).toEqual(expect.arrayContaining(['alert_email', 'alert_emailed_at']));
    expect(await columns(db, 'watch_items')).toEqual(expect.arrayContaining(['emailed_at']));
    await db.exec("INSERT INTO customers (email, created_at, updated_at) VALUES ('a@example.com', 'x', 'x')");
    expect(await db.prepare('SELECT alert_email, alert_emailed_at FROM customers').first()).toEqual({
      alert_email: null,
      alert_emailed_at: null,
    });
  });

  it('give ingest_state a skipped-row count and a warning, zero and empty at first', async () => {
    const db = createTestDb();
    await db.exec("INSERT INTO ingest_state (source_id) VALUES ('x')");
    expect(await db.prepare('SELECT rows_skipped, last_warning FROM ingest_state').first()).toEqual({
      rows_skipped: 0,
      last_warning: null,
    });
  });

  it('give ingest_state a pass flag, off at first', async () => {
    const db = createTestDb();
    await db.exec("INSERT INTO ingest_state (source_id) VALUES ('x')");
    expect(await db.prepare('SELECT in_pass FROM ingest_state').first()).toEqual({ in_pass: 0 });
  });

  it('give contract_awards the state contract type and term', async () => {
    const db = createTestDb();
    expect(await columns(db, 'contract_awards')).toEqual(expect.arrayContaining(['contract_type', 'starts_on', 'ends_on']));
    expect(await indexedColumns(db, 'contract_awards')).toContainEqual(['ends_on']);
  });

  it('accept the Part 2 people_index roles and keep the indexes', async () => {
    const db = createTestDb();
    for (const role of ['business_licensee', 'license_officer', 'contract_payee', 'payment_payee', 'case_party']) {
      await db.prepare(`${PERSON}, 'unknown', ?, 'payments', 1, 'mmb-transparency', 'x')`).bind(role).run();
    }
    const indexes = await indexedColumns(db, 'people_index');
    expect(indexes).toEqual(expect.arrayContaining([['name_norm'], ['shared_key'], ['record_table', 'record_id']]));
  });

  it('keep existing people_index rows when 0010 rebuilds the table', () => {
    const db = new DatabaseSync(':memory:');
    const files = migrationFiles();
    const rebuild = files.indexOf('0010_business.sql');
    for (const file of files.slice(0, rebuild)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    db.exec(`INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id,
      source_as_of, first_seen_at, removed_at) VALUES ('Acme Inc', 'ACME', 'business', 'awardee', 'contract_awards', 7, 'V1',
      'connex', '2026-12-01', '2026-12-06T00:00:00Z', NULL)`);
    for (const file of files.slice(rebuild)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    expect({ ...db.prepare('SELECT * FROM people_index').get() }).toEqual({
      id: 1,
      name: 'Acme Inc',
      name_norm: 'ACME',
      entity_kind: 'business',
      role: 'awardee',
      record_table: 'contract_awards',
      record_id: 7,
      shared_key: 'V1',
      source_id: 'connex',
      source_as_of: '2026-12-01',
      first_seen_at: '2026-12-06T00:00:00Z',
      removed_at: null,
    });
  });

  it('clear the Connex ref 0 from awards and their people_index rows in 0018, and nothing else', () => {
    const db = new DatabaseSync(':memory:');
    const files = migrationFiles();
    const repair = files.indexOf('0018_connex_no_ref.sql');
    for (const file of files.slice(0, repair)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    const award = (source: string, id: string, ref: string) =>
      db.exec(`INSERT INTO contract_awards (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
        awardee_name, awardee_ref) VALUES ('${source}', '${id}', 'x', 'h', 'x', '2026-12-01T00:00:00Z', 'A', '${ref}')`);
    const person = (recordId: number, key: string) =>
      db.exec(`INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id,
        first_seen_at) VALUES ('A', 'A', 'business', 'awardee', 'contract_awards', ${recordId}, '${key}', 'connex', 'x')`);
    award('connex', '1', '0');
    award('connex', '2', '241');
    award('mndot-lettings', '3', '0');
    person(1, 'connex:0');
    person(2, 'connex:241');
    for (const file of files.slice(repair)) db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    expect(db.prepare('SELECT source_record_id, awardee_ref, changed_at FROM contract_awards ORDER BY id').all()).toEqual([
      { source_record_id: '1', awardee_ref: null, changed_at: '2026-12-01T00:00:00Z' },
      { source_record_id: '2', awardee_ref: '241', changed_at: '2026-12-01T00:00:00Z' },
      { source_record_id: '3', awardee_ref: '0', changed_at: '2026-12-01T00:00:00Z' },
    ]);
    expect(db.prepare('SELECT record_id, shared_key FROM people_index ORDER BY id').all()).toEqual([
      { record_id: 1, shared_key: null },
      { record_id: 2, shared_key: 'connex:241' },
    ]);
  });

  it('drop every cached live answer in 0021, since the live tools match differently', () => {
    const { db, migrateRest } = migratedBefore('0021_clear_live_cache.sql');
    db.exec("INSERT INTO live_cache (key, body, expires_at) VALUES ('impaired:LAKE MINNETONKA', '{}', '2026-12-10T00:00:00Z')");
    migrateRest();
    expect(db.prepare('SELECT COUNT(*) AS n FROM live_cache').get()).toEqual({ n: 0 });
  });

  it('fill the location of bids stored without one in 0019, and keep a stored one', () => {
    const { db, migrateRest } = migratedBefore('0019_bid_locations.sql');
    const bid = (source: string, id: string, agency: string, city: string | null = null, county: string | null = null) =>
      db
        .prepare(`INSERT INTO opportunities (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, title,
          solicitation_type, status, agency_id, city_name, county_fips) VALUES (?, ?, 'x', 'h', 'x', 'c', 'T', 'bid', 'open', ?, ?, ?)`)
        .run(source, id, agency, city, county);
    bid('washington-county-bids', 'w', 'county-washington');
    bid('maple-grove-bids', 'm', 'city-maple-grove');
    bid('lakeville-bids', 'l', 'city-lakeville');
    bid('blaine-bids', 'b', 'city-blaine');
    bid('st-cloud-bids', 's', 'city-st-cloud');
    bid('apple-valley-bids', 'a', 'city-apple-valley');
    bid('connex', 'c1', 'county-st-louis', 'Balkan Township');
    bid('connex', 'c2', 'city-duluth');
    bid('connex', 'c3', 'city-example');
    bid('connex', 'c4', 'wsb-consultant');
    bid('connex', 'c5', 'county-ramsey', null, '27053');
    bid('rochester-bids', 'r', 'city-rochester');
    migrateRest();
    expect(db.prepare('SELECT source_record_id AS id, city_name, county_fips, changed_at FROM opportunities ORDER BY id').all()).toEqual([
      { id: 'a', city_name: 'Apple Valley', county_fips: '27037', changed_at: 'c' },
      { id: 'b', city_name: 'Blaine', county_fips: '27003', changed_at: 'c' },
      { id: 'c1', city_name: 'Balkan Township', county_fips: '27137', changed_at: 'c' },
      { id: 'c2', city_name: 'Duluth', county_fips: '27137', changed_at: 'c' },
      { id: 'c3', city_name: null, county_fips: null, changed_at: 'c' },
      { id: 'c4', city_name: null, county_fips: null, changed_at: 'c' },
      { id: 'c5', city_name: null, county_fips: '27053', changed_at: 'c' },
      { id: 'l', city_name: 'Lakeville', county_fips: '27037', changed_at: 'c' },
      { id: 'm', city_name: 'Maple Grove', county_fips: '27053', changed_at: 'c' },
      { id: 'r', city_name: null, county_fips: null, changed_at: 'c' },
      { id: 's', city_name: 'St. Cloud', county_fips: '27145', changed_at: 'c' },
      { id: 'w', city_name: null, county_fips: '27163', changed_at: 'c' },
    ]);
  });

  it('drop "City of" from a stored Connex city and give St. Louis Park its county in 0022', () => {
    const { db, migrateRest } = migratedBefore('0022_connex_city_names.sql');
    const bid = (id: string, agency: string, city: string | null, county: string | null = null) =>
      db
        .prepare(`INSERT INTO opportunities (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, title,
          solicitation_type, status, agency_id, city_name, county_fips) VALUES (?, ?, 'x', 'h', 'x', 'c', 'T', 'bid', 'open', ?, ?, ?)`)
        .run('connex', id, agency, city, county);
    bid('71612', 'city-st-louis-park', 'City of St. Louis Park');
    bid('29695', 'city-st-louis-park', null);
    bid('t', 'county-st-louis', 'Clinton Township', '27137');
    db.prepare(`INSERT INTO opportunities (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, title,
      solicitation_type, status, agency_id, city_name) VALUES ('blaine-bids', 'b', 'x', 'h', 'x', 'c', 'T', 'bid', 'open',
      'city-st-louis-park', 'City of Blaine')`).run();
    migrateRest();
    expect(db.prepare('SELECT source_record_id AS id, city_name, county_fips, changed_at FROM opportunities ORDER BY id').all()).toEqual([
      { id: '29695', city_name: null, county_fips: '27053', changed_at: 'c' },
      { id: '71612', city_name: 'St. Louis Park', county_fips: '27053', changed_at: 'c' },
      { id: 'b', city_name: 'City of Blaine', county_fips: null, changed_at: 'c' },
      { id: 't', city_name: 'Clinton Township', county_fips: '27137', changed_at: 'c' },
    ]);
  });

  it('give stored Blaine extension and escrow milestones their status in 0023, and nothing else', () => {
    const { db, migrateRest } = migratedBefore('0023_blaine_milestones.sql');
    const permit = (source: string, id: string, status: string, raw: string) =>
      db
        .prepare(`INSERT INTO permits (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, permit_number,
          status, status_raw) VALUES (?, ?, 'x', 'h', 'x', 'c', ?, ?, ?)`)
        .run(source, id, id, status, raw);
    permit('blaine-permits', 'a', 'other', 'Issued - 180 Day Extension');
    permit('blaine-permits', 'b', 'other', 'ISSUED - 90 DAY EXTENSION');
    permit('blaine-permits', 'c', 'other', 'Finaled - Pending Escrow');
    permit('blaine-permits', 'd', 'other', 'Closed No Final');
    permit('blaine-permits', 'e', 'other', 'Returned');
    permit('logis-epermits', 'f', 'other', 'Issued - 180 Day Extension');
    migrateRest();
    expect(db.prepare('SELECT source_record_id AS id, status, content_hash, changed_at FROM permits ORDER BY id').all()).toEqual([
      { id: 'a', status: 'issued', content_hash: 'h', changed_at: 'c' },
      { id: 'b', status: 'issued', content_hash: 'h', changed_at: 'c' },
      { id: 'c', status: 'finaled', content_hash: 'h', changed_at: 'c' },
      { id: 'd', status: 'other', content_hash: 'h', changed_at: 'c' },
      { id: 'e', status: 'other', content_hash: 'h', changed_at: 'c' },
      { id: 'f', status: 'other', content_hash: 'h', changed_at: 'c' },
    ]);
  });

  it('close the gap a dropped e-mail address left in stored Apple Valley and Shakopee bids in 0027, and nothing else', () => {
    const { db, migrateRest } = migratedBefore('0027_dropped_address_leftovers.sql');
    const bid = (source: string, id: string, description: string) =>
      db
        .prepare(`INSERT INTO opportunities (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, title,
          solicitation_type, status, description) VALUES (?, ?, 'x', 'h', 'x', 'c', 'T', 'bid', 'closed', ?)`)
        .run(source, id, description);
    bid('apple-valley-bids', '160', 'Jodie Scheidt, at (952)953-2426 or . No bidder questions.');
    bid('apple-valley-bids', '159', 'Submit to Kory Reiners electronically at . Bid security.');
    bid('shakopee-bids', '25', 'Senior Planner at 952-233-9345 or .');
    bid('blaine-bids', '78', 'Call 952 or . Fine.');
    migrateRest();
    expect(db.prepare('SELECT source_record_id AS id, description, changed_at FROM opportunities ORDER BY id').all()).toEqual([
      { id: '159', description: 'Submit to Kory Reiners electronically. Bid security.', changed_at: 'c' },
      { id: '160', description: 'Jodie Scheidt, at (952)953-2426. No bidder questions.', changed_at: 'c' },
      { id: '25', description: 'Senior Planner at 952-233-9345.', changed_at: 'c' },
      { id: '78', description: 'Call 952 or . Fine.', changed_at: 'c' },
    ]);
  });

  it('give stored Blaine permits with no county the one county of the parcels at their address in 0026', () => {
    const { db, migrateRest } = migratedBefore('0026_blaine_permit_counties.sql');
    const parcel = (pin: string, county: string, addressNorm: string, removed: string | null = null) =>
      db
        .prepare(`INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, removed_at,
          state_pin, county_pin, county_fips, address_norm) VALUES ('metrogis-parcels', ?, 'x', 'h', 'x', 'x', ?, ?, ?, ?, ?)`)
        .run(pin, removed, pin, pin, county, addressNorm);
    parcel('1', '27003', '1 A ST|BLAINE');
    parcel('2', '27003', '2 B ST|BLAINE');
    parcel('3', '27123', '2 B ST|BLAINE');
    parcel('4', '27003', '4 D ST|BLAINE', '2026-01-01');
    const permit = (source: string, id: string, addressNorm: string | null, county: string | null = null) =>
      db
        .prepare(`INSERT INTO permits (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, permit_number,
          status, address_norm, county_fips) VALUES (?, ?, 'x', 'h', 'x', 'c', ?, 'issued', ?, ?)`)
        .run(source, id, id, addressNorm, county);
    permit('blaine-permits', 'a', '1 A ST|BLAINE');
    permit('blaine-permits', 'b', '2 B ST|BLAINE');
    permit('blaine-permits', 'c', '1 A ST|BLAINE', '27123');
    permit('blaine-permits', 'd', '4 D ST|BLAINE');
    permit('blaine-permits', 'e', null);
    permit('st-cloud-permits', 'f', '1 A ST|BLAINE');
    migrateRest();
    expect(db.prepare('SELECT source_record_id AS id, county_fips, content_hash, changed_at FROM permits ORDER BY id').all()).toEqual([
      { id: 'a', county_fips: '27003', content_hash: 'h', changed_at: 'c' },
      { id: 'b', county_fips: null, content_hash: 'h', changed_at: 'c' },
      { id: 'c', county_fips: '27123', content_hash: 'h', changed_at: 'c' },
      { id: 'd', county_fips: null, content_hash: 'h', changed_at: 'c' },
      { id: 'e', county_fips: null, content_hash: 'h', changed_at: 'c' },
      { id: 'f', county_fips: null, content_hash: 'h', changed_at: 'c' },
    ]);
  });

  it('give stored Connex bids of the newly mapped cities their county in 0025, and nothing else', () => {
    const { db, migrateRest } = migratedBefore('0025_connex_city_counties.sql');
    const bid = (source: string, id: string, agency: string, county: string | null = null) =>
      db
        .prepare(`INSERT INTO opportunities (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, title,
          solicitation_type, status, agency_id, county_fips) VALUES (?, ?, 'x', 'h', 'x', 'c', 'T', 'bid', 'awarded', ?, ?)`)
        .run(source, id, agency, county);
    bid('connex', 'a', 'city-new-ulm');
    bid('connex', 'b', 'city-st-paul');
    bid('connex', 'c', 'city-coon-rapids');
    bid('connex', 'd', 'city-northfield');
    bid('connex', 'e', 'srf-consultant');
    bid('connex', 'f', 'city-maple-grove', '27999');
    bid('blaine-bids', 'g', 'city-robbinsdale');
    migrateRest();
    expect(db.prepare('SELECT source_record_id AS id, county_fips, changed_at FROM opportunities ORDER BY id').all()).toEqual([
      { id: 'a', county_fips: '27015', changed_at: 'c' },
      { id: 'b', county_fips: '27123', changed_at: 'c' },
      { id: 'c', county_fips: '27003', changed_at: 'c' },
      { id: 'd', county_fips: null, changed_at: 'c' },
      { id: 'e', county_fips: null, changed_at: 'c' },
      { id: 'f', county_fips: '27999', changed_at: 'c' },
      { id: 'g', county_fips: null, changed_at: 'c' },
    ]);
  });

  it('delete only the masked Saint Paul permit contacts in 0024', () => {
    const { db, migrateRest } = migratedBefore('0024_masked_permit_contacts.sql');
    const permit = (source: string) =>
      db
        .prepare(`INSERT INTO permits (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, permit_number,
          status) VALUES (?, ?, 'x', 'h', 'x', 'c', ?, 'issued')`)
        .run(source, source, source).lastInsertRowid;
    const contact = (source: string, permitId: number | bigint, name: string, norm: string | null) =>
      db
        .prepare('INSERT INTO permit_contacts (source_id, permit_id, role, name, name_norm) VALUES (?, ?, ?, ?, ?)')
        .run(source, permitId, 'other', name, norm);
    const stPaul = permit('saint-paul-permits');
    const shakopee = permit('shakopee-permits');
    contact('saint-paul-permits', stPaul, '*******', null);
    contact('saint-paul-permits', stPaul, 'Pat Example', 'PAT EXAMPLE');
    contact('saint-paul-permits', stPaul, 'LLC', null);
    contact('saint-paul-permits', stPaul, '-', null);
    contact('shakopee-permits', shakopee, '*******', null);
    migrateRest();
    expect(db.prepare('SELECT source_id, name FROM permit_contacts ORDER BY id').all()).toEqual([
      { source_id: 'saint-paul-permits', name: 'Pat Example' },
      { source_id: 'saint-paul-permits', name: 'LLC' },
      { source_id: 'saint-paul-permits', name: '-' },
      { source_id: 'shakopee-permits', name: '*******' },
    ]);
  });

  it('give each Connex agency in 0019 the location the Connex loader stores', () => {
    const sql = readFileSync(join(MIGRATIONS_DIR, '0019_bid_locations.sql'), 'utf8');
    const counties = [...sql.matchAll(/WHEN '(county-[a-z-]+)' THEN '(\d+)'/g)];
    expect(counties).toHaveLength(87);
    for (const [, agency, fips] of counties) expect(countyFipsForAgency(agency)).toBe(fips);
    const cityNames = new Map([...sql.matchAll(/WHEN '(city-[a-z-]+)' THEN '([A-Z][A-Za-z. ]+)'/g)].map((match) => [match[1], match[2]]));
    const cityCounties = [...sql.matchAll(/WHEN '(city-[a-z-]+)' THEN '(\d+)'/g)];
    expect(cityCounties).toHaveLength(cityNames.size);
    for (const [, agency, fips] of cityCounties) {
      const row = { id: 1, name: 'T', agency: `City of ${cityNames.get(agency)}, MN`, state: 'Minnesota', number: null };
      expect(toOpportunity({ row, list: 'awarded' }, null)).toMatchObject({
        agency_id: agency,
        city_name: cityNames.get(agency),
        county_fips: fips,
      });
    }
  });

  it('leave the re-normalization to do when 0020 finds stored rows, and finished on an empty database', async () => {
    const { db, migrateRest } = migratedBefore('0020_normalize_rules.sql');
    db.exec(`INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
      VALUES ('A', 'A', 'business', 'awardee', 'contract_awards', 1, 'connex', 'x')`);
    migrateRest();
    expect({ ...db.prepare('SELECT * FROM normalize_state').get() }).toEqual({ id: 1, step: 0, after_id: 0, finished_at: null });
    const empty = await createTestDb().prepare('SELECT step, after_id, finished_at FROM normalize_state').first();
    expect(empty).toEqual({ step: 0, after_id: 0, finished_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/) });
    expect(await createTestDb().prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'").first('n')).toBe(0);
  });

  it('tie each bidder row to exactly one award or opportunity', async () => {
    const db = createTestDb();
    await expect(db.prepare("INSERT INTO award_bidders (source_id, bidder_name) VALUES ('mndot-lettings', 'Acme')").run()).rejects.toThrow(
      /CHECK constraint failed/,
    );
  });
});

describe('test D1 wrapper', () => {
  it('runs a batch in one transaction and rolls back on error', async () => {
    const db = createTestDb();
    const add = db.prepare("INSERT INTO agencies (agency_id, name, level) VALUES (?, 'X', 'city')");
    const results = await db.batch([add.bind('city-a'), add.bind('city-b')]);
    expect(results.map((result) => result.meta.changes)).toEqual([1, 1]);
    await expect(db.batch([add.bind('city-c'), add.bind('city-a')])).rejects.toThrow(/UNIQUE/);
    expect(await db.prepare('SELECT agency_id FROM agencies ORDER BY agency_id').raw()).toEqual([['city-a'], ['city-b']]);
  });

  it('returns null from first() when no row matches, and runs exec', async () => {
    const db = createTestDb();
    await db.exec("INSERT INTO live_cache (key, body, expires_at) VALUES ('k', 'b', '2026-12-06T01:00:00Z')");
    expect(await db.prepare("SELECT * FROM live_cache WHERE key = 'none'").first()).toBeNull();
    expect(await db.prepare("SELECT * FROM live_cache WHERE key = 'k'").first()).toEqual({
      key: 'k',
      body: 'b',
      expires_at: '2026-12-06T01:00:00Z',
    });
  });
});
