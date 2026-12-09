import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface License {
  number: string;
  source_id: string;
  city: string;
  county: string;
  category: string;
  type: string;
  subtype?: string;
  status: string;
  applied_on?: string;
  issued_on?: string;
  first_seen_at: string;
  changed_at: string;
  removed_at?: string;
}

const LICENSES: License[] = [
  {
    number: 'L1',
    source_id: 'saint-paul-licenses',
    city: 'Saint Paul',
    county: '27123',
    category: 'liquor',
    type: 'Liquor On-Sale',
    status: 'active',
    issued_on: '2026-11-20',
    first_seen_at: '2026-11-21T06:00:00Z',
    changed_at: '2026-12-01T06:00:00Z',
  },
  {
    number: 'L2',
    source_id: 'shakopee-licenses',
    city: 'Shakopee',
    county: '27139',
    category: 'rental',
    type: 'Rental License',
    status: 'pending',
    applied_on: '2026-11-01',
    issued_on: '2026-11-20',
    first_seen_at: '2026-11-21T06:00:00Z',
    changed_at: '2026-11-21T06:00:00Z',
  },
  {
    number: 'L3',
    source_id: 'minneapolis-licenses',
    city: 'Minneapolis',
    county: '27053',
    category: 'food',
    type: 'Food',
    subtype: 'Mobile On-Sale',
    status: 'expired',
    issued_on: '2026-10-01',
    first_seen_at: '2026-10-02T06:00:00Z',
    changed_at: '2026-12-05T06:00:00Z',
  },
  {
    number: 'L4',
    source_id: 'roseville-licenses',
    city: 'Roseville',
    county: '27123',
    category: 'trade_card',
    type: 'City Contractor',
    status: 'active',
    first_seen_at: '2026-12-06T06:00:00Z',
    changed_at: '2026-12-06T06:00:00Z',
  },
  {
    number: 'L5',
    source_id: 'saint-paul-licenses',
    city: 'Saint Paul',
    county: '27123',
    category: 'liquor',
    type: 'Liquor Off-Sale',
    status: 'cancelled',
    issued_on: '2026-12-01',
    first_seen_at: '2026-12-02T06:00:00Z',
    changed_at: '2026-12-02T06:00:00Z',
    removed_at: '2026-12-03T06:00:00Z',
  },
];

async function dbWith(licenses: License[]): Promise<D1Database> {
  const db = createTestDb();
  for (const license of licenses) {
    await db
      .prepare(
        `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
          removed_at, license_number, city_name, county_fips, category, license_type, license_subtype, name, status,
          status_raw, applied_on, issued_on, detail_url)
        VALUES (?1, ?2, '2026-12-06T08:00:00Z', 'hash', ?3, ?4, ?5, ?2, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12, ?13, ?14, ?15)`,
      )
      .bind(
        license.source_id,
        license.number,
        license.first_seen_at,
        license.changed_at,
        license.removed_at ?? null,
        license.city,
        license.county,
        license.category,
        license.type,
        license.subtype ?? null,
        `Business ${license.number}`,
        license.status,
        license.applied_on ?? null,
        license.issued_on ?? null,
        license.number === 'L1' ? 'https://example.test/license/L1' : null,
      )
      .run();
  }
  await db
    .prepare(
      `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm, address)
      SELECT source_id, id, 'owner', 'Owner', 'Doe Jane', 'DOE JANE', '1 Main St' FROM business_licenses WHERE license_number = 'L1'`,
    )
    .run();
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_new_business_licenses', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { licenses: Record<string, unknown>[]; next_cursor: string | null };
}

const numbers = (result: ToolResult) => body(result).licenses.map((license) => license.license_number);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_new_business_licenses', () => {
  it('lists licenses issued since a date, newest first, leaving out undated and removed ones', async () => {
    const result = await call(await dbWith(LICENSES), { since: '2026-11-01' });
    expect(result.isError).toBeFalsy();
    expect(numbers(result)).toEqual(['L2', 'L1']);
    expect(body(result).next_cursor).toBeNull();
  });

  it('gives each license its dates, contacts and source', async () => {
    const [license] = body(await call(await dbWith(LICENSES), { since: '2026-11-01', city: 'saint paul' })).licenses;
    expect(license).toEqual({
      first_seen_at: '2026-11-21T06:00:00Z',
      changed_at: '2026-12-01T06:00:00Z',
      license_number: 'L1',
      business_ref: null,
      agency_id: null,
      city_name: 'Saint Paul',
      category: 'liquor',
      license_type: 'Liquor On-Sale',
      license_subtype: null,
      name: 'Business L1',
      dba_name: null,
      entity_form: null,
      status: 'active',
      status_raw: 'active',
      applied_on: null,
      issued_on: '2026-11-20',
      expires_on: null,
      address: null,
      zip: null,
      state_pin: null,
      units: null,
      contacts: [{ role: 'owner', role_raw: 'Owner', name: 'Doe Jane', address: '1 Main St' }],
      source: {
        id: 'saint-paul-licenses',
        name: SOURCE_INFO['saint-paul-licenses'].name,
        link: 'https://example.test/license/L1',
        as_of: '2026-12-06T08:00:00Z',
      },
    });
  });

  it('applies since to the applied, first-seen or changed date', async () => {
    const db = await dbWith(LICENSES);
    expect(numbers(await call(db, { since: '2026-10-01', date: 'applied' }))).toEqual(['L2']);
    expect(numbers(await call(db, { since: '2026-12-01', date: 'first_seen' }))).toEqual(['L4']);
    expect(numbers(await call(db, { since: '2026-12-01', date: 'changed' }))).toEqual(['L4', 'L3', 'L1']);
  });

  it('filters by city, county, category, type words and status', async () => {
    const db = await dbWith(LICENSES);
    const since = '2026-01-01';
    expect(numbers(await call(db, { since, county_fips: '27139' }))).toEqual(['L2']);
    expect(numbers(await call(db, { since, category: 'food' }))).toEqual(['L3']);
    expect(numbers(await call(db, { since, type: 'on-sale' }))).toEqual(['L1', 'L3']);
    expect(numbers(await call(db, { since, type: '100%' }))).toEqual([]);
    expect(numbers(await call(db, { since, status: 'expired' }))).toEqual(['L3']);
    expect(numbers(await call(db, { since, date: 'changed', city: 'Roseville', category: 'trade_card' }))).toEqual(['L4']);
  });

  it('matches type words with hyphens and slashes read as spaces, on both sides', async () => {
    const db = await dbWith(LICENSES);
    expect(numbers(await call(db, { since: '2026-01-01', type: 'on sale' }))).toEqual(['L1', 'L3']);
    expect(numbers(await call(db, { since: '2026-01-01', type: 'Liquor On/Sale' }))).toEqual(['L1']);
  });

  it('pages with next_cursor through same-day licenses and by timestamp', async () => {
    const db = await dbWith(LICENSES);
    const first = await call(db, { since: '2026-01-01', limit: 2 });
    expect(numbers(first)).toEqual(['L2', 'L1']);
    expect(body(first).next_cursor).toBe('issued|2026-11-20|1');
    const second = await call(db, { since: '2026-01-01', cursor: body(first).next_cursor });
    expect(numbers(second)).toEqual(['L3']);
    expect(body(second).next_cursor).toBeNull();

    const changed = await call(db, { since: '2026-01-01', date: 'changed', limit: 1 });
    expect(body(changed).next_cursor).toBe('changed|2026-12-06T06:00:00Z|4');
    const rest = await call(db, { since: '2026-01-01', date: 'changed', limit: 2, cursor: body(changed).next_cursor });
    expect(numbers(rest)).toEqual(['L3', 'L1']);
    expect(body(rest).next_cursor).toBe('changed|2026-12-01T06:00:00Z|1');
  });

  it('refuses a bad or other-date cursor, a bad date, category or limit', async () => {
    const db = await dbWith([]);
    const badCursor = 'cursor is not a next_cursor from this tool with this date';
    expect(errorText(await call(db, { since: '2026-01-01', cursor: 'page 2' }))).toBe(badCursor);
    expect(errorText(await call(db, { since: '2026-01-01', date: 'changed', cursor: 'issued|2026-11-20|1' }))).toBe(badCursor);
    expect((await call(db, {})).isError).toBe(true);
    expect((await call(db, { since: '2026-11' })).isError).toBe(true);
    expect((await call(db, { since: '2026-01-01', category: 'boats' })).isError).toBe(true);
    expect((await call(db, { since: '2026-01-01', limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { since: '2026-01-01' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
