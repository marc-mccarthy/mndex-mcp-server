import { describe, expect, it } from 'vitest';
import { SOURCE_INFO } from '../src/tools/sources.js';
import { callTool, failingDb, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

interface Site {
  site_id: string;
  name: string | null;
  active: number;
  city: string;
  county: string;
  programs?: string[];
  activities?: string[];
  address_norm?: string;
  removed_at?: string;
}

const SITES: Site[] = [
  {
    site_id: '1',
    name: 'Acme Gravel Pit',
    active: 1,
    city: 'Saint Paul',
    county: 'Ramsey',
    programs: ['Air Quality', 'Stormwater'],
    activities: ['Air Quality', 'Industrial Stormwater'],
    address_norm: '100 MAIN ST|SAINT PAUL',
  },
  {
    site_id: '2',
    name: 'Acme Gravel Pit Two',
    active: 0,
    city: 'Minneapolis',
    county: 'Hennepin',
    programs: ['Tanks'],
    activities: ['Petroleum Remediation, Leak Site'],
  },
  {
    site_id: '3',
    name: 'Zenith Station',
    active: 1,
    city: 'Minneapolis',
    county: 'Hennepin',
    programs: ['Stormwater'],
    activities: ['Construction Stormwater'],
  },
  { site_id: '4', name: null, active: 1, city: 'Brainerd', county: 'Crow Wing' },
  { site_id: '5', name: 'Acme Gravel Pit Old', active: 1, city: 'Saint Paul', county: 'Ramsey', removed_at: '2026-12-01T06:00:00Z' },
];

const list = (values: string[] | undefined) => (values === undefined ? null : JSON.stringify(values));

async function dbWith(sites: Site[]): Promise<D1Database> {
  const db = createTestDb();
  for (const site of sites) {
    const first = site.site_id === '1';
    await db
      .prepare(
        `INSERT INTO environmental_sites (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
          changed_at, removed_at, site_id, name, name_norm, active, address, address_norm, city_name, county_name, zip,
          activity, activities, mpca_ids, program_codes, programs, industry, institutional_control, state_pin, lat, lon,
          detail_url)
        VALUES ('mpca-wimn', ?1, '2026-12-06T08:00:00Z', ?2, 'hash', '2026-12-01T06:00:00Z', '2026-12-01T06:00:00Z', ?3,
          ?1, ?4, upper(?4), ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21)`,
      )
      .bind(
        site.site_id,
        first ? '2026-12-05' : null,
        site.removed_at ?? null,
        site.name,
        site.active,
        first ? '100 Main St' : null,
        site.address_norm ?? null,
        site.city,
        site.county,
        first ? '55101' : null,
        first ? 'Multiple Activities' : null,
        list(site.activities),
        first ? list(['05399999', 'MNR059999']) : null,
        first ? list(['AQ', 'ST']) : null,
        list(site.programs),
        first ? 'Construction Sand and Gravel Mining' : null,
        first ? 1 : 0,
        first ? '27123-P1' : null,
        first ? 45.0001 : null,
        first ? -93.0001 : null,
        first ? 'https://example.test/site/1' : null,
      )
      .run();
  }
  return db;
}

const call = (db: D1Database, args: Record<string, unknown>) => callTool(db, 'mndex_environmental_sites', args);

function body(result: ToolResult) {
  const [content] = result.content as { type: string; text: string }[];
  return JSON.parse(content.text) as { notice?: string; sites: Record<string, unknown>[]; next_cursor: string | null };
}

const ids = (result: ToolResult) => body(result).sites.map((site) => site.site_id);

const errorText = (result: ToolResult) => (result.content as { text: string }[])[0].text;

describe('mndex_environmental_sites', () => {
  it('lists active sites first, then by name, leaving out removed ones', async () => {
    const result = await call(await dbWith(SITES), {});
    expect(result.isError).toBeFalsy();
    expect(ids(result)).toEqual(['4', '1', '3', '2']);
    expect(body(result).notice).toBeUndefined();
    expect(body(result).next_cursor).toBeNull();
  });

  it('gives each site its fields, lists and source', async () => {
    const sites = body(await call(await dbWith(SITES), { name: 'Acme Gravel Pit' })).sites;
    expect(sites[0]).toEqual({
      site_id: '1',
      name: 'Acme Gravel Pit',
      active: true,
      address: '100 Main St',
      city_name: 'Saint Paul',
      county_name: 'Ramsey',
      zip: '55101',
      activity: 'Multiple Activities',
      activities: ['Air Quality', 'Industrial Stormwater'],
      programs: ['Air Quality', 'Stormwater'],
      program_codes: ['AQ', 'ST'],
      mpca_ids: ['05399999', 'MNR059999'],
      industry: 'Construction Sand and Gravel Mining',
      institutional_control: true,
      state_pin: '27123-P1',
      lat: 45.0001,
      lon: -93.0001,
      source: { id: 'mpca-wimn', name: SOURCE_INFO['mpca-wimn'].name, link: 'https://example.test/site/1', as_of: '2026-12-05' },
    });
    expect(sites[1]).toMatchObject({
      site_id: '2',
      active: false,
      program_codes: null,
      mpca_ids: null,
      institutional_control: false,
      source: { link: SOURCE_INFO['mpca-wimn'].url, as_of: '2026-12-06T08:00:00Z' },
    });
  });

  it('finds sites by name words or address as possible matches, or by parcel id', async () => {
    const db = await dbWith(SITES);
    const byName = await call(db, { name: 'acme gravel pit' });
    expect(ids(byName)).toEqual(['1', '2']);
    expect(body(byName).notice).toMatch(/possible matches/);
    expect(ids(await call(db, { name: 'Acme Grav' }))).toEqual([]);
    const byAddress = await call(db, { address: '100 Main Street', city: 'saint paul' });
    expect(ids(byAddress)).toEqual(['1']);
    expect(body(byAddress).notice).toMatch(/possible matches/);
    expect(ids(await call(db, { state_pin: '27123-P1' }))).toEqual(['1']);
  });

  it('filters by city, county, program or activity words and active flag', async () => {
    const db = await dbWith(SITES);
    expect(ids(await call(db, { city: 'MINNEAPOLIS' }))).toEqual(['3', '2']);
    expect(ids(await call(db, { county: 'hennepin county' }))).toEqual(['3', '2']);
    expect(ids(await call(db, { program: 'stormwater' }))).toEqual(['1', '3']);
    expect(ids(await call(db, { program: 'leak site' }))).toEqual(['2']);
    expect(ids(await call(db, { program: '100%' }))).toEqual([]);
    expect(ids(await call(db, { active: false }))).toEqual(['2']);
    expect(ids(await call(db, { active: true, county: 'Ramsey' }))).toEqual(['1']);
  });

  it('pages with next_cursor across unnamed, named and inactive sites', async () => {
    const db = await dbWith(SITES);
    const first = await call(db, { limit: 1 });
    expect(body(first).next_cursor).toBe('0||4');
    const second = await call(db, { limit: 2, cursor: body(first).next_cursor });
    expect(ids(second)).toEqual(['1', '3']);
    expect(body(second).next_cursor).toBe('0|ZENITH STATION|3');
    const third = await call(db, { limit: 2, cursor: body(second).next_cursor });
    expect(ids(third)).toEqual(['2']);
    expect(body(third).next_cursor).toBeNull();
  });

  it('refuses an address without city, a name or address with no letters, a bad cursor and bad input', async () => {
    const db = await dbWith([]);
    expect(errorText(await call(db, { address: '100 Main St' }))).toBe('address needs city');
    expect(errorText(await call(db, { name: '--' }))).toBe('name has no letters or digits');
    expect(errorText(await call(db, { address: '#', city: 'Saint Paul' }))).toBe('address or city has no letters or digits');
    expect(errorText(await call(db, { cursor: 'page 2' }))).toBe('cursor is not a next_cursor from this tool');
    expect((await call(db, { active: 'yes' })).isError).toBe(true);
    expect((await call(db, { limit: 101 })).isError).toBe(true);
  });

  it('reports a database error as a tool error', async () => {
    const result = await call(failingDb(new Error('D1 unavailable')), {});
    expect(result.isError).toBe(true);
    expect(errorText(result)).toBe('The database could not answer; try again shortly.');
  });
});
