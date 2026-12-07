import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

const PROVENANCE = `'2026-12-06T08:00:00Z', 'hash', '2026-11-01T08:00:00Z', '2026-11-01T08:00:00Z'`;

const RECORDS = [
  `INSERT INTO parcels (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin,
    county_pin, county_fips, county_name, city_name, address, owner_name, taxpayer_name, emv_total_cents, tax_year)
  VALUES (1, 'metrogis-parcels', 'p1', ${PROVENANCE}, '27053-001', '001', '27053', 'Hennepin', 'Minneapolis',
    '1 FAKE ST', 'JANE SAMPLE', 'JANE SAMPLE', 35000000, 2026)`,
  `INSERT INTO licenses (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
    license_number, holder_kind, license_type, license_subtype, name, city, status, expires_on)
  VALUES (1, 'dli-licenses', 'QB000002', ${PROVENANCE}, 'QB000002', 'person', 'Residential Contractors',
    'Qualifying Builder', 'JANE SAMPLE', 'Placeville', 'issued', '2027-03-31')`,
  `INSERT INTO permits (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
    permit_number, city_name, permit_type, status, issued_on, address, state_pin, contractor_name, detail_url)
  VALUES (1, 'minneapolis-permits', 'BLD-1', ${PROVENANCE}, 'BLD-1', 'Minneapolis', 'Residential Remodel', 'issued',
    '2026-11-15', '1 FAKE ST', '27053-001', 'Jane Sample Construction', 'https://example.test/permits/BLD-1')`,
  `INSERT INTO contract_awards (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
    agency_id, title, contract_number, awardee_name, award_cents, awarded_on)
  VALUES (1, 'mndot-lettings', '1001', ${PROVENANCE}, 'mndot', 'Hwy 10 resurfacing', 'C-1001', 'Sample Builders Inc',
    123456700, '2026-11-20')`,
  `INSERT INTO award_bidders (id, source_id, award_id, rank, bidder_name, bidder_name_norm, bid_cents)
  VALUES (1, 'mndot-lettings', 1, 2, 'Jane Sample', 'JANE SAMPLE', 130000000)`,
];

type Person = [
  id: number,
  name: string,
  norm: string,
  kind: string,
  role: string,
  table: string,
  recordId: number,
  sharedKey: string | null,
  sourceId: string,
  asOf: string | null,
  removedAt: string | null,
];

const PEOPLE: Person[] = [
  [1, 'JANE SAMPLE', 'JANE SAMPLE', 'person', 'parcel_owner', 'parcels', 1, '27053-001', 'metrogis-parcels', '2026-10-01', null],
  [2, 'JANE SAMPLE', 'JANE SAMPLE', 'person', 'license_holder', 'licenses', 1, 'QB000002', 'dli-licenses', null, null],
  [
    3,
    'Jane Sample Construction',
    'JANE SAMPLE CONSTRUCTION',
    'business',
    'permit_contractor',
    'permits',
    1,
    null,
    'minneapolis-permits',
    null,
    null,
  ],
  [4, 'Sample Builders Inc', 'SAMPLE BUILDERS', 'business', 'awardee', 'contract_awards', 1, 'V1', 'mndot-lettings', null, null],
  [5, 'Jane Sample', 'JANE SAMPLE', 'person', 'bidder', 'award_bidders', 1, null, 'mndot-lettings', null, null],
  [6, 'JANE SAMPLER', 'JANE SAMPLER', 'person', 'license_holder', 'licenses', 2, 'QB000009', 'dli-licenses', null, null],
  [
    7,
    'JANE SAMPLE',
    'JANE SAMPLE',
    'person',
    'parcel_taxpayer',
    'parcels',
    1,
    '27053-001',
    'metrogis-parcels',
    null,
    '2026-12-01T08:00:00Z',
  ],
  [8, 'Jane Sample', 'JANE SAMPLE', 'unknown', 'facility', 'businesses', 1, null, 'st-cloud-permits', null, null],
  [9, 'JANE SAMPLE', 'JANE SAMPLE', 'person', 'permit_owner', 'permits', 99, null, 'minneapolis-permits', null, null],
];

async function seeded(): Promise<D1Database> {
  const db = createTestDb();
  for (const sql of RECORDS) await db.prepare(sql).run();
  for (const person of PEOPLE) {
    await db
      .prepare(
        `INSERT INTO people_index (id, name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id,
          source_as_of, removed_at, first_seen_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-11-01T08:00:00Z')`,
      )
      .bind(...person)
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_person_records', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice: string; matches: Record<string, unknown>[]; next_cursor: string | null };
}

const roles = (result: ToolResult) => body(result).matches.map((match) => match.role);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

const source = (id: string, link: string, asOf: string) => ({ id, name: SOURCE_INFO[id].name, link, as_of: asOf });

describe('mndex_person_records', () => {
  it('lists every record where the name or its first words appear, with a summary and source of each', async () => {
    const result = await call(await seeded(), { name: 'Jane Sample' });
    expect(result.isError).toBeFalsy();
    const { notice, matches, next_cursor } = body(result);
    expect(notice).toMatch(/possible matches/);
    expect(next_cursor).toBeNull();
    expect(matches).toEqual([
      {
        name: 'JANE SAMPLE',
        matched_by: 'name',
        entity_kind: 'person',
        role: 'parcel_owner',
        shared_key: '27053-001',
        record_table: 'parcels',
        record: {
          state_pin: '27053-001',
          county_name: 'Hennepin',
          city_name: 'Minneapolis',
          address: '1 FAKE ST',
          owner_name: 'JANE SAMPLE',
          taxpayer_name: 'JANE SAMPLE',
          market_value_dollars: 350000,
          tax_year: 2026,
        },
        source: source('metrogis-parcels', SOURCE_INFO['metrogis-parcels'].url, '2026-10-01'),
      },
      {
        name: 'JANE SAMPLE',
        matched_by: 'name',
        entity_kind: 'person',
        role: 'license_holder',
        shared_key: 'QB000002',
        record_table: 'licenses',
        record: {
          license_number: 'QB000002',
          license_type: 'Residential Contractors',
          license_subtype: 'Qualifying Builder',
          status: 'issued',
          city: 'Placeville',
          expires_on: '2027-03-31',
        },
        source: source('dli-licenses', SOURCE_INFO['dli-licenses'].url, '2026-11-01T08:00:00Z'),
      },
      {
        name: 'Jane Sample',
        matched_by: 'name',
        entity_kind: 'person',
        role: 'bidder',
        shared_key: null,
        record_table: 'award_bidders',
        record: {
          agency_id: 'mndot',
          title: 'Hwy 10 resurfacing',
          awardee_name: 'Sample Builders Inc',
          rank: 2,
          bid_dollars: 1300000,
          awarded_on: '2026-11-20',
        },
        source: source('mndot-lettings', SOURCE_INFO['mndot-lettings'].url, '2026-11-01T08:00:00Z'),
      },
      {
        name: 'Jane Sample',
        matched_by: 'name',
        entity_kind: 'unknown',
        role: 'facility',
        shared_key: null,
        record_table: 'businesses',
        record: null,
        source: source('st-cloud-permits', SOURCE_INFO['st-cloud-permits'].url, '2026-11-01T08:00:00Z'),
      },
      {
        name: 'JANE SAMPLE',
        matched_by: 'name',
        entity_kind: 'person',
        role: 'permit_owner',
        shared_key: null,
        record_table: 'permits',
        record: null,
        source: source('minneapolis-permits', SOURCE_INFO['minneapolis-permits'].url, '2026-11-01T08:00:00Z'),
      },
      {
        name: 'Jane Sample Construction',
        matched_by: 'name',
        entity_kind: 'business',
        role: 'permit_contractor',
        shared_key: null,
        record_table: 'permits',
        record: {
          permit_number: 'BLD-1',
          city_name: 'Minneapolis',
          permit_type: 'Residential Remodel',
          status: 'issued',
          issued_on: '2026-11-15',
          address: '1 FAKE ST',
          state_pin: '27053-001',
          contractor_name: 'Jane Sample Construction',
          contractor_license_number: null,
        },
        source: source('minneapolis-permits', 'https://example.test/permits/BLD-1', '2026-11-01T08:00:00Z'),
      },
    ]);
  });

  it('summarizes an award and filters by role', async () => {
    const db = await seeded();
    const [award] = body(await call(db, { name: 'Sample Builders, Inc.' })).matches;
    expect(award).toMatchObject({
      role: 'awardee',
      shared_key: 'V1',
      record: {
        agency_id: 'mndot',
        title: 'Hwy 10 resurfacing',
        contract_number: 'C-1001',
        awardee_name: 'Sample Builders Inc',
        award_dollars: 1234567,
        awarded_on: '2026-11-20',
      },
    });
    expect(roles(await call(db, { name: 'jane sample', role: 'license_holder' }))).toEqual(['license_holder']);
    expect(roles(await call(db, { name: 'jane sample', role: 'parcel_taxpayer' }))).toEqual([]);
  });

  it('summarizes a food inspection', async () => {
    const db = await seeded();
    await db
      .prepare(
        `INSERT INTO inspections (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
          facility_name, facility_license_ref, address, state_pin, inspection_type, inspected_on, score, violation_count)
        VALUES (1, 'minneapolis-food-inspections', '1000001', ${PROVENANCE}, 'SAMPLE TACOS', 'LIC000002', '200 FICTION ST N',
          '27053-002', 'Routine', '2026-10-26', 94, 2)`,
      )
      .run();
    await db
      .prepare(
        `INSERT INTO people_index (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, first_seen_at)
        VALUES ('SAMPLE TACOS', 'SAMPLE TACOS', 'unknown', 'facility', 'inspections', 1, 'LIC000002', 'minneapolis-food-inspections',
          '2026-11-01T08:00:00Z')`,
      )
      .run();
    expect(body(await call(db, { name: 'Sample Tacos' })).matches).toEqual([
      {
        name: 'SAMPLE TACOS',
        matched_by: 'name',
        entity_kind: 'unknown',
        role: 'facility',
        shared_key: 'LIC000002',
        record_table: 'inspections',
        record: {
          facility_license_ref: 'LIC000002',
          address: '200 FICTION ST N',
          state_pin: '27053-002',
          inspection_type: 'Routine',
          inspected_on: '2026-10-26',
          score: 94,
          violation_count: 2,
        },
        source: source('minneapolis-food-inspections', SOURCE_INFO['minneapolis-food-inspections'].url, '2026-11-01T08:00:00Z'),
      },
    ]);
  });

  it('summarizes the Part 2 records and matches state payees with the last word first', async () => {
    const db = createTestDb();
    const records = [
      `INSERT INTO business_licenses (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
        license_number, city_name, category, license_type, license_subtype, name, name_norm, dba_name, status, issued_on,
        expires_on, address, state_pin, detail_url)
      VALUES (1, 'saint-paul-licenses', 'L1', ${PROVENANCE}, 'LIC-1', 'Saint Paul', 'liquor', 'Liquor On Sale', 'Class A',
        'Sample Pub LLC', 'SAMPLE PUB', 'The Sample', 'active', '2026-01-02', '2027-01-01', '5 FAKE AVE', '27123-005',
        'https://example.test/licenses/L1')`,
      `INSERT INTO payments (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
        payer_agency_id, payee_name, payee_name_norm, budget_year, amount_cents)
      VALUES (1, 'mmb-transparency', '2026:SAMPLE JANE Q', ${PROVENANCE}, 'state-mn', 'SAMPLE JANE Q', 'SAMPLE JANE Q', 2026,
        250050)`,
      `INSERT INTO contract_awards (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
        agency_id, title, contract_number, awardee_name, award_cents, contract_type, starts_on, ends_on)
      VALUES (1, 'mmb-transparency', 'C9', ${PROVENANCE}, 'state-health', 'Professional/Technical', 'C9', 'SAMPLE JANE',
        1000000, 'Professional/Technical', '2026-01-01', '2026-12-31')`,
      `INSERT INTO environmental_sites (id, source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
        site_id, name, name_norm, active, address, city_name, county_name, activity, state_pin, detail_url)
      VALUES (1, 'mpca-wimn', 'S1', ${PROVENANCE}, 'S1', 'Jane Sample Cleaners', 'JANE SAMPLE CLEANERS', 1, '9 FAKE RD',
        'Duluth', 'Saint Louis', 'Hazardous waste generator', '27137-009', 'https://example.test/sites/S1')`,
    ];
    for (const sql of records) await db.prepare(sql).run();
    const people: Person[] = [
      [1, 'Jane Sample', 'JANE SAMPLE', 'person', 'license_owner', 'business_licenses', 1, 'B1', 'saint-paul-licenses', null, null],
      [2, 'SAMPLE JANE Q', 'SAMPLE JANE Q', 'unknown', 'payment_payee', 'payments', 1, null, 'mmb-transparency', '2026-11-30', null],
      [3, 'SAMPLE JANE', 'SAMPLE JANE', 'unknown', 'contract_payee', 'contract_awards', 1, null, 'mmb-transparency', null, null],
      [
        4,
        'Jane Sample Cleaners',
        'JANE SAMPLE CLEANERS',
        'unknown',
        'environmental_site',
        'environmental_sites',
        1,
        null,
        'mpca-wimn',
        null,
        null,
      ],
      [5, 'SAMPLE JANE', 'SAMPLE JANE', 'person', 'parcel_owner', 'parcels', 9, null, 'metrogis-parcels', null, null],
    ];
    for (const person of people) {
      await db
        .prepare(
          `INSERT INTO people_index (id, name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id,
            source_as_of, removed_at, first_seen_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-11-01T08:00:00Z')`,
        )
        .bind(...person)
        .run();
    }
    const asOf = '2026-11-01T08:00:00Z';
    expect(body(await call(db, { name: 'Jane Sample' })).matches).toEqual([
      {
        name: 'Jane Sample',
        matched_by: 'name',
        entity_kind: 'person',
        role: 'license_owner',
        shared_key: 'B1',
        record_table: 'business_licenses',
        record: {
          license_number: 'LIC-1',
          city_name: 'Saint Paul',
          category: 'liquor',
          license_type: 'Liquor On Sale',
          license_subtype: 'Class A',
          name: 'Sample Pub LLC',
          dba_name: 'The Sample',
          status: 'active',
          issued_on: '2026-01-02',
          expires_on: '2027-01-01',
          address: '5 FAKE AVE',
          state_pin: '27123-005',
        },
        source: source('saint-paul-licenses', 'https://example.test/licenses/L1', asOf),
      },
      {
        name: 'Jane Sample Cleaners',
        matched_by: 'name',
        entity_kind: 'unknown',
        role: 'environmental_site',
        shared_key: null,
        record_table: 'environmental_sites',
        record: {
          site_id: 'S1',
          name: 'Jane Sample Cleaners',
          active: 1,
          address: '9 FAKE RD',
          city_name: 'Duluth',
          county_name: 'Saint Louis',
          activity: 'Hazardous waste generator',
          state_pin: '27137-009',
        },
        source: source('mpca-wimn', 'https://example.test/sites/S1', asOf),
      },
      {
        name: 'SAMPLE JANE',
        matched_by: 'name_last_word_first',
        entity_kind: 'unknown',
        role: 'contract_payee',
        shared_key: null,
        record_table: 'contract_awards',
        record: {
          agency_id: 'state-health',
          title: 'Professional/Technical',
          contract_number: 'C9',
          awardee_name: 'SAMPLE JANE',
          award_dollars: 10000,
          awarded_on: null,
          contract_type: 'Professional/Technical',
          starts_on: '2026-01-01',
          ends_on: '2026-12-31',
        },
        source: source('mmb-transparency', SOURCE_INFO['mmb-transparency'].url, asOf),
      },
      {
        name: 'SAMPLE JANE Q',
        matched_by: 'name_last_word_first',
        entity_kind: 'unknown',
        role: 'payment_payee',
        shared_key: null,
        record_table: 'payments',
        record: {
          payer_agency_id: 'state-mn',
          payee_name: 'SAMPLE JANE Q',
          budget_year: 2026,
          amount_dollars: 2500.5,
        },
        source: source('mmb-transparency', SOURCE_INFO['mmb-transparency'].url, '2026-11-30'),
      },
    ]);
    expect(roles(await call(db, { name: 'Sample Jane' }))).toEqual(['contract_payee', 'parcel_owner', 'payment_payee']);
    expect(roles(await call(db, { name: 'Jane', role: 'payment_payee' }))).toEqual([]);
    expect(roles(await call(db, { name: 'Jane Sample', role: 'payment_payee' }))).toEqual(['payment_payee']);
  });

  it('pages with next_cursor in name order', async () => {
    const db = await seeded();
    const first = await call(db, { name: 'Jane Sample', limit: 4 });
    expect(roles(first)).toEqual(['parcel_owner', 'license_holder', 'bidder', 'facility']);
    const cursor = body(first).next_cursor;
    expect(cursor).toBe('JANE SAMPLE|8');
    const second = await call(db, { name: 'Jane Sample', limit: 4, cursor });
    expect(roles(second)).toEqual(['permit_owner', 'permit_contractor']);
    expect(body(second).next_cursor).toBeNull();
  });

  it('refuses a name with no letters, a bad cursor, role or limit', async () => {
    const db = createTestDb();
    expect(errorText(await call(db, { name: '--' }))).toBe('name has no letters or digits');
    expect(errorText(await call(db, { name: 'Jane', cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect((await call(db, { name: 'Jane', role: 'neighbor' })).isError).toBe(true);
    expect((await call(db, { name: 'Jane', limit: 101 })).isError).toBe(true);
    expect((await call(db, {})).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { name: 'Jane Sample' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
