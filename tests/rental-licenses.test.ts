import { describe, expect, it } from 'vitest';
import { normalizeAddress } from '../src/ingest/normalize.js';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface License {
  number: string;
  source_id: string;
  city: string;
  county: string;
  category?: string;
  status: string;
  name: string;
  units?: number;
  address?: string;
  state_pin?: string;
  removed_at?: string;
}

const LICENSES: License[] = [
  {
    number: 'R1',
    source_id: 'minneapolis-licenses',
    city: 'Minneapolis',
    county: '27053',
    status: 'active',
    name: 'Example Properties',
    units: 12,
    address: '100 Example Ave S',
    state_pin: '27053-P1',
  },
  {
    number: 'R2',
    source_id: 'saint-paul-licenses',
    city: 'Saint Paul',
    county: '27123',
    status: 'expired',
    name: 'Lakeview Flats',
    units: 40,
    state_pin: '27123-P2',
  },
  { number: 'R3', source_id: 'shakopee-licenses', city: 'Shakopee', county: '27139', status: 'active', name: 'Doe Jane' },
  { number: 'R4', source_id: 'rochester-licenses', city: 'Rochester', county: '27109', status: 'active', name: 'Other Owner', units: 12 },
  {
    number: 'L5',
    source_id: 'minneapolis-licenses',
    city: 'Minneapolis',
    county: '27053',
    category: 'liquor',
    status: 'active',
    name: 'Example Bar',
  },
  {
    number: 'R6',
    source_id: 'minneapolis-licenses',
    city: 'Minneapolis',
    county: '27053',
    status: 'active',
    name: 'Gone Rentals',
    units: 99,
    removed_at: '2026-12-03T06:00:00Z',
  },
  { number: 'R7', source_id: 'cottage-grove-licenses', city: 'Cottage Grove', county: '27163', status: 'pending', name: 'Grove Rentals' },
];

async function seeded(): Promise<D1Database> {
  const db = createTestDb();
  for (const license of LICENSES) {
    await db
      .prepare(
        `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at,
          removed_at, license_number, city_name, county_fips, category, license_type, name, name_norm, status, status_raw,
          issued_on, expires_on, address, address_norm, state_pin, units, detail_url)
        VALUES (?1, ?2, '2026-12-06T08:00:00Z', 'hash', '2026-12-01T06:00:00Z', '2026-12-01T06:00:00Z', ?3, ?2, ?4, ?5, ?6,
          'Rental License', ?7, upper(?7), ?8, ?8, '2026-01-01', '2027-01-01', ?9, ?10, ?11, ?12, ?13)`,
      )
      .bind(
        license.source_id,
        license.number,
        license.removed_at ?? null,
        license.city,
        license.county,
        license.category ?? 'rental',
        license.name,
        license.status,
        license.address ?? null,
        normalizeAddress(license.address ?? null, license.city),
        license.state_pin ?? null,
        license.units ?? null,
        license.number === 'R1' ? 'https://example.test/license/R1' : null,
      )
      .run();
  }
  await db
    .prepare(
      `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm, address)
      SELECT source_id, id, 'owner', 'Owner', 'Doe Jane', 'DOE JANE', '1 Main St' FROM business_licenses WHERE license_number = 'R1'`,
    )
    .run();
  await db
    .prepare(
      `INSERT INTO parcels (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
        state_pin, county_pin, county_fips, owner_name, taxpayer_name, emv_total_cents, tax_year, num_units)
      VALUES ('metrogis-parcels', 'p1', '2026-12-06T08:00:00Z', '2026-10-01', 'hash', '2026-11-01T08:00:00Z',
        '2026-11-01T08:00:00Z', '27053-P1', 'P1', '27053', 'JANE DOE', 'EXAMPLE PROPERTIES LLC', 125000000, 2026, 12)`,
    )
    .run();
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_rental_licenses', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; licenses: Record<string, unknown>[]; next_cursor: string | null };
}

const numbers = (result: ToolResult) => body(result).licenses.map((license) => license.license_number);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_rental_licenses', () => {
  it('lists current rental licenses, most units first and unknown unit counts last', async () => {
    const result = await call(await seeded(), {});
    expect(result.isError).toBeFalsy();
    expect(numbers(result)).toEqual(['R2', 'R4', 'R1', 'R7', 'R3']);
    expect(body(result).notice).toBeUndefined();
    expect(body(result).licenses[0]).not.toHaveProperty('matched_by');
  });

  it('finds a license by address with its contacts and parcel', async () => {
    const result = await call(await seeded(), { address: '100 Example Avenue South', city: 'Minneapolis' });
    const { notice, licenses, next_cursor } = body(result);
    expect(notice).toMatch(/possible matches/);
    expect(next_cursor).toBeNull();
    expect(licenses).toEqual([
      {
        license_number: 'R1',
        business_ref: null,
        agency_id: null,
        city_name: 'Minneapolis',
        category: 'rental',
        license_type: 'Rental License',
        license_subtype: null,
        name: 'Example Properties',
        dba_name: null,
        entity_form: null,
        status: 'active',
        status_raw: 'active',
        applied_on: null,
        issued_on: '2026-01-01',
        expires_on: '2027-01-01',
        address: '100 Example Ave S',
        zip: null,
        state_pin: '27053-P1',
        units: 12,
        contacts: [{ role: 'owner', role_raw: 'Owner', name: 'Doe Jane', address: '1 Main St' }],
        source: {
          id: 'minneapolis-licenses',
          name: SOURCE_INFO['minneapolis-licenses'].name,
          link: 'https://example.test/license/R1',
          as_of: '2026-12-06T08:00:00Z',
        },
        parcel: {
          owner_name: 'JANE DOE',
          taxpayer_name: 'EXAMPLE PROPERTIES LLC',
          market_value_dollars: 1250000,
          tax_year: 2026,
          units: 12,
          source: {
            id: 'metrogis-parcels',
            name: SOURCE_INFO['metrogis-parcels'].name,
            link: SOURCE_INFO['metrogis-parcels'].url,
            as_of: '2026-10-01',
          },
        },
      },
    ]);
  });

  it('dates a parcel with no source date by when it was fetched', async () => {
    const db = await seeded();
    await db.prepare("UPDATE parcels SET source_as_of = NULL WHERE state_pin = '27053-P1'").run();
    const [license] = body(await call(db, { state_pin: '27053-P1' })).licenses;
    expect(license.parcel).toMatchObject({ source: { id: 'metrogis-parcels', as_of: '2026-12-06T08:00:00Z' } });
  });

  it('matches an owner by licensee or contact name as possible matches', async () => {
    const { notice, licenses } = body(await call(await seeded(), { owner: 'Doe Jane' }));
    expect(notice).toMatch(/possible matches/);
    expect(licenses.map((license) => [license.license_number, license.matched_by])).toEqual([
      ['R1', 'contact'],
      ['R3', 'name'],
    ]);
  });

  it('filters by city, county, parcel, units and status', async () => {
    const db = await seeded();
    expect(numbers(await call(db, { city: 'minneapolis' }))).toEqual(['R1']);
    expect(numbers(await call(db, { county_fips: '27123' }))).toEqual(['R2']);
    const byPin = body(await call(db, { state_pin: '27123-P2' })).licenses;
    expect(byPin.map((license) => [license.license_number, license.parcel])).toEqual([['R2', null]]);
    expect(numbers(await call(db, { min_units: 12 }))).toEqual(['R2', 'R4', 'R1']);
    expect(numbers(await call(db, { status: 'active' }))).toEqual(['R4', 'R1', 'R3']);
    expect(body(await call(db, { status: 'pending' })).licenses[0].parcel).toBeNull();
  });

  it('pages with next_cursor through counted and uncounted units', async () => {
    const db = await seeded();
    const first = await call(db, { limit: 2 });
    expect(numbers(first)).toEqual(['R2', 'R4']);
    expect(body(first).next_cursor).toBe('12|4');
    const second = await call(db, { limit: 2, cursor: '12|4' });
    expect(numbers(second)).toEqual(['R1', 'R7']);
    expect(body(second).next_cursor).toBe('|7');
    const third = await call(db, { limit: 2, cursor: '|7' });
    expect(numbers(third)).toEqual(['R3']);
    expect(body(third).next_cursor).toBeNull();
  });

  it('refuses an address with no city, a bad owner, address or cursor, and bad input', async () => {
    const db = createTestDb();
    expect(errorText(await call(db, { address: '1 Main St' }))).toBe('address needs city');
    expect(errorText(await call(db, { owner: '--' }))).toBe('owner has no letters or digits');
    expect(errorText(await call(db, { address: '#', city: '-' }))).toBe('address or city has no letters or digits');
    expect(errorText(await call(db, { cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect((await call(db, { min_units: 0 })).isError).toBe(true);
    expect((await call(db, { status: 'open' })).isError).toBe(true);
    expect((await call(db, { county_fips: '55001' })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), { city: 'Minneapolis' });
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
