import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

type Row = Record<string, unknown>;

const PROVENANCE = {
  fetched_at: '2026-12-06T08:00:00Z',
  content_hash: 'hash',
  first_seen_at: '2026-11-01T08:00:00Z',
  changed_at: '2026-11-01T08:00:00Z',
};

const PIN_A = '27053-0001';
const PIN_B = '27053-0002';
const PIN_GONE = '27053-0003';
const RANIER = '10390 RANIER LN N|MAPLE GROVE';

async function insert(db: D1Database, table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  await db
    .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .bind(...Object.values(row))
    .run();
}

const PARCELS: Row[] = [
  {
    state_pin: PIN_B,
    address: '10390 Ranier Ln N',
    address_norm: RANIER,
    owner_name: 'Pat Example',
    emv_total_cents: 300_000_00,
  },
  {
    state_pin: PIN_A,
    address: '10390 Ranier Ln N',
    address_norm: RANIER,
    zip: '55369',
    owner_name: 'Jordan Sample',
    owner_more: 'Casey Sample',
    owner_address: '10390 Ranier Ln N, Maple Grove MN 55369',
    taxpayer_name: 'Jordan Sample',
    emv_land_cents: 100_000_00,
    emv_bldg_cents: 250_000_50,
    emv_total_cents: 350_000_50,
    total_tax_cents: 4_321_00,
    tax_year: 2026,
    homestead: 'Y',
    use_class: 'Residential',
    year_built: 1998,
    fin_sq_ft: 2400,
    num_units: 1,
    acres: 0.31,
    lat: 45.1,
    lon: -93.4,
    source_as_of: '2026-10-01T00:00:00Z',
  },
  { state_pin: PIN_GONE, address_norm: RANIER, removed_at: '2026-11-20T08:00:00Z' },
];

const SALES: Row[] = [
  {
    state_pin: PIN_A,
    sale_date: '2019-06-01',
    sale_value_cents: 280_000_00,
    source_id: 'metrogis-parcels',
    source_as_of: '2026-07-01T00:00:00Z',
  },
  { state_pin: PIN_A, sale_date: '2024-03-15', sale_value_cents: null, source_id: 'metrogis-parcels' },
  { state_pin: PIN_B, sale_date: '2021-01-01', sale_value_cents: 200_000_00, source_id: 'metrogis-parcels' },
];

const PERMITS: Row[] = [
  { permit_number: 'P1', state_pin: PIN_A, address_norm: RANIER, issued_on: '2026-05-01', valuation_cents: 12_000_00 },
  { permit_number: 'P2', address_norm: RANIER, applied_on: '2026-09-01', detail_url: 'https://example.test/P2' },
  { permit_number: 'P3', state_pin: PIN_A, issued_on: '2026-10-01', removed_at: '2026-10-05T08:00:00Z' },
  { permit_number: 'P4', address_norm: '1 OTHER ST|MAPLE GROVE', issued_on: '2026-06-01' },
  { permit_number: 'P5', state_pin: PIN_B, issued_on: '2025-01-01' },
];

const INSPECTIONS: Row[] = [
  { source_record_id: 'I1', state_pin: PIN_A, facility_name: 'Corner Cafe', inspected_on: '2026-04-01', score: 92, violation_count: 2 },
  { source_record_id: 'I2', address_norm: RANIER, inspected_on: '2026-08-01' },
  { source_record_id: 'I3', state_pin: PIN_A, inspected_on: '2026-09-01', removed_at: '2026-09-02T08:00:00Z' },
];

const LICENSES: Row[] = [
  {
    source_record_id: 'B1',
    license_number: 'B1',
    category: 'rental',
    status: 'active',
    state_pin: PIN_A,
    issued_on: '2026-01-01',
    units: 1,
    detail_url: 'https://example.test/B1',
  },
  { source_record_id: 'B2', license_number: 'B2', category: 'liquor', status: 'expired', address_norm: RANIER, issued_on: '2026-05-01' },
  {
    source_record_id: 'B3',
    license_number: 'B3',
    category: 'food',
    status: 'active',
    state_pin: PIN_A,
    removed_at: '2026-11-02T08:00:00Z',
  },
];

const SITES: Row[] = [
  { source_record_id: 'S1', site_id: 'S1', name: 'Old Tank', name_norm: 'OLD TANK', active: 0, state_pin: PIN_B },
  {
    source_record_id: 'S2',
    site_id: 'S2',
    name: 'Ranier Cleaners',
    name_norm: 'RANIER CLEANERS',
    active: 1,
    address_norm: RANIER,
    programs: '["Hazardous Waste"]',
  },
];

async function seed(): Promise<D1Database> {
  const db = createTestDb();
  for (const row of PARCELS) {
    await insert(db, 'parcels', {
      ...PROVENANCE,
      source_id: 'metrogis-parcels',
      source_record_id: row.state_pin,
      county_pin: String(row.state_pin).slice(6),
      county_fips: '27053',
      county_name: 'Hennepin',
      city_name: 'Maple Grove',
      ...row,
    });
  }
  for (const row of SALES) await insert(db, 'parcel_sales', row);
  for (const [index, row] of PERMITS.entries()) {
    await insert(db, 'permits', {
      ...PROVENANCE,
      id: index + 1,
      source_id: 'logis-epermits',
      source_record_id: row.permit_number,
      status: 'issued',
      ...row,
    });
  }
  await insert(db, 'permit_contacts', {
    source_id: 'logis-epermits',
    permit_id: 1,
    role: 'contractor',
    name: 'Acme Builders LLC',
    license_number: 'BC001',
  });
  await insert(db, 'permit_contacts', { source_id: 'logis-epermits', permit_id: 4, role: 'owner', name: 'Someone Else' });
  for (const row of INSPECTIONS) {
    await insert(db, 'inspections', { ...PROVENANCE, source_id: 'minneapolis-permits', ...row });
  }
  for (const row of LICENSES) await insert(db, 'business_licenses', { ...PROVENANCE, source_id: 'minneapolis-licenses', ...row });
  await insert(db, 'license_contacts', { source_id: 'minneapolis-licenses', business_license_id: 1, role: 'owner', name: 'Jordan Sample' });
  for (const row of SITES) await insert(db, 'environmental_sites', { ...PROVENANCE, source_id: 'mpca-wimn', ...row });
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_property_profile', args);

interface Section {
  items: Row[];
  more: boolean;
}

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as {
    notice: string;
    parcels: Section;
    permits: Section;
    inspections: Section;
    business_licenses: Section;
    environmental_sites: Section;
  };
}

const pick = (section: Section, key: string) => section.items.map((item) => [item[key], item.matched_by]);

describe('mndex_property_profile', () => {
  it('profiles a state_pin: the parcel with its sales, permits and inspections by PIN or address', async () => {
    const result = await call(await seed(), { state_pin: PIN_A });
    expect(result.isError).toBeFalsy();
    const profile = body(result);
    expect(profile.notice).toContain('possible matches');
    expect(profile.parcels.items).toHaveLength(1);
    expect(profile.parcels.items[0]).toMatchObject({
      matched_by: 'state_pin',
      state_pin: PIN_A,
      county_pin: '0001',
      county_name: 'Hennepin',
      city_name: 'Maple Grove',
      zip: '55369',
      owner_name: 'Jordan Sample',
      owner_more: 'Casey Sample',
      taxpayer_name: 'Jordan Sample',
      land_value_dollars: 100_000,
      building_value_dollars: 250_000.5,
      total_value_dollars: 350_000.5,
      total_tax_dollars: 4_321,
      tax_year: 2026,
      year_built: 1998,
      finished_sq_ft: 2400,
      units: 1,
      removed_at: null,
      sales: [
        {
          sale_date: '2024-03-15',
          sale_dollars: null,
          source: { id: 'metrogis-parcels', name: SOURCE_INFO['metrogis-parcels'].name, as_of: '2026-10-01T00:00:00Z' },
        },
        { sale_date: '2019-06-01', sale_dollars: 280_000, source: { as_of: '2026-07-01T00:00:00Z' } },
      ],
      source: { id: 'metrogis-parcels', link: SOURCE_INFO['metrogis-parcels'].url, as_of: '2026-10-01T00:00:00Z' },
    });
    expect(pick(profile.permits, 'permit_number')).toEqual([
      ['P2', 'address'],
      ['P1', 'state_pin'],
    ]);
    expect(profile.permits.items[0]).toMatchObject({ valuation_dollars: null, contacts: [], source: { link: 'https://example.test/P2' } });
    expect(profile.permits.items[1]).toMatchObject({
      valuation_dollars: 12_000,
      contacts: [{ role: 'contractor', name: 'Acme Builders LLC', license_number: 'BC001', address: null }],
      source: { id: 'logis-epermits', link: SOURCE_INFO['logis-epermits'].url, as_of: '2026-12-06T08:00:00Z' },
    });
    expect(pick(profile.inspections, 'inspected_on')).toEqual([
      ['2026-08-01', 'address'],
      ['2026-04-01', 'state_pin'],
    ]);
    expect(profile.inspections.items[1]).toEqual({
      matched_by: 'state_pin',
      facility_name: 'Corner Cafe',
      address: null,
      state_pin: PIN_A,
      inspection_type: null,
      inspected_on: '2026-04-01',
      result: null,
      score: 92,
      violation_count: 2,
      source: {
        id: 'minneapolis-permits',
        name: SOURCE_INFO['minneapolis-permits'].name,
        link: SOURCE_INFO['minneapolis-permits'].url,
        as_of: '2026-12-06T08:00:00Z',
      },
    });
  });

  it('profiles an address: every parcel there as a possible match, current ones first', async () => {
    const profile = body(await call(await seed(), { address: '10390 Ranier Lane North', city: 'maple grove' }));
    expect(pick(profile.parcels, 'state_pin')).toEqual([
      [PIN_A, 'address'],
      [PIN_B, 'address'],
      [PIN_GONE, 'address'],
    ]);
    expect(profile.parcels.items[1]).toMatchObject({
      total_value_dollars: 300_000,
      sales: [{ sale_date: '2021-01-01', sale_dollars: 200_000 }],
    });
    expect(profile.parcels.items[2]).toMatchObject({ removed_at: '2026-11-20T08:00:00Z', sales: [] });
    expect(pick(profile.permits, 'permit_number')).toEqual([
      ['P2', 'address'],
      ['P1', 'state_pin_of_possible_match'],
      ['P5', 'state_pin_of_possible_match'],
    ]);
    expect(pick(profile.inspections, 'inspected_on')).toEqual([
      ['2026-08-01', 'address'],
      ['2026-04-01', 'state_pin_of_possible_match'],
    ]);
  });

  it('lists the business and rental licenses and environmental sites on a parcel, current ones first', async () => {
    const db = await seed();
    const byPin = body(await call(db, { state_pin: PIN_A }));
    expect(pick(byPin.business_licenses, 'license_number')).toEqual([
      ['B1', 'state_pin'],
      ['B2', 'address'],
    ]);
    expect(byPin.business_licenses.items[0]).toMatchObject({
      category: 'rental',
      units: 1,
      contacts: [{ role: 'owner', role_raw: null, name: 'Jordan Sample', address: null }],
      source: { id: 'minneapolis-licenses', link: 'https://example.test/B1', as_of: '2026-12-06T08:00:00Z' },
    });
    expect(pick(byPin.environmental_sites, 'site_id')).toEqual([['S2', 'address']]);
    expect(byPin.environmental_sites.items[0]).toMatchObject({
      name: 'Ranier Cleaners',
      active: true,
      programs: ['Hazardous Waste'],
      source: { id: 'mpca-wimn', link: SOURCE_INFO['mpca-wimn'].url, as_of: '2026-12-06T08:00:00Z' },
    });
    const byAddress = body(await call(db, { address: '10390 Ranier Ln N', city: 'Maple Grove' }));
    expect(pick(byAddress.business_licenses, 'license_number')).toEqual([
      ['B1', 'state_pin_of_possible_match'],
      ['B2', 'address'],
    ]);
    expect(pick(byAddress.environmental_sites, 'site_id')).toEqual([
      ['S2', 'address'],
      ['S1', 'state_pin_of_possible_match'],
    ]);
    const limited = body(await call(db, { address: '10390 Ranier Ln N', city: 'Maple Grove', limit: 1 }));
    expect(limited.business_licenses.more).toBe(true);
    expect(pick(limited.environmental_sites, 'site_id')).toEqual([['S2', 'address']]);
    expect(limited.environmental_sites.more).toBe(false);
  });

  it('marks more rows when a section passes the limit', async () => {
    const profile = body(await call(await seed(), { address: '10390 Ranier Ln N', city: 'Maple Grove', limit: 1 }));
    expect(pick(profile.parcels, 'state_pin')).toEqual([[PIN_A, 'address']]);
    expect(profile.parcels.more).toBe(true);
    expect(pick(profile.permits, 'permit_number')).toEqual([['P2', 'address']]);
    expect(profile.permits.more).toBe(true);
    expect(profile.inspections.more).toBe(true);
  });

  it('still lists permits naming a state_pin MNdex has no parcel for', async () => {
    const db = await seed();
    await insert(db, 'permits', {
      ...PROVENANCE,
      source_id: 'logis-epermits',
      source_record_id: 'P9',
      permit_number: 'P9',
      status: 'issued',
      state_pin: '27123-9999',
    });
    const profile = body(await call(db, { state_pin: '27123-9999' }));
    expect(profile.parcels.items).toEqual([]);
    expect(pick(profile.permits, 'permit_number')).toEqual([['P9', 'state_pin']]);
    expect(profile.inspections.items).toEqual([]);
  });

  it('matches only by state_pin when the parcel has no address', async () => {
    const db = await seed();
    await insert(db, 'parcels', {
      ...PROVENANCE,
      source_id: 'open-parcels',
      source_record_id: '27137-0009',
      state_pin: '27137-0009',
      county_pin: '0009',
      county_fips: '27137',
    });
    const profile = body(await call(db, { state_pin: '27137-0009' }));
    expect(pick(profile.parcels, 'state_pin')).toEqual([['27137-0009', 'state_pin']]);
    expect(profile.parcels.items[0]).toMatchObject({ address: null, sales: [], source: { id: 'open-parcels' } });
    expect(profile.permits.items).toEqual([]);
  });

  it('finds nothing at an address with no records', async () => {
    const profile = body(await call(await seed(), { address: '5 Nowhere Rd', city: 'Duluth' }));
    expect(profile.parcels).toEqual({ items: [], more: false });
    expect(profile.permits).toEqual({ items: [], more: false });
    expect(profile.inspections).toEqual({ items: [], more: false });
    expect(profile.business_licenses).toEqual({ items: [], more: false });
    expect(profile.environmental_sites).toEqual({ items: [], more: false });
  });

  it('needs exactly one of state_pin and address, a city with an address, and an address with letters or digits', async () => {
    const db = createTestDb();
    const text = async (args: Record<string, unknown>) => (await call(db, args)).content;
    expect(await text({ state_pin: PIN_A, address: '1 Main St', city: 'Blaine' })).toEqual([
      { type: 'text', text: 'give either state_pin or address, not both' },
    ]);
    expect(await text({})).toEqual([{ type: 'text', text: 'give either state_pin or address, not both' }]);
    expect(await text({ address: '1 Main St' })).toEqual([{ type: 'text', text: 'address and city go together' }]);
    expect(await text({ state_pin: PIN_A, city: 'Blaine' })).toEqual([{ type: 'text', text: 'address and city go together' }]);
    expect(await text({ address: '.,#', city: 'Blaine' })).toEqual([{ type: 'text', text: 'address or city has no letters or digits' }]);
    expect((await call(db, { state_pin: '0001' })).isError).toBe(true);
    expect((await call(db, { state_pin: PIN_A, limit: 26 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { state_pin: PIN_A });
    expect(result.isError).toBe(true);
    expect(result.content).toEqual([{ type: 'text', text: 'The database could not answer; try again shortly.' }]);
  });
});
