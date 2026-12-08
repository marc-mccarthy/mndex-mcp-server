import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ingestAccelaLicenses, licenseRows } from '../src/ingest/accela-licenses.js';
import { MAX_WIDENINGS, searchUrl } from '../src/ingest/accela-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { readDetail, rochesterLicenses, SITE } from '../src/ingest/rochester-licenses.js';
import { type Skips, tooManySkipped } from '../src/ingest/skips.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: { search_page: string; results: string[]; no_results: string; detail_page: string } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'rochester-licenses.json'), 'utf8'),
);
const SAMPLES = join(import.meta.dirname, '..', 'samples', 'rochester-licenses');
const SEARCH_URL = searchUrl(SITE);
const DETAIL_URL = 'https://aca-prod.accela.com/ROCHESTER/Cap/CapDetail.aspx?Module=Licenses&TabName=Licenses&capID1=99R01';
const START = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSStartDate';
const END = 'ctl00$PlaceHolderMain$generalSearchForm$txtGSEndDate';
const NOW = '2099-01-05T15:00:00Z';
// A site whose history starts in the fixture's week, so a first load is one window.
const NEAR_SITE = { ...SITE, firstOpenedDate: '2099-01-01' };

// Serves the search form, the fixture's one result page for the window starting 2099-01-01, no results otherwise,
// and the fixture's detail page for every record.
function fetchAccela(urls: string[], onDetail: () => void = () => {}): SourceFetch {
  return async (url, init = {}) => {
    urls.push(url);
    if (url.startsWith(DETAIL_URL)) {
      onDetail();
      return new Response(FIXTURE.detail_page);
    }
    expect(url).toBe(SEARCH_URL);
    if ((init.method ?? 'GET') === 'GET') return new Response(FIXTURE.search_page);
    const form = new URLSearchParams(init.body as string);
    return new Response(form.get(START) === '01/01/2099' ? FIXTURE.results[0] : FIXTURE.no_results);
  };
}

function context(db: D1Database, fetch: SourceFetch, cursor: string | null = null): IngestContext {
  return {
    db,
    fetch,
    now: NOW,
    cursor,
    firstLoad: cursor === null,
    budget: { deadline: Date.now() + 60_000, queriesLeft: 900 },
  };
}

const DETAILS = {
  project_description: 'CONDO, UNIT 1',
  term_of_certificate_years: '2',
  building_type: 'Condominium',
  next_inspection_date: '01/01/2101',
  parcel_number: '999999',
  subdivision: 'EXAMPLE CONDOS',
};

// Like fetchAccela, but each search answers by its date range: a range answered with the detail page is a search that
// found one record, which Accela opens instead of showing a grid (the 2010-03-12 to 2010-03-18 search on 2026-12-07).
function fetchByRange(searches: string[], answers: Record<string, string>, otherwise = FIXTURE.no_results): SourceFetch {
  return async (url, init = {}) => {
    if (url.startsWith(DETAIL_URL)) return new Response(FIXTURE.detail_page);
    if ((init.method ?? 'GET') === 'GET') return new Response(FIXTURE.search_page);
    const form = new URLSearchParams(init.body as string);
    const range = `${form.get(START)}-${form.get(END)}`;
    searches.push(range);
    return new Response(answers[range] ?? otherwise);
  };
}

describe('rochester-licenses', () => {
  it('runs daily on the Licenses module', () => {
    expect(rochesterLicenses).toMatchObject({ id: 'rochester-licenses', intervalHours: 24 });
    expect(SEARCH_URL).toBe('https://aca-prod.accela.com/ROCHESTER/Cap/CapHome.aspx?module=Licenses&TabName=Licenses');
  });

  it('stores each rental license with its detail page: units, details, the owner and the managers', async () => {
    const db = createTestDb();
    const urls: string[] = [];
    const result = await ingestAccelaLicenses(NEAR_SITE, context(db, fetchAccela(urls)));
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ lastRefreshAt: NOW }), rowsChanged: 2 });
    expect(urls.filter((url) => url.startsWith(DETAIL_URL))).toHaveLength(2);
    const { results } = await db
      .prepare(
        `SELECT source_record_id, category, license_type, name, status, status_raw, applied_on, expires_on, agency_id, city_name,
           county_fips, address_norm, zip, units, details FROM business_licenses ORDER BY source_record_id`,
      )
      .all<{ details: string }>();
    expect(JSON.parse(results[0].details)).toEqual(DETAILS);
    expect(results).toEqual([
      {
        source_record_id: 'R99-0001H',
        category: 'rental',
        license_type: 'R Rental Housing',
        name: null,
        status: 'active',
        status_raw: 'Issued',
        applied_on: '2099-01-04',
        expires_on: '2101-01-01',
        agency_id: 'city-rochester',
        city_name: 'Rochester',
        county_fips: '27109',
        address_norm: '100 EXAMPLE AVE SE|ROCHESTER',
        zip: '55900',
        units: 1,
        details: expect.any(String),
      },
      expect.objectContaining({
        source_record_id: 'R99-0002H',
        status: 'expired',
        status_raw: 'Expired-Final Warning',
        address_norm: '200 SAMPLE ST NW|ROCHESTER',
      }),
    ]);
    const { results: contacts } = await db
      .prepare(
        `SELECT c.role, c.role_raw, c.name, c.name_norm, c.address FROM license_contacts c JOIN business_licenses l ON l.id = c.business_license_id
         WHERE l.source_record_id = 'R99-0001H' ORDER BY c.id`,
      )
      .all();
    expect(contacts).toEqual([
      { role: 'owner', role_raw: 'Owner', name: 'EXAMPLE, PAT', name_norm: 'EXAMPLE PAT', address: '1 SAMPLE RD, ANYTOWN MN 55000' },
      {
        role: 'other',
        role_raw: 'Manager',
        name: 'ALEX SAMPLE',
        name_norm: 'ALEX SAMPLE',
        address: '10 NW EXAMPLE DR, STE 1, ROCHESTER, MN, 55900',
      },
      {
        role: 'other',
        role_raw: 'Manager company',
        name: 'EXAMPLE PROPERTY MANAGEMENT',
        name_norm: 'EXAMPLE PROPERTY MANAGEMENT',
        address: '10 NW EXAMPLE DR, STE 1, ROCHESTER, MN, 55900',
      },
      {
        role: 'other',
        role_raw: 'Manager',
        name: 'JORDAN EXAMPLE',
        name_norm: 'JORDAN EXAMPLE',
        address: '10 NW EXAMPLE DR, STE 1, ROCHESTER, MN, 55900',
      },
    ]);
    const { results: people } = await db.prepare('SELECT name, entity_kind, role FROM people_index ORDER BY id').all();
    expect(people).toEqual([
      { name: 'EXAMPLE, PAT', entity_kind: 'unknown', role: 'license_owner' },
      { name: 'EXAMPLE, PAT', entity_kind: 'unknown', role: 'license_owner' },
    ]);
  });

  it('fetches no detail page again while the grid row is unchanged', async () => {
    const db = createTestDb();
    await ingestAccelaLicenses(NEAR_SITE, context(db, fetchAccela([])));
    const urls: string[] = [];
    const result = await ingestAccelaLicenses(NEAR_SITE, context(db, fetchAccela(urls), JSON.stringify({ lastRefreshAt: NOW })));
    expect(result.rowsChanged).toBe(0);
    // The form and the window's search, which still returns both rows.
    expect(urls).toEqual([SEARCH_URL, SEARCH_URL]);
  });

  it('stops mid-page when out of time and stores the licenses read so far', async () => {
    const db = createTestDb();
    const urls: string[] = [];
    const run = context(db, fetchAccela([]));
    // The first detail fetch spends the run's time.
    run.fetch = fetchAccela(urls, () => {
      run.budget.deadline = 0;
    });
    const stopped = await ingestAccelaLicenses(NEAR_SITE, run);
    expect(stopped.done).toBe(false);
    expect(urls.filter((url) => url.startsWith(DETAIL_URL))).toHaveLength(1);
    const { results } = await db.prepare('SELECT source_record_id FROM business_licenses').all();
    expect(results).toEqual([{ source_record_id: 'R99-0001H' }]);
  });

  it('splits a page of many licenses across batches and stores them all', async () => {
    const db = createTestDb();
    const page = FIXTURE.results[0];
    const rowStart = page.indexOf('<tr class="ACA_TabRow_Odd"');
    const rowEnd = page.indexOf('<tr class="ACA_TabRow_Even"');
    const row = page.slice(rowStart, rowEnd);
    const rows = Array.from({ length: 40 }, (_, i) =>
      row.replaceAll('R99-0001H', `R99-${String(i).padStart(4, '0')}X`).replaceAll('capID3=00001', `capID3=1${i}`),
    );
    const bigPage = page.slice(0, rowStart) + rows.join('') + page.slice(page.indexOf('</table>'));
    const run = context(db, fetchAccela([]));
    const fetch = run.fetch;
    run.fetch = async (url, init = {}) => {
      if (url === SEARCH_URL && init.method === 'POST' && new URLSearchParams(init.body as string).get(START) === '01/01/2099')
        return new Response(bigPage);
      return fetch(url, init);
    };
    const result = await ingestAccelaLicenses(NEAR_SITE, run);
    expect(result.rowsChanged).toBe(40);
    const count = async (table: string) => (await db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n;
    expect(await count('business_licenses')).toBe(40);
    expect(await count('license_contacts')).toBe(160);
    expect(await count('people_index')).toBe(40);
  });

  it('keeps a contact with only a company, only a person, or no address', () => {
    const block = (spans: string) =>
      `<span id="x_lblRecordStatus">Issued</span><h2>Manager information</h2><table><tr><td>${spans}</td></tr></table>`;
    const company = "<span class='contactinfo_businessname'>EXAMPLE MANAGEMENT</span>";
    const person = "<span class='contactinfo_firstname'>ALEX </span><span class='contactinfo_lastname'>SAMPLE</span>";
    expect(readDetail(block(company), 'u').contacts).toEqual([
      { role: 'other', roleRaw: 'Manager company', name: 'EXAMPLE MANAGEMENT', address: null },
    ]);
    expect(readDetail(block(person), 'u').contacts).toEqual([{ role: 'other', roleRaw: 'Manager', name: 'ALEX SAMPLE', address: null }]);
  });

  it('refuses a page with no record detail or an unreadable unit count', () => {
    expect(() => readDetail('<html></html>', 'https://example.test/d')).toThrow(
      'rochester-licenses: https://example.test/d has no record detail',
    );
    const page = FIXTURE.detail_page.replace(
      "FontSize'>1</span></div>\n<div class='MoreDetail_ItemColASI MoreDetail_ItemCol1'><span class='ACA_SmLabelBolder font11px'>Next",
      "FontSize'>one</span></div>\n<div class='MoreDetail_ItemColASI MoreDetail_ItemCol1'><span class='ACA_SmLabelBolder font11px'>Next",
    );
    expect(() => readDetail(page, 'https://example.test/d')).toThrow(
      'rochester-licenses: https://example.test/d has a non-numeric unit count "one"',
    );
  });

  it('reads a detail page with no owner, contacts or application data', () => {
    expect(readDetail('<span id="x_lblRecordStatus">Issued</span>', 'https://example.test/d')).toEqual({
      units: null,
      details: null,
      contacts: [],
    });
  });

  it('reads the real detail page', () => {
    const detail = readDetail(readFileSync(join(SAMPLES, 'detail-R25-0240H.html'), 'utf8'), 'https://example.test/d');
    expect(detail).toEqual({
      units: 1,
      details: {
        project_description: 'CONDO, UNIT 908',
        building_type: 'Condominium',
        term_of_certificate_years: '2',
        variance: 'No',
        owner_occupies_one_unit: 'No',
        in_compliance_date: '12/30/2025',
        next_inspection_date: '08/01/2027',
        parcel_number: '080524',
        subdivision: 'CENTER PLAZA CONDOS',
      },
      contacts: [
        { role: 'owner', roleRaw: 'Owner', name: 'NGUYEN, TERRY', address: '5328 KAHALAKUA ST, HONOLULU HI 96821' },
        { role: 'other', roleRaw: 'Manager', name: 'TONYA SCHUMMER', address: '2689 NW COMMERCE DR, STE 100, ROCHESTER, MN, 55901' },
        {
          role: 'other',
          roleRaw: 'Manager company',
          name: 'ATWOOD MANAGEMENT',
          address: '2689 NW COMMERCE DR, STE 100, ROCHESTER, MN, 55901',
        },
        { role: 'other', roleRaw: 'Manager', name: 'REBECCA KIM', address: '209 S 2 ST, STE 100, ROCHESTER, MN, 56001' },
        { role: 'other', roleRaw: 'Manager company', name: 'ATWOOD MANAGEMENT', address: '209 S 2 ST, STE 100, ROCHESTER, MN, 56001' },
      ],
    });
  });

  it('reads the real result grid, moving the leading quadrant last', () => {
    const rows = licenseRows(SITE, readFileSync(join(SAMPLES, 'results-page1.html'), 'utf8'));
    expect(rows).toHaveLength(10);
    expect(rows[0]).toMatchObject({
      license_number: 'R25-0240H',
      category: 'rental',
      license_type: 'R Rental Housing',
      name: null,
      status: 'active',
      applied_on: '2025-07-17',
      expires_on: '2027-08-01',
      address_norm: '220 BROADWAY AVE S|ROCHESTER',
      zip: '55904',
    });
    const statuses = Object.fromEntries(rows.map((row) => [row.status_raw, row.status]));
    expect(statuses).toEqual({
      Issued: 'active',
      Renewal: 'other',
      'Expired-Final Warning': 'expired',
      'Expired-First Warning': 'expired',
      Terminated: 'inactive',
      Denied: 'cancelled',
    });
  });

  it('searches a wider window when a search finds one record and Accela opens it instead of a grid', async () => {
    const db = createTestDb();
    const searches: string[] = [];
    const site = { ...SITE, firstOpenedDate: '2098-12-25' };
    const fetch = fetchByRange(searches, { '12/25/2098-12/31/2098': FIXTURE.detail_page, '12/25/2098-01/05/2099': FIXTURE.results[0] });
    const run = context(db, fetch);
    expect(await ingestAccelaLicenses(site, run)).toMatchObject({ done: true });
    expect(searches).toEqual(['12/25/2098-12/31/2098', '12/25/2098-01/05/2099']);
    const { results } = await db.prepare('SELECT source_record_id FROM business_licenses ORDER BY 1').all();
    expect(results).toEqual([{ source_record_id: 'R99-0001H' }, { source_record_id: 'R99-0002H' }]);
    expect(run.skips).toMatchObject({ skipped: 0 });
  });

  it('widens back into earlier weeks at the end of a pass, and skips and counts a window that still finds one record among the windows read', async () => {
    const searches: string[] = [];
    const site = { ...SITE, firstOpenedDate: '2098-12-25' };
    const one = FIXTURE.detail_page;
    const run = context(createTestDb(), fetchByRange(searches, { '01/01/2099-01/05/2099': one, '12/25/2098-01/05/2099': one }));
    expect(await ingestAccelaLicenses(site, run)).toMatchObject({ done: true });
    expect(searches).toEqual(['12/25/2098-12/31/2098', '01/01/2099-01/05/2099', '12/25/2098-01/05/2099']);
    expect(run.skips).toEqual({
      checked: 3,
      skipped: 1,
      first: 'rochester-licenses: the 2098-12-25 to 2099-01-05 search finds one record and shows no grid row for it',
    });
  });

  it(`stops widening a window after ${MAX_WIDENINGS} wider searches`, async () => {
    const searches: string[] = [];
    const site = { ...SITE, firstOpenedDate: '2098-10-01' };
    const run = context(createTestDb(), fetchByRange(searches, {}, FIXTURE.detail_page));
    expect(await ingestAccelaLicenses(site, run)).toMatchObject({ done: true });
    expect(searches).toHaveLength(2 * (MAX_WIDENINGS + 1));
    expect(searches.slice(MAX_WIDENINGS, MAX_WIDENINGS + 2)).toEqual(['10/01/2098-12/02/2098', '12/03/2098-12/09/2098']);
    expect(run.skips).toMatchObject({ checked: 4, skipped: 2 });
    expect(tooManySkipped(run.skips as Skips)).toBe(false);
  });

  it('pauses before a wider search when the tick is out of time, keeping its window', async () => {
    const searches: string[] = [];
    const site = { ...SITE, firstOpenedDate: '2098-12-25' };
    const fetch = fetchByRange(searches, {}, FIXTURE.detail_page);
    const run = context(createTestDb(), async (url, init) => {
      run.budget.deadline = 0;
      return fetch(url, init);
    });
    const paused = await ingestAccelaLicenses(site, run);
    expect(paused.done).toBe(false);
    expect(JSON.parse(paused.cursor as string).pass).toMatchObject({ from: '2098-12-25' });
    expect(searches).toEqual(['12/25/2098-12/31/2098']);
  });
});
