import { describe, expect, it } from 'vitest';
import { renormalizeStored } from '../src/ingest/renormalize.js';
import type { Budget } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const NOW = '2026-12-09T15:00:00Z';
const RULES_CHANGED_AT = '2026-12-08T02:00:00Z';
const STORED = `'2026-12-01T00:00:00Z', 'h1', '2026-11-01T00:00:00Z', '2026-11-15T00:00:00Z'`;
const PROVENANCE = 'fetched_at, content_hash, first_seen_at, changed_at';

const budget = (queriesLeft = 900): Budget => ({ deadline: Date.now() + 60_000, queriesLeft });

// A database whose rows were stored under the old rules, with the backfill not yet run.
async function storedBeforeTheRules() {
  const db = createTestDb();
  await db.exec(`UPDATE normalize_state SET rules_changed_at = '${RULES_CHANGED_AT}', finished_at = NULL, step = 0, after_id = 0`);
  return db;
}

async function rows<T = Record<string, unknown>>(db: D1Database, sql: string): Promise<T[]> {
  return (await db.prepare(sql).all<T>()).results;
}

async function seedEveryTable(db: D1Database) {
  await db.exec(`
    INSERT INTO permits (id, source_id, source_record_id, ${PROVENANCE}, permit_number, status, contractor_name, contractor_name_norm,
      address, address_norm) VALUES (1, 'blaine-permits', 'B1', ${STORED}, 'B1', 'issued', 'SNELLING CO, THE', 'SNELLING CO THE',
      '8888 Xylite St NE # 140', '8888 XYLITE ST NE 140|BLAINE');
    INSERT INTO permits (id, source_id, source_record_id, ${PROVENANCE}, permit_number, status, address, address_norm)
      VALUES (2, 'st-cloud-permits', 'S1', ${STORED}, 'S1', 'issued', '1900 CENTRACARE CIR, #1, ST CLOUD, MN 56303', '1900 CENTRACARE CIR|ST CLOUD');
    INSERT INTO permits (id, source_id, source_record_id, ${PROVENANCE}, permit_number, status, address, address_norm)
      VALUES (3, 'logis-epermits', 'L1', ${STORED}, 'L1', 'issued', '3109 Florida Ave S', '3109 FLORIDA AVE S|ST. LOUIS PARK');
    INSERT INTO permits (id, source_id, source_record_id, ${PROVENANCE}, permit_number, status, address, address_norm)
      VALUES (4, 'blaine-permits', 'B2', ${STORED}, 'B2', 'issued', '1 Main St', '1 MAIN ST|BLAINE');
    INSERT INTO permit_contacts (source_id, permit_id, role, name, name_norm) VALUES ('blaine-permits', 1, 'contractor', 'The Snelling Company', 'THE SNELLING');
    INSERT INTO business_licenses (id, source_id, source_record_id, ${PROVENANCE}, category, status, name, name_norm, dba_name,
      dba_name_norm, address, address_norm) VALUES (1, 'minneapolis-licenses', 'LIC1', ${STORED}, 'food', 'active', 'Target Corporation',
      'TARGET', 'C. S. Cafe Co., Inc.', 'C S CAFE CO', '1000 NICOLLET MALL #2ND FL', '1000 NICOLLET MALL 2ND FL|MINNEAPOLIS');
    INSERT INTO license_contacts (source_id, business_license_id, role, name, name_norm) VALUES ('minneapolis-licenses', 1, 'owner', 'G D MacGibbon', 'G D MACGIBBON');
    INSERT INTO licenses (id, source_id, source_record_id, ${PROVENANCE}, license_number, holder_kind, status, name, name_norm, dba_name, dba_name_norm)
      VALUES (1, 'dli-licenses', 'BC1', ${STORED}, 'BC1', 'business', 'issued', 'The Window Store Inc', 'THE WINDOW STORE', NULL, NULL);
    INSERT INTO contract_awards (id, source_id, source_record_id, ${PROVENANCE}, awardee_name, awardee_name_norm)
      VALUES (1, 'maple-grove-bids', '902', ${STORED}, 'Veit & Company, Inc.', 'VEIT AND COMPANY');
    INSERT INTO award_bidders (source_id, award_id, bidder_name, bidder_name_norm) VALUES ('maple-grove-bids', 1, 'C. S. McCrossan Construction, Inc.', 'C S MCCROSSAN CONSTRUCTION');
    INSERT INTO inspections (id, source_id, source_record_id, ${PROVENANCE}, facility_name, facility_name_norm, address, address_norm)
      VALUES (1, 'minneapolis-food-inspections', 'I1', ${STORED}, 'M G M WINE & SPIRITS', 'M G M WINE AND SPIRITS', '334 LAKE ST E #101', '334 LAKE ST E 101|MINNEAPOLIS');
    INSERT INTO environmental_sites (id, source_id, source_record_id, ${PROVENANCE}, site_id, active, name, name_norm, address, address_norm)
      VALUES (1, 'mpca-wimn', '1', ${STORED}, '1', 1, 'The Farmhouse Suites', 'THE FARMHOUSE SUITES', '7400 Metro Blvd Ste 150', '7400 METRO BLVD STE 150|EDINA');
    INSERT INTO parcels (id, source_id, source_record_id, ${PROVENANCE}, state_pin, county_pin, county_fips, address, address_norm)
      VALUES (1, 'metrogis-parcels', 'P1', ${STORED}, 'P1', 'P1', '27003', '1 Main St', '1 MAIN ST|ST. FRANCIS');
    INSERT INTO payments (id, source_id, source_record_id, ${PROVENANCE}, payer_agency_id, payee_name, payee_name_norm, budget_year, amount_cents)
      VALUES (1, 'mmb-transparency', 'X1', ${STORED}, 'mn-mmb', ' THE GARDENS AT FOLEY LLC', 'THE GARDENS AT FOLEY', 2027, 100);
    INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
      VALUES ('SNELLING CO, THE', 'SNELLING CO THE', 'unknown', 'permit_contractor', 'permits', 1, 'blaine-permits', 'x');
    INSERT INTO customers (id, email, created_at, updated_at) VALUES (1, 'a@example.com', 'x', 'x');
    INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'contractor_name', 'THE SNELLING', 'x');
    INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'bid_search', 'THE ROAD', 'x');
  `);
}

describe('renormalizeStored', () => {
  it('brings every stored name and address to the current rules and leaves hashes and change times alone', async () => {
    const db = await storedBeforeTheRules();
    await seedEveryTable(db);
    await renormalizeStored(db, budget(), NOW);
    expect(await rows(db, 'SELECT contractor_name_norm, address_norm FROM permits ORDER BY id')).toEqual([
      { contractor_name_norm: 'SNELLING', address_norm: '8888 XYLITE ST NE|BLAINE' },
      { contractor_name_norm: null, address_norm: '1900 CENTRACARE CIR|SAINT CLOUD' },
      { contractor_name_norm: null, address_norm: '3109 FLORIDA AVE S|SAINT LOUIS PARK' },
      { contractor_name_norm: null, address_norm: '1 MAIN ST|BLAINE' },
    ]);
    expect(await rows(db, 'SELECT name_norm FROM permit_contacts')).toEqual([{ name_norm: 'SNELLING' }]);
    expect(await rows(db, 'SELECT name_norm, dba_name_norm, address_norm FROM business_licenses')).toEqual([
      { name_norm: 'TARGET', dba_name_norm: 'CS CAFE', address_norm: '1000 NICOLLET MALL|MINNEAPOLIS' },
    ]);
    expect(await rows(db, 'SELECT name_norm FROM license_contacts')).toEqual([{ name_norm: 'GD MACGIBBON' }]);
    expect(await rows(db, 'SELECT name_norm, dba_name_norm FROM licenses')).toEqual([{ name_norm: 'WINDOW STORE', dba_name_norm: null }]);
    expect(await rows(db, 'SELECT awardee_name_norm FROM contract_awards')).toEqual([{ awardee_name_norm: 'VEIT' }]);
    expect(await rows(db, 'SELECT bidder_name_norm FROM award_bidders')).toEqual([{ bidder_name_norm: 'CS MCCROSSAN CONSTRUCTION' }]);
    expect(await rows(db, 'SELECT facility_name_norm, address_norm FROM inspections')).toEqual([
      { facility_name_norm: 'MGM WINE AND SPIRITS', address_norm: '334 LAKE ST E|MINNEAPOLIS' },
    ]);
    expect(await rows(db, 'SELECT name_norm, address_norm FROM environmental_sites')).toEqual([
      { name_norm: 'FARMHOUSE SUITES', address_norm: '7400 METRO BLVD|EDINA' },
    ]);
    expect(await rows(db, 'SELECT address_norm FROM parcels')).toEqual([{ address_norm: '1 MAIN ST|SAINT FRANCIS' }]);
    expect(await rows(db, 'SELECT payee_name_norm FROM payments')).toEqual([{ payee_name_norm: 'GARDENS AT FOLEY' }]);
    expect(await rows(db, 'SELECT name_norm FROM people_index')).toEqual([{ name_norm: 'SNELLING' }]);
    expect(await rows(db, 'SELECT kind, value FROM watch_items ORDER BY id')).toEqual([
      { kind: 'contractor_name', value: 'SNELLING' },
      { kind: 'bid_search', value: 'THE ROAD' },
    ]);
    for (const table of [
      'permits',
      'business_licenses',
      'licenses',
      'contract_awards',
      'inspections',
      'environmental_sites',
      'parcels',
      'payments',
    ]) {
      expect(await rows(db, `SELECT DISTINCT ${PROVENANCE} FROM ${table}`)).toEqual([
        {
          fetched_at: '2026-12-01T00:00:00Z',
          content_hash: 'h1',
          first_seen_at: '2026-11-01T00:00:00Z',
          changed_at: '2026-11-15T00:00:00Z',
        },
      ]);
    }
    expect(await db.prepare('SELECT finished_at FROM normalize_state').first('finished_at')).toBe(NOW);
  });

  it('pages through the tables over several ticks within the query budget, and stops once finished', async () => {
    const db = await storedBeforeTheRules();
    for (let id = 1; id <= 5; id += 1) {
      await db
        .prepare(`INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
          VALUES (?, 'OLD', 'unknown', 'permit_contractor', 'permits', ?, 'blaine-permits', 'x')`)
        .bind(`The Name ${id}`, id)
        .run();
    }
    const tick = budget(3);
    await renormalizeStored(db, tick, NOW, 2);
    expect(tick.queriesLeft).toBe(0);
    expect(await rows(db, 'SELECT name_norm FROM people_index ORDER BY id')).toEqual(
      ['NAME 1', 'NAME 2', 'OLD', 'OLD', 'OLD'].map((name_norm) => ({ name_norm })),
    );
    expect(await db.prepare('SELECT step, after_id, finished_at FROM normalize_state').first()).toEqual({
      step: 0,
      after_id: 2,
      finished_at: null,
    });

    await renormalizeStored(db, budget(), NOW, 2);
    expect(await rows(db, "SELECT COUNT(*) AS n FROM people_index WHERE name_norm = 'OLD'")).toEqual([{ n: 0 }]);
    expect(await db.prepare('SELECT finished_at FROM normalize_state').first('finished_at')).toBe(NOW);

    await db.exec("UPDATE people_index SET name_norm = 'OLD' WHERE id = 1");
    const done = budget();
    await renormalizeStored(db, done, NOW);
    expect(done.queriesLeft).toBe(899);
    expect(await db.prepare('SELECT name_norm FROM people_index WHERE id = 1').first('name_norm')).toBe('OLD');
  });

  it('saves how far it read when the budget ends after pages that needed no change', async () => {
    const db = await storedBeforeTheRules();
    for (let id = 1; id <= 5; id += 1) {
      await db
        .prepare(`INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, source_id, first_seen_at)
          VALUES ('Jane Q Sample', 'JANE Q SAMPLE', 'person', 'permit_owner', 'permits', ?, 'blaine-permits', 'x')`)
        .bind(id)
        .run();
    }
    const tick = budget(3);
    await renormalizeStored(db, tick, NOW, 2);
    expect(tick.queriesLeft).toBe(-1);
    expect(await db.prepare('SELECT step, after_id, finished_at FROM normalize_state').first()).toEqual({
      step: 0,
      after_id: 4,
      finished_at: null,
    });
  });

  it('runs nothing without budget, and keeps a watch item whose new value its customer already watches', async () => {
    const db = await storedBeforeTheRules();
    await db.exec(`
      INSERT INTO customers (id, email, created_at, updated_at) VALUES (1, 'a@example.com', 'x', 'x');
      INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'contractor_name', 'THE SNELLING', 'x');
      INSERT INTO watch_items (customer_id, kind, value, created_at) VALUES (1, 'contractor_name', 'SNELLING', 'x');
    `);
    const empty = budget(0);
    await renormalizeStored(db, empty, NOW);
    expect(await db.prepare('SELECT finished_at FROM normalize_state').first('finished_at')).toBeNull();
    await renormalizeStored(db, budget(), NOW);
    expect(await rows(db, 'SELECT value FROM watch_items ORDER BY id')).toEqual([{ value: 'THE SNELLING' }, { value: 'SNELLING' }]);
    expect(await db.prepare('SELECT finished_at FROM normalize_state').first('finished_at')).toBe(NOW);
  });

  it('is already finished on a database that held no rows when the rules changed', async () => {
    expect(await createTestDb().prepare('SELECT rules_changed_at, step, after_id FROM normalize_state').first()).toEqual({
      rules_changed_at: null,
      step: 0,
      after_id: 0,
    });
  });
});
