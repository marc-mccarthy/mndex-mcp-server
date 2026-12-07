import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { category, ingestAccelaLicenses, licenseRows, names } from '../src/ingest/accela-licenses.js';
import { addressNorm, searchUrl } from '../src/ingest/accela-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { maplewoodLicenses, SITE } from '../src/ingest/maplewood-licenses.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { search_page: string; results: string[]; no_results: string; error_page: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'maplewood-licenses.json'), 'utf8'),
);
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'maplewood-licenses');
const SEARCH_URL = searchUrl(SITE);
const START = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate';
const END = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSEndDate';
const NEXT = 'ctl00$PlaceHolderMain$dgvPermitList$gdvPermitList$ctl13$ctl14';
const NOW = '2099-01-05T15:00:00Z';
const NEXT_DAY = '2099-01-06T15:00:00Z';
// A site whose history starts a week before the fixture, so a first load is two windows.
const NEAR_SITE = { ...SITE, firstOpenedDate: '2098-12-25' };
const iso = (us: string | null) => `${us?.slice(6)}-${us?.slice(0, 2)}-${us?.slice(3, 5)}`;

// Serves the search form, the two result pages for a window that covers 2099-01-01 to 2099-01-04 (each page's
// viewstate names it), and the no-results page for any other window.
function fakeAccela(pages: string[] = FIXTURE.results) {
  const state = { pages, searchStatus: 200, windows: [] as string[] };
  const fetch: SourceFetch = async (url, init = {}) => {
    expect(url).toBe(SEARCH_URL);
    if ((init.method ?? 'GET') === 'GET') return new Response(FIXTURE.search_page, { status: state.searchStatus });
    const headers = new Headers(init.headers);
    if (headers.get('referer') !== SEARCH_URL || headers.get('origin') !== 'https://aca-prod.accela.com')
      return new Response(FIXTURE.error_page);
    const form = new URLSearchParams(init.body as string);
    if (form.get('__EVENTTARGET') === 'ctl00$PlaceHolderMain$btnNewSearch') {
      const [from, to] = [iso(form.get(START)), iso(form.get(END))];
      state.windows.push(`${from}/${to}`);
      return new Response(from <= '2099-01-04' && to >= '2099-01-01' ? state.pages[0] : FIXTURE.no_results);
    }
    expect(form.get('__EVENTTARGET')).toBe(NEXT);
    return new Response(state.pages[Number(/PAGE(\d+)=/.exec(form.get('__VIEWSTATE') ?? '')?.[1])]);
  };
  return Object.assign(state, { fetch });
}

function context(db: D1Database, fetch: SourceFetch, now: string, cursor: string | null = null, queries = 900): IngestContext {
  return { db, fetch, now, cursor, firstLoad: cursor === null, budget: { deadline: Date.now() + 60_000, queriesLeft: queries } };
}

async function license(db: D1Database, number: string) {
  return db.prepare('SELECT * FROM business_licenses WHERE source_record_id = ?').bind(number).first<Record<string, unknown>>();
}

async function people(db: D1Database) {
  const { results } = await db
    .prepare(
      `SELECT p.name, p.name_norm, p.entity_kind, p.role, p.shared_key, b.source_record_id FROM people_index p
       JOIN business_licenses b ON b.id = p.record_id AND p.record_table = 'business_licenses' ORDER BY p.name`,
    )
    .all();
  return results;
}

async function addParcel(db: D1Database, statePin: string, address: string) {
  await db
    .prepare(`INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin,
      county_pin, county_fips, address_norm) VALUES ('metrogis-parcels', ?1, ?2, 'h', ?2, ?2, ?1, ?1, '27123', ?3)`)
    .bind(statePin, NOW, address)
    .run();
}

describe('maplewood-licenses', () => {
  it('runs daily on the Licenses module', () => {
    expect(maplewoodLicenses).toMatchObject({ id: 'maplewood-licenses', intervalHours: 24 });
    expect(SEARCH_URL).toBe('https://aca-prod.accela.com/MAPLEWOOD/Cap/CapHome.aspx?module=Licenses&TabName=Licenses');
  });

  it('first loads every week since the first date, paging the grid, and skips animal, plan review and temporary records', async () => {
    const db = createTestDb();
    await addParcel(db, '27123-111', '200 SAMPLE AVE E|MAPLEWOOD');
    const site = fakeAccela();
    const result = await ingestAccelaLicenses(NEAR_SITE, context(db, site.fetch, NOW));
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 4 });
    expect(site.windows).toEqual(['2098-12-25/2098-12-31', '2099-01-01/2099-01-05']);
    const { results } = await db.prepare('SELECT source_record_id FROM business_licenses ORDER BY 1').all();
    expect(results.map((row) => row.source_record_id)).toEqual(['BUSA-99-00003-MT', 'LCON-99004', 'LIQ-99-00002', 'RENTR-99-00001']);
    expect(await license(db, 'LIQ-99-00002')).toEqual({
      id: expect.any(Number),
      source_id: 'maplewood-licenses',
      source_record_id: 'LIQ-99-00002',
      fetched_at: NOW,
      source_as_of: NOW,
      content_hash: expect.any(String),
      first_seen_at: NOW,
      changed_at: NOW,
      removed_at: null,
      license_number: 'LIQ-99-00002',
      agency_id: 'city-maplewood',
      city_name: 'Maplewood',
      county_fips: '27123',
      category: 'liquor',
      license_type: 'Liquor (Intoxicating - On Sale) License',
      license_subtype: null,
      name: null,
      name_norm: null,
      dba_name: 'Example Taproom',
      dba_name_norm: 'EXAMPLE TAPROOM',
      entity_form: null,
      status: 'active',
      status_raw: 'Issued',
      applied_on: '2099-01-03',
      issued_on: null,
      expires_on: null,
      source_changed_on: null,
      address: '200 East Sample Avenue, Unit 4, Maplewood MN 55100',
      address_norm: '200 SAMPLE AVE E|MAPLEWOOD',
      zip: '55100',
      county_pin: null,
      state_pin: '27123-111',
      tax_id: null,
      business_ref: null,
      units: null,
      details: null,
      detail_url:
        'https://aca-prod.accela.com/MAPLEWOOD/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1=REC99&capID2=00000&capID3=00002&agencyCode=MAPLEWOOD&IsToShowInspection=',
    });
    expect(await license(db, 'RENTR-99-00001')).toMatchObject({
      category: 'rental',
      name: null,
      dba_name: null,
      status: 'active',
      address_norm: '100 EXAMPLE DR N|MAPLEWOOD',
      state_pin: null,
    });
    expect(await license(db, 'LCON-99004')).toMatchObject({
      category: 'trade_card',
      license_type: 'Building Contractor License',
      license_subtype: 'Mechanical',
      name: 'Example Heating, Inc.',
      dba_name: 'Sample Air',
      expires_on: '2099-12-31',
      address: null,
      address_norm: null,
      zip: null,
    });
    expect(await license(db, 'BUSA-99-00003-MT')).toMatchObject({
      category: 'other',
      name: 'Jane Example',
      dba_name: null,
      status: 'pending',
      status_raw: 'Submitted',
      address_norm: '300 SAMPLE AVE E|MAPLEWOOD',
    });
  });

  it('indexes licensees and DBAs and stores a massage therapist as the holder', async () => {
    const db = createTestDb();
    await ingestAccelaLicenses(NEAR_SITE, context(db, fakeAccela().fetch, NOW));
    expect(await people(db)).toEqual([
      {
        name: 'Example Heating, Inc.',
        name_norm: 'EXAMPLE HEATING',
        entity_kind: 'business',
        role: 'business_licensee',
        shared_key: null,
        source_record_id: 'LCON-99004',
      },
      {
        name: 'Example Taproom',
        name_norm: 'EXAMPLE TAPROOM',
        entity_kind: 'unknown',
        role: 'business_dba',
        shared_key: null,
        source_record_id: 'LIQ-99-00002',
      },
      {
        name: 'Jane Example',
        name_norm: 'JANE EXAMPLE',
        entity_kind: 'person',
        role: 'business_licensee',
        shared_key: null,
        source_record_id: 'BUSA-99-00003-MT',
      },
      {
        name: 'Sample Air',
        name_norm: 'SAMPLE AIR',
        entity_kind: 'unknown',
        role: 'business_dba',
        shared_key: null,
        source_record_id: 'LCON-99004',
      },
    ]);
    const { results } = await db.prepare('SELECT source_id, role, role_raw, name, name_norm, address FROM license_contacts').all();
    expect(results).toEqual([
      {
        source_id: 'maplewood-licenses',
        role: 'holder',
        role_raw: 'Massage Therapist Application',
        name: 'Jane Example',
        name_norm: 'JANE EXAMPLE',
        address: null,
      },
    ]);
  });

  it('searches the last 30 days daily and rewrites only rows whose grid values changed', async () => {
    const db = createTestDb();
    await ingestAccelaLicenses(NEAR_SITE, context(db, fakeAccela().fetch, NOW));
    const before = await people(db);
    const ids = await db.prepare('SELECT id FROM people_index ORDER BY id').all();
    const changed = FIXTURE.results.map((page) => page.replace('>Issued<', '>Expired<'));
    const site = fakeAccela(changed);
    const cursor = JSON.stringify({ lastRefreshAt: NOW });
    const result = await ingestAccelaLicenses(NEAR_SITE, context(db, site.fetch, NEXT_DAY, cursor));
    expect(result).toEqual({ done: true, cursor, rowsChanged: 1 });
    expect(site.windows).toEqual(['2098-12-25/2098-12-31', '2099-01-01/2099-01-06']);
    expect(await license(db, 'LIQ-99-00002')).toMatchObject({
      status: 'expired',
      status_raw: 'Expired',
      changed_at: NEXT_DAY,
      first_seen_at: NOW,
    });
    expect(await license(db, 'LCON-99004')).toMatchObject({ fetched_at: NOW, changed_at: NOW });
    expect(await people(db)).toEqual(before);
    const after = await db.prepare(`SELECT id FROM people_index WHERE name <> 'Example Taproom' ORDER BY id`).all();
    expect(ids.results).toEqual(expect.arrayContaining(after.results));
  });

  it('resumes a window cut short by the tick budget, and stops before searching with no budget left', async () => {
    const db = createTestDb();
    const site = fakeAccela();
    const cut = await ingestAccelaLicenses(NEAR_SITE, context(db, site.fetch, NOW, null, 2));
    expect(cut.done).toBe(false);
    expect(cut.rowsChanged).toBe(2);
    expect(site.windows).toEqual(['2098-12-25/2098-12-31', '2099-01-01/2099-01-05']);
    const rest = await ingestAccelaLicenses(NEAR_SITE, context(db, site.fetch, NEXT_DAY, cut.cursor));
    expect(rest).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 2 });
    expect(site.windows.at(-1)).toBe('2099-01-01/2099-01-05');
    const idle = await ingestAccelaLicenses(NEAR_SITE, context(db, site.fetch, NOW, null, 0));
    expect(idle).toEqual({ done: false, cursor: expect.any(String), rowsChanged: 0 });
    const searches = site.windows.length;
    const source = await maplewoodLicenses.run(context(db, site.fetch, NOW, null, 0));
    expect(source).toEqual({ done: false, cursor: expect.any(String), rowsChanged: 0 });
    expect(JSON.parse(source.cursor as string).pass.from).toBe(SITE.firstOpenedDate);
    expect(site.windows).toHaveLength(searches);
  });

  it('fails on a bad search page or a refused search', async () => {
    const site = fakeAccela();
    site.searchStatus = 500;
    await expect(ingestAccelaLicenses(NEAR_SITE, context(createTestDb(), site.fetch, NOW))).rejects.toThrow(
      'maplewood-licenses: the search page answered HTTP 500',
    );
    const refused: SourceFetch = async (_url, init = {}) =>
      new Response((init.method ?? 'GET') === 'GET' ? FIXTURE.search_page : FIXTURE.error_page);
    await expect(ingestAccelaLicenses(NEAR_SITE, context(createTestDb(), refused, NOW))).rejects.toThrow(
      'maplewood-licenses: the 2098-12-25 to 2098-12-31 search has no result grid',
    );
  });

  it('maps a type to its category and splits a dba out of the name', () => {
    expect(category(null)).toBe('other');
    expect(category('Public Works Contractor Renewal')).toBe('trade_card');
    expect(category('Liquor (3.2 Beer - Off Sale) License')).toBe('liquor');
    expect(category('Temporary On Sale 3.2 Beer Application')).toBe('liquor');
    expect(category('Rental Property Renewal')).toBe('rental');
    expect(category('Short-Term Rental License')).toBe('rental');
    expect(category('Automobile & Trailer Rental Agency License')).toBe('other');
    expect(category('Mobile Food Unit License')).toBe('food');
    expect(category('Cigarette & Tobacco Sales License')).toBe('tobacco');
    expect(category('Cannabis Retail Registration License')).toBe('other');
    expect(names('Building Contractor Renewal', 'Air Pro LLC dba Chimney Doctors')).toEqual({
      name: 'Air Pro LLC',
      dba: 'Chimney Doctors',
    });
    expect(names(null, 'Myth Live')).toEqual({ name: null, dba: 'Myth Live' });
    expect(names('Rental Property Application', null)).toEqual({ name: null, dba: null });
  });

  it('reads an unknown or missing status as other', () => {
    const page = FIXTURE.results[0].replace('>Issued<', '>Under Appeal<').replace(/<span id="[^"]*ctl02_lblStatus">Active<\/span>/, '');
    expect(licenseRows(SITE, page).map((row) => [row.status, row.status_raw])).toEqual([
      ['other', null],
      ['other', 'Under Appeal'],
    ]);
  });

  it('keeps a row with no type as other and indexes a DBA equal to the name once', async () => {
    const page = FIXTURE.results[1]
      .replace(/<span id="[^"]*ctl02_lblType">Massage Therapist Application<\/span>/, '')
      .replace('Example Heating, Inc. dba: Sample Air', 'Example LLC dba Example');
    const db = createTestDb();
    const site = fakeAccela([page]);
    await ingestAccelaLicenses(NEAR_SITE, context(db, site.fetch, NOW));
    expect(await license(db, 'BUSA-99-00003-MT')).toMatchObject({
      category: 'other',
      license_type: null,
      name: null,
      dba_name: 'Jane Example',
    });
    expect(await license(db, 'LCON-99004')).toMatchObject({ name: 'Example LLC', dba_name: 'Example' });
    expect((await people(db)).map((row) => [row.name, row.role])).toEqual([
      ['Example LLC', 'business_licensee'],
      ['Jane Example', 'business_dba'],
    ]);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM license_contacts').first())?.n).toBe(0);
  });

  it('passes over a page of only skipped records', async () => {
    const page = FIXTURE.results[1]
      .replace('>Massage Therapist Application<', '>Poultry License<')
      .replace('>Building Contractor License<', '>Lodging Establishment Plan Review<');
    const db = createTestDb();
    const result = await ingestAccelaLicenses(NEAR_SITE, context(db, fakeAccela([page]).fetch, NOW));
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 0 });
    expect((await db.prepare('SELECT COUNT(*) AS n FROM business_licenses').first())?.n).toBe(0);
  });

  it('moves a shortened leading direction last', () => {
    expect(addressNorm('2120 No Mississippi Street, Maplewood MN 55117')).toBe('2120 MISSISSIPPI ST N|MAPLEWOOD');
    expect(addressNorm('2511 Ea Clairemont Avenue, Eau Claire WI 54701 United States')).toBeNull();
    expect(addressNorm('100 No Street, Maplewood MN 55109')).toBe('100 NO ST|MAPLEWOOD');
  });

  it('reads the real result grid', () => {
    const rows = licenseRows(SITE, readFileSync(join(SAMPLES, 'results-page1.html'), 'utf8'));
    expect(rows).toHaveLength(19);
    expect(rows[0]).toMatchObject({
      license_number: 'RENTR-26-00492',
      category: 'rental',
      license_type: 'Rental Property Renewal',
      dba_name: null,
      status: 'pending',
      applied_on: '2026-12-06',
      address_norm: '2120 MISSISSIPPI ST N|MAPLEWOOD',
      zip: '55117',
    });
    expect(rows.find((row) => row.license_number === 'RCON-26-00475-01')).toMatchObject({
      category: 'trade_card',
      license_subtype: 'Mechanical',
      name: 'Mayer Mechanical, Inc.',
      dba_name: 'AEM Mechanical Services',
    });
    expect(rows.find((row) => row.license_number === 'BUSA-26-00171-SW')).toMatchObject({ address_norm: null, zip: '54701' });
    expect(rows.find((row) => row.license_number === 'LCON-00539')).toMatchObject({ status: 'active', expires_on: '2027-12-31' });
  });
});
