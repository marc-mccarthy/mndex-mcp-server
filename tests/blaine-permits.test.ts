import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../src/env.js';
import {
  addDays,
  BASE,
  blainePermits,
  type ExportRecord,
  exportRecords,
  firstDay,
  readDay,
  resultShape,
  SOURCE_ID,
  shownNumbers,
  signIn,
  toPermit,
  verificationToken,
} from '../src/ingest/blaine-permits.js';
import { withCookieJar } from '../src/ingest/cookie-jar.js';
import { createSourceFetch, type SourceFetch } from '../src/ingest/fetch.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';

const FIXTURE: {
  searchPage: {
    requestVerificationToken: string;
    searchForm: Record<string, string>;
    exportForm: Record<string, string>;
    exportRedirect: string;
  };
  export: { contentType: string; csv: string };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'blaine-permits.json'), 'utf8'));
const [HEADER, ...LINES] = FIXTURE.export.csv.trim().split('\r\n');
const NOW = '2026-12-06T15:00:00Z';
const LATER = '2026-12-07T15:00:00Z';
const TOKEN = FIXTURE.searchPage.requestVerificationToken;
const RESULTS_TOKEN = 'RESULTS_TOKEN';
const PAGE_SIZE = 14;

const tokenInput = (value: string) => `<input name="__RequestVerificationToken" type="hidden" value="${value}" />`;

function resultsPage(lines: string[]): string {
  const pages = Math.ceil(lines.length / PAGE_SIZE);
  const links = lines
    .slice(0, PAGE_SIZE)
    .map((_, n) => `<a href=${BASE}/Base/Details?EncrID=${100 + n}>permit</a>`)
    .join('\n');
  return `<form>${tokenInput(RESULTS_TOKEN)}</form>${links}${pages > 1 ? `<span>Page 1 of ${pages}</span>` : ''}`;
}

interface Site {
  fetch: SourceFetch;
  requests: { method: string; url: string; form: URLSearchParams }[];
}

// The live flow: a guest sign-in, a search that redirects to its results, an export that redirects to the CSV.
function fakeSite(
  days: Record<string, string[]>,
  overrides: { csvType?: string; csvLines?: string[]; searchStatus?: number; resultsHtml?: string } = {},
): Site {
  const requests: Site['requests'] = [];
  let searched: string[] = [];
  const fetch: SourceFetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
    requests.push({ method, url, form });
    if (url === `${BASE}/Account/Anonymous?returnUrl=%2Fims`)
      return new Response(`<form>${tokenInput(TOKEN)}</form>`, { headers: { 'Set-Cookie': '.AspNetCore.Session=guest; path=/ims' } });
    expect(new Headers(init.headers).get('Cookie')).toBe('.AspNetCore.Session=guest');
    if (url === `${BASE}/Find3?cat=Permits`) {
      if (overrides.searchStatus !== undefined) return new Response('down', { status: overrides.searchStatus });
      expect(Object.fromEntries(form)).toEqual({
        __RequestVerificationToken: TOKEN,
        ...FIXTURE.searchPage.searchForm,
        'find3SearchCriteria[0].DateStart': form.get('find3SearchCriteria[0].DateEnd'),
        'find3SearchCriteria[0].DateEnd': form.get('find3SearchCriteria[0].DateStart'),
      });
      searched = days[form.get('find3SearchCriteria[0].DateStart') as string] ?? [];
      if (searched.length === 0) return new Response('<strong>No Results Found. Please Try Again.</strong>');
      return new Response(null, { status: 302, headers: { Location: '/ims/Find3/Results?cat=Permits' } });
    }
    if (url === `${BASE}/Find3/Results?cat=Permits`) return new Response(overrides.resultsHtml ?? resultsPage(searched));
    if (url === `${BASE}/Find3/Find3Export?cat=Permits`) {
      expect(Object.fromEntries(form)).toEqual({ __RequestVerificationToken: RESULTS_TOKEN, ...FIXTURE.searchPage.exportForm });
      return new Response(null, { status: 302, headers: { Location: FIXTURE.searchPage.exportRedirect } });
    }
    expect(url).toBe(FIXTURE.searchPage.exportRedirect);
    const body = [HEADER, ...(overrides.csvLines ?? searched)].join('\r\n');
    return new Response(`${body}\r\n`, { headers: { 'Content-Type': overrides.csvType ?? FIXTURE.export.contentType } });
  };
  return { fetch, requests };
}

// A Worker's fetch reads through Cloudflare's cache, which keeps a .csv answer by its URL (120 minutes when the origin
// sends no Cache-Control), unless the request says cache: 'no-store'.
function zoneCache(fetch: SourceFetch): SourceFetch {
  const cached = new Map<string, { body: string; type: string }>();
  return async (url, init = {}) => {
    const cacheable = (init.method ?? 'GET') === 'GET' && new URL(url).pathname.endsWith('.csv') && init.cache !== 'no-store';
    const hit = cacheable ? cached.get(url) : undefined;
    if (hit) return new Response(hit.body, { headers: { 'Content-Type': hit.type } });
    const response = await fetch(url, init);
    if (!cacheable) return response;
    const entry = { body: await response.text(), type: response.headers.get('Content-Type') ?? '' };
    cached.set(url, entry);
    return new Response(entry.body, { headers: { 'Content-Type': entry.type } });
  };
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

function cells(line: string): string[] {
  return line.match(/("[^"]*"|[^,]*)(,|$)/g)?.map((cell) => cell.replace(/,$/, '').replace(/^"|"$/g, '')) ?? [];
}

const records = (lines: string[]): ExportRecord[] => exportRecords([cells(HEADER), ...lines.map(cells)]);

function manyLines(count: number): string[] {
  return Array.from({ length: count }, (_, n) => LINES[0].replace('B99-00001', `B99-${String(10000 + n)}`));
}

// The production chain: the loader's requests go through the source fetch, then the Worker's cache-reading fetch.
function throughSourceFetch(workerFetch: SourceFetch): SourceFetch {
  vi.stubGlobal('fetch', workerFetch);
  return createSourceFetch({ SOURCE_REQUEST_DELAY_MS: '0', SOURCE_USER_AGENT: 'MNdex test' } as Env);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('verificationToken and resultShape', () => {
  it('reads the token whatever the attribute order, or refuses a page without one', () => {
    expect(verificationToken('<input type="hidden" value="abc" name="__RequestVerificationToken" />', 'x')).toBe('abc');
    expect(() => verificationToken('<input name="__RequestVerificationToken" value="" /><input name="q" />', 'results')).toThrow(
      `${SOURCE_ID}: the results page has no __RequestVerificationToken`,
    );
  });

  it('counts the links on page 1 and the pages', () => {
    expect(resultShape(resultsPage(LINES), '2099-01-05')).toEqual({ shown: 4, pages: 1 });
    expect(resultShape(resultsPage(manyLines(30)), '2099-01-05')).toEqual({ shown: 14, pages: 3 });
    expect(() => resultShape('<p>Search Permits</p>', '2099-01-05')).toThrow(
      `${SOURCE_ID}: the search for 2099-01-05 returned neither results nor "No Results Found"`,
    );
  });

  // 2025-12-21: a search with one permit opens that permit's page, which names its link five times.
  it('counts a search that opens its only permit as one permit', () => {
    const details = [
      `<form action="/ims/Base/Details?EncrID=714128055" id="__AjaxAntiForgeryForm" method="post">${tokenInput(RESULTS_TOKEN)}</form>`,
      `<input type="hidden" name="BasicInfo.ReturnToUrl" value="${BASE}/Base/Details?EncrID=714128055" />`,
      `var returnUrl = '${BASE}/Base/Details?EncrID=714128055';`,
      `ping('${BASE}/Base/Details?EncrID=714128055');`,
      `ping('${BASE}/Base/Details?EncrID=714128055');`,
      `<a href="${BASE}/Base/Details?EncrID=711716254">Location</a>`,
    ].join('\n');
    expect(resultShape(details, '2025-12-21')).toEqual({ shown: 1, pages: 1 });
    expect(shownNumbers(`${details}<a href=${BASE}/Base/Details?EncrID=1><i class="fa fa-x"></i>&nbsp;B25-1</a>`)).toEqual([]);
  });
});

describe('exportRecords and toPermit', () => {
  it('maps a permit with the searched day as its issue date and the applicant as contractor', () => {
    const permit = toPermit(records(LINES)[1], '2099-01-05');
    expect(permit.recordId).toBe('B99-00002');
    expect(permit.row).toEqual({
      permit_number: 'B99-00002',
      agency_id: 'city-blaine',
      city_name: 'Blaine',
      county_fips: '27003',
      permit_type: 'BLDG - Commercial',
      sub_type: 'Tenant Finish (new tenants)',
      description: 'Tenant Finish - Sample Cafe',
      status: 'issued',
      status_raw: 'Issued',
      issued_on: '2099-01-05',
      address: '200 Sample St NE # 110',
      address_norm: '200 SAMPLE ST NE|BLAINE',
      contractor_name: 'Sample Builders, LLC',
      contractor_name_norm: 'SAMPLE BUILDERS',
    });
  });

  it('maps milestones in any case to a status, and keeps the raw value', () => {
    const [deck, , sign, basement] = records(LINES).map((record) => toPermit(record, '2099-01-05').row);
    expect(deck).toMatchObject({ status: 'issued', county_fips: null, address_norm: '100 EXAMPLE AVE NE|BLAINE' });
    expect(sign).toMatchObject({ status: 'finaled', status_raw: 'Finaled' });
    expect(basement).toMatchObject({ status: 'cancelled', contractor_name: 'Pat Example', contractor_name_norm: 'PAT EXAMPLE' });
    const record = records(LINES)[0];
    expect(toPermit({ ...record, milestone: 'EXPIRED', county: 'ramsey' }, '2099-01-05').row).toMatchObject({
      status: 'expired',
      county_fips: '27123',
    });
    expect(toPermit({ ...record, milestone: 'Returned' }, '2099-01-05').row).toMatchObject({ status: 'other', status_raw: 'Returned' });
    // Production milestones on 2026-12-10: 108 "Issued - 180 Day Extension", 24 "Issued - 90 Day Extension", 10 "Finaled - Pending Escrow".
    expect(toPermit({ ...record, milestone: 'Issued - 180 Day Extension' }, '2099-01-05').row).toMatchObject({
      status: 'issued',
      status_raw: 'Issued - 180 Day Extension',
    });
    expect(toPermit({ ...record, milestone: 'ISSUED - 90 DAY EXTENSION' }, '2099-01-05').row.status).toBe('issued');
    expect(toPermit({ ...record, milestone: 'Finaled - Pending Escrow' }, '2099-01-05').row.status).toBe('finaled');
    expect(toPermit({ ...record, milestone: 'Closed No Final' }, '2099-01-05').row.status).toBe('other');
    expect(toPermit({ ...record, milestone: '' }, '2099-01-05').row).toMatchObject({ status: 'other', status_raw: null });
  });

  it('leaves out an applicant and an address_norm that are not there', () => {
    const record = records(LINES)[0];
    expect(toPermit({ ...record, applicant: ' ' }, '2099-01-05').row).toMatchObject({ contractor_name: null, contractor_name_norm: null });
    expect(toPermit({ ...record, address: 'Example Ave Ne' }, '2099-01-05').row.address_norm).toBeNull();
    expect(toPermit({ ...record, address: '' }, '2099-01-05').row).toMatchObject({ address: null, address_norm: null });
  });

  it('skips rows with no permit number and refuses a missing column', () => {
    expect(exportRecords([cells(HEADER), [], ['Jan  6 2099 12:00PM', '  ', 'Fire']])).toEqual([]);
    expect(() => exportRecords([cells(HEADER).slice(0, 5)])).toThrow(`${SOURCE_ID}: the export has no "Address" column`);
    expect(() => exportRecords([])).toThrow('the export has no "RecordNumber" column');
  });
});

describe('signIn and readDay', () => {
  it('signs in as a guest, searches one day and exports it', async () => {
    const site = fakeSite({ '2099-01-05': LINES });
    const fetch = withCookieJar(site.fetch);
    const token = await signIn(fetch);
    expect(token).toBe(TOKEN);
    const read = await readDay(fetch, token, '2099-01-05');
    expect(read.map((record) => record.id)).toEqual(['B99-00001', 'B99-00002', 'PL99-0001', 'B99-00003']);
    expect(site.requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      `GET ${BASE}/Account/Anonymous?returnUrl=%2Fims`,
      `POST ${BASE}/Find3?cat=Permits`,
      `GET ${BASE}/Find3/Results?cat=Permits`,
      `POST ${BASE}/Find3/Find3Export?cat=Permits`,
      `GET ${FIXTURE.searchPage.exportRedirect}`,
    ]);
  });

  it('reads an export that spans several result pages', async () => {
    const fetch = withCookieJar(fakeSite({ '2099-01-05': manyLines(30) }).fetch);
    expect(await readDay(fetch, await signIn(fetch), '2099-01-05')).toHaveLength(30);
  });

  it('skips the export when the search finds nothing', async () => {
    const site = fakeSite({});
    const fetch = withCookieJar(site.fetch);
    expect(await readDay(fetch, await signIn(fetch), '2099-01-06')).toEqual([]);
    expect(site.requests).toHaveLength(2);
  });

  it('refuses an export whose row count does not fit the results', async () => {
    const one = withCookieJar(fakeSite({ '2099-01-05': LINES }, { csvLines: LINES.slice(0, 3) }).fetch);
    await expect(readDay(one, await signIn(one), '2099-01-05')).rejects.toThrow(
      `${SOURCE_ID}: the export for 2099-01-05 has 3 permits, the search showed 4 on page 1 of 1`,
    );
    const paged = withCookieJar(fakeSite({ '2099-01-05': manyLines(30) }, { csvLines: manyLines(28) }).fetch);
    await expect(readDay(paged, await signIn(paged), '2099-01-05')).rejects.toThrow('has 28 permits, the search showed 14 on page 1 of 3');
    const over = withCookieJar(fakeSite({ '2099-01-05': manyLines(30) }, { csvLines: manyLines(43) }).fetch);
    await expect(readDay(over, await signIn(over), '2099-01-05')).rejects.toThrow('has 43 permits');
  });

  // samples/blaine-permits/results-2026-12-08-page-1.html: 14 permits on page 1 of 3. An export of the right size
  // from another day would pass the count check alone.
  it('refuses an export that lacks a permit page 1 of the results shows', async () => {
    const saved = readFileSync(join(import.meta.dirname, '..', 'samples', 'blaine-permits', 'results-2026-12-08-page-1.html'), 'utf8');
    // The saved page's session tokens were replaced with "session-token".
    const page = saved.replaceAll('session-token', RESULTS_TOKEN);
    const shown = [
      '04901',
      '04900',
      '04899',
      '04898',
      '04897',
      '04895',
      '04894',
      '04893',
      '04892',
      '04891',
      '04890',
      '04889',
      '04886',
      '04884',
    ].map((n) => `B26-${n}`);
    const line = (number: string) => LINES[0].replace('B99-00001', number);
    const others = Array.from({ length: 19 }, (_, n) => line(`B26-047${String(10 + n)}`));
    const whole = withCookieJar(fakeSite({ '2026-12-08': ['x'] }, { resultsHtml: page, csvLines: [...shown.map(line), ...others] }).fetch);
    expect(await readDay(whole, await signIn(whole), '2026-12-08')).toHaveLength(33);
    const wrongDay = [...shown.slice(1).map(line), ...others, line('B26-04700')];
    const stale = withCookieJar(fakeSite({ '2026-12-08': ['x'] }, { resultsHtml: page, csvLines: wrongDay }).fetch);
    await expect(readDay(stale, await signIn(stale), '2026-12-08')).rejects.toThrow(
      `${SOURCE_ID}: the export for 2026-12-08 lacks B26-04901, which page 1 of the search shows`,
    );
  });

  it('refuses an export that is not CSV, a failed search and a failed sign-in', async () => {
    const html = withCookieJar(fakeSite({ '2099-01-05': LINES }, { csvType: 'text/html' }).fetch);
    await expect(readDay(html, await signIn(html), '2099-01-05')).rejects.toThrow(
      `${SOURCE_ID}: the export for 2099-01-05 is not a CSV file`,
    );
    const down = withCookieJar(fakeSite({}, { searchStatus: 503 }).fetch);
    await expect(readDay(down, await signIn(down), '2099-01-05')).rejects.toThrow(
      `${SOURCE_ID}: ${BASE}/Find3?cat=Permits answered HTTP 503`,
    );
    const gone: SourceFetch = async () => new Response('gone', { status: 404 });
    await expect(signIn(gone)).rejects.toThrow(`${SOURCE_ID}: ${BASE}/Account/Anonymous?returnUrl=%2Fims answered HTTP 404`);
    const noToken: SourceFetch = async () => new Response('<p>Welcome</p>');
    await expect(signIn(noToken)).rejects.toThrow('the guest sign-in page has no __RequestVerificationToken');
  });

  it('refuses an export with no body', async () => {
    const site = fakeSite({ '2099-01-05': LINES });
    const empty: SourceFetch = async (url, init) =>
      url === FIXTURE.searchPage.exportRedirect ? new Response(null, { headers: { 'Content-Type': 'text/csv' } }) : site.fetch(url, init);
    const fetch = withCookieJar(empty);
    await expect(readDay(fetch, await signIn(fetch), '2099-01-05')).rejects.toThrow('is not a CSV file');
    const untyped: SourceFetch = async (url, init) =>
      url === FIXTURE.searchPage.exportRedirect ? new Response(new Uint8Array(1)) : site.fetch(url, init);
    const plain = withCookieJar(untyped);
    await expect(readDay(plain, await signIn(plain), '2099-01-05')).rejects.toThrow('is not a CSV file');
  });
});

describe('days', () => {
  it('backfills a year on the first load and rereads 30 days later', () => {
    expect(firstDay(true, '2026-12-06')).toBe('2025-12-06');
    expect(firstDay(false, '2026-12-06')).toBe('2026-11-06');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});

describe('blainePermits', () => {
  it('runs daily', () => {
    expect(blainePermits).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('loads a year of permits with applicants, then picks up milestone changes', async () => {
    const db = createTestDb();
    const site = fakeSite({ '2026-11-24': LINES });
    const first = await blainePermits.run(context(db, site.fetch, NOW));
    expect(first).toEqual({ done: true, cursor: null, rowsChanged: 4 });
    expect(site.requests.filter((request) => request.url.includes('Anonymous'))).toHaveLength(1);
    expect(site.requests.filter((request) => request.url === `${BASE}/Find3?cat=Permits`)).toHaveLength(366);
    const permits = await db.prepare('SELECT source_record_id, status, issued_on, changed_at FROM permits ORDER BY source_record_id').all();
    expect(permits.results).toEqual([
      { source_record_id: 'B99-00001', status: 'issued', issued_on: '2026-11-24', changed_at: NOW },
      { source_record_id: 'B99-00002', status: 'issued', issued_on: '2026-11-24', changed_at: NOW },
      { source_record_id: 'B99-00003', status: 'cancelled', issued_on: '2026-11-24', changed_at: NOW },
      { source_record_id: 'PL99-0001', status: 'finaled', issued_on: '2026-11-24', changed_at: NOW },
    ]);
    const contacts = await db.prepare("SELECT name FROM permit_contacts WHERE role = 'applicant' ORDER BY name").all();
    expect(contacts.results.map((row) => row.name)).toEqual(['Example Decks LLC', 'Pat Example', 'Sample Builders, LLC', 'Test Signs Inc']);
    const people = await db.prepare("SELECT name, entity_kind FROM people_index WHERE role = 'permit_applicant' ORDER BY name").all();
    expect(people.results).toEqual([
      { name: 'Example Decks LLC', entity_kind: 'business' },
      { name: 'Pat Example', entity_kind: 'unknown' },
      { name: 'Sample Builders, LLC', entity_kind: 'business' },
      { name: 'Test Signs Inc', entity_kind: 'business' },
    ]);

    const changed = [LINES[0].replace(',Issued,', ',Finaled,'), ...LINES.slice(1)];
    const recent = fakeSite({ '2026-11-24': changed });
    const second = await blainePermits.run(context(db, recent.fetch, LATER, { firstLoad: false }));
    expect(second).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(recent.requests.filter((request) => request.url === `${BASE}/Find3?cat=Permits`)).toHaveLength(31);
    const deck = await db.prepare("SELECT status, changed_at FROM permits WHERE source_record_id = 'B99-00001'").first();
    expect(deck).toEqual({ status: 'finaled', changed_at: LATER });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM people_index WHERE source_id = 'blaine-permits'").first()).toEqual({ n: 4 });
  });

  it('pauses on the day it could not finish and resumes there', async () => {
    const db = createTestDb();
    const site = fakeSite({ '2026-11-06': manyLines(160) });
    const paused = await blainePermits.run(
      context(db, site.fetch, NOW, { firstLoad: false, budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }),
    );
    expect(paused).toEqual({ done: false, cursor: JSON.stringify({ day: '2026-11-06' }), rowsChanged: 150 });
    const resumed = await blainePermits.run(context(db, site.fetch, LATER, { firstLoad: false, cursor: paused.cursor }));
    expect(resumed).toEqual({ done: true, cursor: null, rowsChanged: 10 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 160 });
  });

  // Production, 2026-12-10: 4,938 of 5,113 permits had no county; the export's County is mostly blank.
  it("takes a blank county from the one county of the parcels at the address, and keeps the export's own", async () => {
    const db = createTestDb();
    const parcel = (pin: string, county: string, addressNorm: string) =>
      db
        .prepare(`INSERT INTO parcels (source_id, source_record_id, fetched_at, content_hash, first_seen_at, changed_at, state_pin,
          county_pin, county_fips, address_norm) VALUES ('metrogis-parcels', ?1, 'x', 'h', 'x', 'x', ?1, ?1, ?2, ?3)`)
        .bind(pin, county, addressNorm)
        .run();
    await parcel('27003-1', '27003', '100 EXAMPLE AVE NE|BLAINE');
    await parcel('27003-2', '27003', '300 TEST BLVD NE|BLAINE');
    await parcel('27123-3', '27123', '300 TEST BLVD NE|BLAINE');
    await parcel('27123-4', '27123', '200 SAMPLE ST NE|BLAINE');
    const site = fakeSite({ '2026-12-05': LINES });
    await blainePermits.run(context(db, site.fetch, NOW, { firstLoad: false, cursor: JSON.stringify({ day: '2026-12-05' }) }));
    const counties = await db.prepare('SELECT source_record_id AS id, county_fips FROM permits ORDER BY id').all();
    expect(counties.results).toEqual([
      { id: 'B99-00001', county_fips: '27003' },
      { id: 'B99-00002', county_fips: '27003' },
      { id: 'B99-00003', county_fips: null },
      { id: 'PL99-0001', county_fips: null },
    ]);
    const before = await db.prepare("SELECT content_hash, changed_at FROM permits WHERE source_record_id = 'B99-00001'").first();
    await parcel('27003-5', '27003', '400 FAKE LN NE|BLAINE');
    await blainePermits.run(context(db, site.fetch, LATER, { firstLoad: false, cursor: JSON.stringify({ day: '2026-12-05' }) }));
    expect(await db.prepare("SELECT content_hash, changed_at FROM permits WHERE source_record_id = 'B99-00001'").first()).toEqual(before);
    expect(await db.prepare("SELECT county_fips, changed_at FROM permits WHERE source_record_id = 'B99-00003'").first()).toEqual({
      county_fips: '27003',
      changed_at: NOW,
    });
  });

  it('checkpoints each finished day, so a run that fails later resumes at the failed day', async () => {
    const db = createTestDb();
    const site = fakeSite({ '2026-12-04': LINES });
    const failing: SourceFetch = async (url, init) => {
      const day = new URLSearchParams(typeof init?.body === 'string' ? init.body : '').get('find3SearchCriteria[0].DateStart');
      if (day === '2026-12-05') throw new Error('connection reset');
      return site.fetch(url, init);
    };
    const checkpoints: string[] = [];
    const run = blainePermits.run(
      context(db, failing, NOW, { cursor: JSON.stringify({ day: '2026-12-03' }), checkpoint: (cursor) => checkpoints.push(cursor) }),
    );
    await expect(run).rejects.toThrow('connection reset');
    expect(checkpoints).toEqual([JSON.stringify({ day: '2026-12-04' }), JSON.stringify({ day: '2026-12-05' })]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 4 });
  });

  describe("through the Worker's cache, which keeps the session's one export URL", () => {
    const lines = (from: string, count: number) => manyLines(count).map((line) => line.replace('B99-1', from));
    const site = fakeSite({ '2025-12-08': lines('B25-8', 15), '2025-12-09': lines('B25-9', 19), '2025-12-10': lines('B25-0', 11) });
    const byDay = 'SELECT issued_on, COUNT(*) AS n, MIN(source_record_id) AS first FROM permits GROUP BY issued_on';
    const resumeAt = (day: string) => JSON.stringify({ day });

    // Production on 2026-12-09: the backfill resumed at 2025-12-09 (19 permits) and got that file again for 2025-12-10.
    it('reads the export of 2025-12-10, not the 2025-12-09 one', async () => {
      const db = createTestDb();
      const result = await blainePermits.run(
        context(db, throughSourceFetch(zoneCache(site.fetch)), '2025-12-10T18:00:00Z', { cursor: resumeAt('2025-12-09') }),
      );
      expect(result).toEqual({ done: true, cursor: null, rowsChanged: 30 });
      expect((await db.prepare(byDay).all()).results).toEqual([
        { issued_on: '2025-12-09', n: 19, first: 'B25-90000' },
        { issued_on: '2025-12-10', n: 11, first: 'B25-00000' },
      ]);
    });

    // An earlier day's file whose size fits this day's pages passes the count check.
    it('stores no permit under the next day', async () => {
      const db = createTestDb();
      const result = await blainePermits.run(
        context(db, throughSourceFetch(zoneCache(site.fetch)), '2025-12-09T18:00:00Z', { cursor: resumeAt('2025-12-08') }),
      );
      expect(result).toEqual({ done: true, cursor: null, rowsChanged: 34 });
      expect((await db.prepare(byDay).all()).results).toEqual([
        { issued_on: '2025-12-08', n: 15, first: 'B25-80000' },
        { issued_on: '2025-12-09', n: 19, first: 'B25-90000' },
      ]);
    });
  });

  it('stores a permit with no applicant without a contact or people_index row', async () => {
    const db = createTestDb();
    const noApplicant = LINES[0].replace('Example Decks LLC', '');
    const result = await blainePermits.run(context(db, fakeSite({ '2026-12-01': [noApplicant] }).fetch, NOW, { firstLoad: false }));
    expect(result).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    expect(await db.prepare('SELECT contractor_name FROM permits').first()).toEqual({ contractor_name: null });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permit_contacts').first()).toEqual({ n: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM people_index').first()).toEqual({ n: 0 });
  });

  it('waits for budget before signing in', async () => {
    const site = fakeSite({});
    const result = await blainePermits.run(
      context(createTestDb(), site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 } }),
    );
    expect(result).toEqual({ done: false, cursor: JSON.stringify({ day: '2025-12-06' }), rowsChanged: 0 });
    expect(site.requests).toHaveLength(0);
  });
});
