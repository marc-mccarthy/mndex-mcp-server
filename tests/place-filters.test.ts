import { describe, expect, it } from 'vitest';
import { normalizePlace } from '../src/ingest/normalize.js';
import { placeSql } from '../src/tools/result.js';
import { callTool, type ToolResult } from './bid-rows.js';
import { createTestDb } from './d1.js';

const PROVENANCE = {
  fetched_at: '2026-12-06T08:00:00Z',
  content_hash: 'hash',
  first_seen_at: '2026-12-02T08:00:00Z',
  changed_at: '2026-12-02T08:00:00Z',
};

async function insert(db: D1Database, table: string, row: Record<string, unknown>) {
  const columns = Object.keys(row);
  await db
    .prepare(`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`)
    .bind(...Object.values(row))
    .run();
}

function listed(result: ToolResult, key: string, field: string): unknown[] {
  expect(result.isError, JSON.stringify(result.content)).toBeFalsy();
  const [content] = result.content as { text: string }[];
  return (JSON.parse(content.text)[key] as Record<string, unknown>[]).map((row) => row[field]);
}

describe('placeSql', () => {
  const PLACES = [
    'St. Paul',
    'ST PAUL',
    'Saint Paul',
    'st.paul',
    '  St.   Louis  Park ',
    'ST\tCLOUD',
    'West St. Paul',
    'St St',
    'Stillwater',
    'Mendota Heights, MN',
    'Lake St. Croix Beach',
  ];

  it.each(PLACES)('folds %j in SQL exactly as normalizePlace does', async (place) => {
    const folded = await createTestDb()
      .prepare(`SELECT ${placeSql('?1')} AS place`)
      .bind(place)
      .first<string>('place');
    expect(folded).toBe(normalizePlace(place));
  });
});

describe('city and county filters match St., St and Saint, whatever the stored form', () => {
  it('mndex_new_permits', async () => {
    const db = createTestDb();
    const permit = { ...PROVENANCE, source_id: 'st-cloud-permits', status: 'issued', issued_on: '2026-12-01' };
    await insert(db, 'permits', { ...permit, source_record_id: 'C1', permit_number: 'C1', city_name: 'St. Cloud' });
    await insert(db, 'permits', { ...permit, source_record_id: 'C2', permit_number: 'C2', city_name: 'Cloud' });
    const numbers = async (city: string) =>
      listed(await callTool(db, 'mndex_new_permits', { since: '2026-11-01', city }), 'permits', 'permit_number');
    expect(await numbers('Saint Cloud')).toEqual(['C1']);
    expect(await numbers('st cloud')).toEqual(['C1']);
  });

  it('mndex_lookup_license and mndex_license_changes', async () => {
    const db = createTestDb();
    const license = { ...PROVENANCE, source_id: 'dli-licenses', holder_kind: 'business', status: 'issued' };
    await insert(db, 'licenses', { ...license, source_record_id: 'L1', license_number: 'L1', city: 'ST PAUL' });
    await insert(db, 'licenses', { ...license, source_record_id: 'L2', license_number: 'L2', city: 'Saint Paul Park' });
    await insert(db, 'license_events', { license_number: 'L1', event: 'added', observed_at: '2026-12-02T08:00:00Z' });
    await insert(db, 'license_events', { license_number: 'L2', event: 'added', observed_at: '2026-12-02T08:00:00Z' });
    expect(listed(await callTool(db, 'mndex_lookup_license', { city: 'St. Paul' }), 'licenses', 'license_number')).toEqual(['L1']);
    const changes = await callTool(db, 'mndex_license_changes', { since: '2026-12-01', city: 'saint paul' });
    expect(listed(changes, 'changes', 'license').map((change) => (change as { license_number: string }).license_number)).toEqual(['L1']);
  });

  it('mndex_environmental_sites, by city and by county', async () => {
    const db = createTestDb();
    const site = { ...PROVENANCE, source_id: 'mpca-wimn', active: 1 };
    await insert(db, 'environmental_sites', {
      ...site,
      source_record_id: 'S1',
      site_id: 'S1',
      city_name: 'Saint Cloud',
      county_name: 'Stearns',
    });
    await insert(db, 'environmental_sites', {
      ...site,
      source_record_id: 'S2',
      site_id: 'S2',
      city_name: 'Duluth',
      county_name: 'Saint Louis',
    });
    const sites = async (args: Record<string, unknown>) =>
      listed(await callTool(db, 'mndex_environmental_sites', args), 'sites', 'site_id');
    expect(await sites({ city: 'St. Cloud' })).toEqual(['S1']);
    expect(await sites({ county: 'St. Louis' })).toEqual(['S2']);
    expect(await sites({ county: 'ST LOUIS COUNTY' })).toEqual(['S2']);
  });

  it('mndex_search_business_licenses, mndex_new_business_licenses and mndex_rental_licenses', async () => {
    const db = createTestDb();
    const license = { ...PROVENANCE, source_id: 'saint-paul-licenses', status: 'active', issued_on: '2026-12-01', city_name: 'Saint Paul' };
    await insert(db, 'business_licenses', { ...license, source_record_id: 'B1', license_number: 'B1', category: 'liquor' });
    await insert(db, 'business_licenses', { ...license, source_record_id: 'B2', license_number: 'B2', category: 'rental' });
    const numbers = (result: ToolResult) => listed(result, 'licenses', 'license_number');
    expect(numbers(await callTool(db, 'mndex_search_business_licenses', { city: 'St. Paul' }))).toEqual(['B1', 'B2']);
    expect(numbers(await callTool(db, 'mndex_new_business_licenses', { since: '2026-11-01', city: 'St Paul' }))).toEqual(['B2', 'B1']);
    expect(numbers(await callTool(db, 'mndex_rental_licenses', { city: 'ST. PAUL' }))).toEqual(['B2']);
  });

  it('mndex_upcoming_meetings', async () => {
    const db = createTestDb();
    const meeting = { ...PROVENANCE, source_id: 'civicplus-agendas', city_name: 'St. Cloud' };
    await insert(db, 'meetings', { ...meeting, source_record_id: 'M1', meeting_date: '2026-12-20', title: 'City Council' });
    const titles = listed(await callTool(db, 'mndex_upcoming_meetings', { from: '2026-12-01', city: 'Saint Cloud' }), 'meetings', 'title');
    expect(titles).toEqual(['City Council']);
  });

  it('mndex_search_bids and mndex_new_bids', async () => {
    const db = createTestDb();
    const bid = { ...PROVENANCE, source_id: 'st-cloud-bids', status: 'open', city_name: 'St. Cloud' };
    await insert(db, 'opportunities', { ...bid, source_record_id: 'O1', title: 'Street sweeping' });
    expect(listed(await callTool(db, 'mndex_search_bids', { city: 'Saint Cloud' }), 'bids', 'title')).toEqual(['Street sweeping']);
    expect(listed(await callTool(db, 'mndex_new_bids', { since: '2026-12-01', city: 'saint cloud' }), 'bids', 'title')).toEqual([
      'Street sweeping',
    ]);
  });

  it.each([
    ['mndex_new_permits', { since: '2026-11-01', city: '..' }, 'city'],
    ['mndex_lookup_license', { city: '..' }, 'city'],
    ['mndex_license_changes', { since: '2026-11-01', city: '..' }, 'city'],
    ['mndex_environmental_sites', { city: '..' }, 'city'],
    ['mndex_environmental_sites', { county: '.' }, 'county'],
    ['mndex_search_business_licenses', { city: '..' }, 'city'],
    ['mndex_new_business_licenses', { since: '2026-11-01', city: '..' }, 'city'],
    ['mndex_rental_licenses', { city: '..' }, 'city'],
    ['mndex_upcoming_meetings', { city: '..' }, 'city'],
    ['mndex_search_bids', { city: '..' }, 'city'],
    ['mndex_new_bids', { since: '2026-11-01', city: '..' }, 'city'],
  ])('%s refuses %o', async (tool, args, label) => {
    const result = await callTool(createTestDb(), tool, args);
    expect(result).toMatchObject({ isError: true, content: [{ text: `${label} has no letters or digits` }] });
  });
});
