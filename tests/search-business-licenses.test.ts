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
  name: string;
  dba?: string;
  address_norm?: string;
  state_pin?: string;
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
    status: 'expired',
    name: 'Example Grill LLC',
    dba: 'Main Street Tavern',
    address_norm: '1 MAIN ST|SAINT PAUL',
    state_pin: '27123-P1',
  },
  {
    number: 'L2',
    source_id: 'shakopee-licenses',
    city: 'Shakopee',
    county: '27139',
    category: 'rental',
    type: 'Rental License',
    status: 'active',
    name: 'Example Grill Holdings',
  },
  {
    number: 'L3',
    source_id: 'minneapolis-licenses',
    city: 'Minneapolis',
    county: '27053',
    category: 'food',
    type: 'Food',
    subtype: 'Mobile On-Sale',
    status: 'active',
    name: 'Examples Unlimited',
    address_norm: '1 MAIN ST|MINNEAPOLIS',
  },
  {
    number: 'L4',
    source_id: 'roseville-licenses',
    city: 'Roseville',
    county: '27123',
    category: 'trade_card',
    type: 'City Contractor',
    status: 'active',
    name: 'Tavern Builders',
  },
  {
    number: 'L5',
    source_id: 'saint-paul-licenses',
    city: 'Saint Paul',
    county: '27123',
    category: 'liquor',
    type: 'Liquor Off-Sale',
    status: 'cancelled',
    name: 'Example Grill',
    removed_at: '2026-12-03T06:00:00Z',
  },
];

async function dbWith(licenses: License[]): Promise<D1Database> {
  const db = createTestDb();
  for (const license of licenses) {
    await db
      .prepare(
        `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
          removed_at, license_number, city_name, county_fips, category, license_type, license_subtype, name, name_norm,
          dba_name, dba_name_norm, status, status_raw, address_norm, state_pin, detail_url)
        VALUES (?1, ?2, '2026-12-06T08:00:00Z', 'hash', '2026-12-01T06:00:00Z', '2026-12-01T06:00:00Z', ?3, ?2, ?4, ?5,
          ?6, ?7, ?8, ?9, upper(?9), ?10, upper(?10), ?11, ?11, ?12, ?13, ?14)`,
      )
      .bind(
        license.source_id,
        license.number,
        license.removed_at ?? null,
        license.city,
        license.county,
        license.category,
        license.type,
        license.subtype ?? null,
        license.name.replace(/ LLC$/, ''),
        license.dba ?? null,
        license.status,
        license.address_norm ?? null,
        license.state_pin ?? null,
        license.number === 'L1' ? 'https://example.test/license/L1' : null,
      )
      .run();
  }
  await db
    .prepare(
      `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm, address)
      SELECT source_id, id, 'owner', 'Owner', 'Doe Jane', 'DOE JANE', '1 Main St' FROM business_licenses WHERE license_number = 'L4'`,
    )
    .run();
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_search_business_licenses', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; licenses: Record<string, unknown>[]; next_cursor: string | null };
}

const numbers = (result: ToolResult) => body(result).licenses.map((license) => license.license_number);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_search_business_licenses', () => {
  it('finds licenses by licensee, DBA or contact name words, active first, leaving out removed ones', async () => {
    const db = await dbWith(LICENSES);
    const grill = await call(db, { name: 'Example Grill' });
    expect(grill.isError).toBeFalsy();
    expect(numbers(grill)).toEqual(['L2', 'L1']);
    expect(body(grill).notice).toMatch(/possible matches/);
    expect(body(grill).licenses.map((license) => license.matched_by)).toEqual(['name', 'name']);
    const tavern = await call(db, { name: 'main street tavern' });
    expect(body(tavern).licenses.map((license) => [license.license_number, license.matched_by])).toEqual([['L1', 'dba']]);
    const owner = await call(db, { name: 'Doe' });
    expect(body(owner).licenses.map((license) => [license.license_number, license.matched_by])).toEqual([['L4', 'contact']]);
    expect(numbers(await call(db, { name: 'Exam' }))).toEqual([]);
  });

  it('gives each license its fields, contacts and source', async () => {
    const [license] = body(await call(await dbWith(LICENSES), { license_number: ' l1 ' })).licenses;
    expect(license).toEqual({
      license_number: 'L1',
      business_ref: null,
      agency_id: null,
      city_name: 'Saint Paul',
      category: 'liquor',
      license_type: 'Liquor On-Sale',
      license_subtype: null,
      name: 'Example Grill',
      dba_name: 'Main Street Tavern',
      entity_form: null,
      status: 'expired',
      status_raw: 'expired',
      applied_on: null,
      issued_on: null,
      expires_on: null,
      address: null,
      zip: null,
      state_pin: '27123-P1',
      units: null,
      contacts: [],
      source: {
        id: 'saint-paul-licenses',
        name: SOURCE_INFO['saint-paul-licenses'].name,
        link: 'https://example.test/license/L1',
        as_of: '2026-12-06T08:00:00Z',
      },
    });
  });

  it('shows contacts and no notice when not searching by name or address', async () => {
    const result = await call(await dbWith(LICENSES), { category: 'trade_card' });
    expect(body(result).notice).toBeUndefined();
    expect(body(result).licenses[0].matched_by).toBeUndefined();
    expect(body(result).licenses[0].contacts).toEqual([{ role: 'owner', role_raw: 'Owner', name: 'Doe Jane', address: '1 Main St' }]);
  });

  it('finds licenses by address and city, or parcel id', async () => {
    const db = await dbWith(LICENSES);
    const byAddress = await call(db, { address: '1 Main Street', city: 'saint paul' });
    expect(numbers(byAddress)).toEqual(['L1']);
    expect(body(byAddress).notice).toMatch(/possible matches/);
    expect(numbers(await call(db, { state_pin: '27123-P1' }))).toEqual(['L1']);
  });

  it('filters by city, county, category, type words and status', async () => {
    const db = await dbWith(LICENSES);
    expect(numbers(await call(db, { city: 'SAINT PAUL' }))).toEqual(['L1']);
    expect(numbers(await call(db, { county_fips: '27123' }))).toEqual(['L4', 'L1']);
    expect(numbers(await call(db, { category: 'food' }))).toEqual(['L3']);
    expect(numbers(await call(db, { type: 'on-sale' }))).toEqual(['L3', 'L1']);
    expect(numbers(await call(db, { type: '100%' }))).toEqual([]);
    expect(numbers(await call(db, { status: 'active', county_fips: '27053' }))).toEqual(['L3']);
    expect(numbers(await call(db, { name: 'Example Grill', status: 'expired' }))).toEqual(['L1']);
  });

  it('matches type words with hyphens and slashes read as spaces, on both sides', async () => {
    const db = await dbWith(LICENSES);
    expect(numbers(await call(db, { type: 'on sale' }))).toEqual(['L3', 'L1']);
    expect(numbers(await call(db, { type: 'mobile on/sale' }))).toEqual(['L3']);
  });

  it('pages with next_cursor from active to other licenses', async () => {
    const db = await dbWith(LICENSES);
    const first = await call(db, { county_fips: '27123', limit: 1 });
    expect(numbers(first)).toEqual(['L4']);
    expect(body(first).next_cursor).toBe('0|4');
    const second = await call(db, { county_fips: '27123', limit: 1, cursor: body(first).next_cursor });
    expect(numbers(second)).toEqual(['L1']);
    expect(body(second).next_cursor).toBeNull();
    const all = await call(db, { type: 'i', limit: 2 });
    expect(numbers(all)).toEqual(['L2', 'L3']);
    const rest = await call(db, { type: 'i', limit: 2, cursor: body(all).next_cursor });
    expect(numbers(rest)).toEqual(['L4', 'L1']);
    expect(body(rest).next_cursor).toBeNull();
  });

  it('refuses no filter, an address without city, a name or address with no letters, and bad input', async () => {
    const db = await dbWith([]);
    expect(errorText(await call(db, {}))).toMatch(/^give at least one of/);
    expect(errorText(await call(db, { address: '1 Main St' }))).toBe('address needs city');
    expect(errorText(await call(db, { name: '--' }))).toBe('name has no letters or digits');
    expect(errorText(await call(db, { address: '#', city: 'Saint Paul' }))).toBe('address or city has no letters or digits');
    expect(errorText(await call(db, { city: 'Saint Paul', cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect((await call(db, { category: 'boats' })).isError).toBe(true);
    expect((await call(db, { state_pin: '1234' })).isError).toBe(true);
    expect((await call(db, { city: 'Saint Paul', limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { city: 'Saint Paul' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
