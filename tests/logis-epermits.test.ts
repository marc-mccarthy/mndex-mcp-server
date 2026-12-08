import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withCookieJar } from '../src/ingest/cookie-jar.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  BASE,
  CITIES,
  type Cursor,
  dateFields,
  type ExportRecord,
  exportRecords,
  firstWindow,
  formFields,
  logisEpermits,
  nextWindow,
  readWindow,
  resultCount,
  SOURCE_ID,
  toPermit,
} from '../src/ingest/logis-epermits.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';
import { buildXlsx } from './xlsx-file.js';

type Cells = Record<string, string>;

const FIXTURE: {
  searchPage: { hiddenFields: Record<string, string>; exportForm: Record<string, string> };
  export: { contentType: string; rows: Cells[] };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'logis-epermits.json'), 'utf8'));
const [HEADER, ...ROWS] = FIXTURE.export.rows;
const NOW = '2026-12-06T15:00:00Z';
const LATER = '2026-12-07T15:00:00Z';
const MAPLE_GROVE = CITIES.find((city) => city.code === 'mg') ?? CITIES[0];
const EXCEL_X = 'm$m$b$b$grd$ctl00$ctl02$ctl00$btnExcel.x';

const hidden = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map(([name, value]) => `<input type="hidden" name="${name}" id="${name}" value="${value}" />`)
    .join('\n');

function searchPage(): string {
  return `<form method="post" id="f">${hidden(FIXTURE.searchPage.hiddenFields)}
<input id="m_m_b_b_txtPermitNbr" name="m$m$b$b$txtPermitNbr" type="text" value="MG______" />
<input id="m_m_b_b_dpIssuedDateFrom_dateInput_ClientState" name="m_m_b_b_dpIssuedDateFrom_dateInput_ClientState" type="hidden" />
<input type="button" name="m$m$b$b$btnSearch" value="Search" />
<input type="checkbox" name="unticked" value="on" /></form>`;
}

function resultsPage(total: number): string {
  const fields = { ...FIXTURE.searchPage.hiddenFields, __VIEWSTATE: 'RESULTS_VIEWSTATE' };
  return `<form method="post" id="f">${hidden(fields)}
<input name="m$m$b$b$dpIssuedDateFrom" type="text" value="${FIXTURE.searchPage.exportForm.m$m$b$b$dpIssuedDateFrom}" />
<input id="m_m_b_b_dpIssuedDateFrom_dateInput_ClientState" name="m_m_b_b_dpIssuedDateFrom_dateInput_ClientState" type="hidden" />
<input type="image" name="m$m$b$b$grd$ctl00$ctl02$ctl00$btnExcel" src="/img/excel.png" />
<span>${total === 0 ? '0 to 0' : `1 to ${Math.min(10, total)}`} of ${total}</span></form>`;
}

function sheetCells(rows: Cells[]): Cells {
  const cells: Cells = {};
  for (const [index, row] of [HEADER, ...rows].entries()) {
    for (const [column, value] of Object.entries(row)) cells[`${column}${index + 1}`] = value;
  }
  return cells;
}

interface Site {
  fetch: SourceFetch;
  requests: { method: string; url: string; form: URLSearchParams }[];
}

// The live postback flow: a search needs the date client state, and an export that leaves the dates out gets the page on screen.
function fakeSite(windows: Record<string, Cells[]>, overrides: { exportType?: string; exportStatus?: number } = {}): Site {
  const requests: Site['requests'] = [];
  const fetch: SourceFetch = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
    requests.push({ method, url, form });
    const city = new URL(url).searchParams.get('city');
    if (method === 'GET') return new Response(searchPage(), { headers: { 'Set-Cookie': 'epermits.sess=abc; path=/' } });
    expect(new Headers(init.headers).get('Cookie')).toBe('epermits.sess=abc');
    const from = form.get('m$m$b$b$dpIssuedDateFrom');
    const datesSet = JSON.parse(form.get('m_m_b_b_dpIssuedDateFrom_dateInput_ClientState') || '{}').valueAsString === `${from}-00-00-00`;
    const rows = windows[`${city}|${from}`] ?? [];
    if (form.get('__EVENTTARGET') === 'm$m$b$b$btnSearch') {
      expect(form.get('__VIEWSTATE')).toBe('SYNTHETIC_VIEWSTATE');
      expect(form.has('m$m$b$b$btnSearch')).toBe(false);
      expect(form.has('unticked')).toBe(false);
      return new Response(resultsPage(datesSet ? rows.length : 0));
    }
    expect(form.get('__VIEWSTATE')).toBe('RESULTS_VIEWSTATE');
    expect(form.get(EXCEL_X)).toBe('5');
    if (overrides.exportStatus !== undefined) return new Response('down', { status: overrides.exportStatus });
    const shown = datesSet ? rows : rows.slice(0, 10);
    const body = await buildXlsx(sheetCells(shown));
    const type = overrides.exportType ?? FIXTURE.export.contentType;
    return new Response(body, { headers: type === '' ? {} : { 'Content-Type': type } });
  };
  return { fetch, requests };
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

function record(row: Cells): ExportRecord {
  return exportRecords([Object.values(HEADER), Object.keys(HEADER).map((column) => row[column] ?? '')], MAPLE_GROVE)[0];
}

function manyRows(count: number): Cells[] {
  return Array.from({ length: count }, (_, n) => ({ ...ROWS[0], A: `MG${800000 + n}` }));
}

describe('formFields', () => {
  it('keeps what a browser posts and decodes entities', () => {
    const html = `<input type="hidden" name="__VIEWSTATE" value="a&amp;b" />
<input value="&quot;x&quot;&#39;&#x41;" name="m$m$b$b$txtPermitNbr" type="text" />
<input name="noValue" type="text" />
<input name="ticked" type="checkbox" value="on" checked />
<input name="unticked" type="radio" value="on" />
<input name="go" type="submit" value="Go" />
<input type="image" name="pic" />
<input id="nameless" />`;
    expect(formFields(html)).toEqual({ __VIEWSTATE: 'a&b', m$m$b$b$txtPermitNbr: `"x"'A`, noValue: '', ticked: 'on' });
  });

  it('refuses a page with no view state', () => {
    expect(() => formFields('<input name="x" />')).toThrow(`${SOURCE_ID}: the search page has no __VIEWSTATE`);
  });
});

describe('dateFields', () => {
  it('fills the picker, its text box and its client state', () => {
    const fields = dateFields('2026-11-01', '2026-11-30');
    expect(fields.m$m$b$b$dpIssuedDateFrom).toBe('2026-11-01');
    expect(fields.m$m$b$b$dpIssuedDateTo$dateInput).toBe('11/30/2026');
    expect(JSON.parse(fields.m_m_b_b_dpIssuedDateFrom_dateInput_ClientState)).toMatchObject({
      validationText: '2026-11-01-00-00-00',
      valueAsString: '2026-11-01-00-00-00',
      lastSetTextBoxValue: '11/1/2026',
    });
  });
});

describe('resultCount', () => {
  it('reads the pager total or refuses a page without one', () => {
    expect(resultCount('<span>1 to 10 of 1051</span>', MAPLE_GROVE)).toBe(1051);
    expect(() => resultCount('<p>Search</p>', MAPLE_GROVE)).toThrow('the Maple Grove search returned no result count');
  });
});

describe('exportRecords and toPermit', () => {
  it('maps a permit with the city, dates and contractor', () => {
    const permit = toPermit(MAPLE_GROVE, record(ROWS[0]));
    expect(permit.recordId).toBe('mg:MG900001');
    expect(permit.row).toEqual({
      permit_number: 'MG900001',
      agency_id: 'city-maple-grove',
      city_name: 'Maple Grove',
      county_fips: '27053',
      permit_type: 'Building',
      sub_type: 'Deck',
      work_type: 'New',
      description: 'Build new 12x16 deck',
      status: 'issued',
      applied_on: '2099-01-01',
      issued_on: '2099-01-05',
      finaled_on: null,
      expires_on: null,
      cancelled_on: null,
      address: '100 Example La N',
      address_norm: '100 EXAMPLE LN N|MAPLE GROVE',
      contractor_name: 'EXAMPLE DECKS LLC',
      contractor_name_norm: 'EXAMPLE DECKS',
      detail_url: `${BASE}/permits/permitdetails.aspx?city=mg&permitnbr=MG900001`,
    });
  });

  it('sets the status from the final, cancelled and issued dates', () => {
    expect(toPermit(MAPLE_GROVE, record(ROWS[1])).row).toMatchObject({ status: 'finaled', finaled_on: '2099-01-20' });
    expect(toPermit(MAPLE_GROVE, record({ ...ROWS[1], L: '72706' })).row).toMatchObject({
      status: 'cancelled',
      cancelled_on: '2099-01-21',
    });
    expect(toPermit(MAPLE_GROVE, record({ ...ROWS[0], H: '' })).row.status).toBe('applied');
  });

  it('leaves out a contractor and an address_norm that are not there', () => {
    expect(toPermit(MAPLE_GROVE, record(ROWS[2])).row).toMatchObject({ contractor_name: null, contractor_name_norm: null });
    expect(toPermit(MAPLE_GROVE, record({ ...ROWS[0], F: 'Example La N' })).row.address_norm).toBeNull();
    expect(toPermit(MAPLE_GROVE, record({ ...ROWS[0], F: '' })).row).toMatchObject({ address: null, address_norm: null });
  });

  it('refuses a date that is not an Excel serial', () => {
    expect(() => toPermit(MAPLE_GROVE, record({ ...ROWS[0], I: '1/2/2099' }))).toThrow(
      `${SOURCE_ID}: MG900001 has a non-numeric Applied Date "1/2/2099"`,
    );
  });

  it('skips rows with no permit number and refuses a missing column', () => {
    expect(exportRecords([Object.values(HEADER), [], ['  ']], MAPLE_GROVE)).toEqual([]);
    expect(() => exportRecords([Object.values(HEADER).slice(0, 5)], MAPLE_GROVE)).toThrow('the Maple Grove export has no "Address" column');
    expect(() => exportRecords([], MAPLE_GROVE)).toThrow('has no "Permit #" column');
  });
});

describe('readWindow', () => {
  it('searches, then exports with the dates restated', async () => {
    const site = fakeSite({ 'mg|2026-11-01': ROWS });
    const records = await readWindow(withCookieJar(site.fetch), MAPLE_GROVE, '2026-11-01', '2026-11-30');
    expect(records.map((r) => r.id)).toEqual(['MG900001', 'MG900002', 'MG900003']);
    expect(site.requests.map((r) => r.method)).toEqual(['GET', 'POST', 'POST']);
    expect(site.requests[0].url).toBe(`${BASE}/search.aspx?city=mg`);
    expect(site.requests[2].form.get('m$m$b$b$dpIssuedDateTo')).toBe('2026-11-30');
  });

  it('skips the export when the search finds nothing', async () => {
    const site = fakeSite({});
    expect(await readWindow(withCookieJar(site.fetch), MAPLE_GROVE, '2026-11-01', '2026-11-30')).toEqual([]);
    expect(site.requests).toHaveLength(2);
  });

  it('refuses an export that holds fewer permits than the search found', async () => {
    const site = fakeSite({ 'mg|2026-11-01': manyRows(12) });
    const shortExport: SourceFetch = async (url, init) => {
      const form = new URLSearchParams(typeof init?.body === 'string' ? init.body : '');
      if (form.has(EXCEL_X)) form.delete('m_m_b_b_dpIssuedDateFrom_dateInput_ClientState');
      return site.fetch(url, init?.body === undefined ? init : { ...init, body: form.toString() });
    };
    await expect(readWindow(withCookieJar(shortExport), MAPLE_GROVE, '2026-11-01', '2026-11-30')).rejects.toThrow(
      `${SOURCE_ID}: the Maple Grove export for 2026-11-01 to 2026-11-30 has 10 permits, the search found 12`,
    );
  });

  it('refuses an export that is not an xlsx file, and a failed request', async () => {
    const html = fakeSite({ 'mg|2026-11-01': ROWS }, { exportType: 'text/html; charset=utf-8' });
    await expect(readWindow(withCookieJar(html.fetch), MAPLE_GROVE, '2026-11-01', '2026-11-30')).rejects.toThrow(
      'the Maple Grove export for 2026-11-01 to 2026-11-30 is not an xlsx file',
    );
    const untyped = fakeSite({ 'mg|2026-11-01': ROWS }, { exportType: '' });
    await expect(readWindow(withCookieJar(untyped.fetch), MAPLE_GROVE, '2026-11-01', '2026-11-30')).rejects.toThrow('is not an xlsx file');
    const down = fakeSite({ 'mg|2026-11-01': ROWS }, { exportStatus: 503 });
    await expect(readWindow(withCookieJar(down.fetch), MAPLE_GROVE, '2026-11-01', '2026-11-30')).rejects.toThrow(
      `${SOURCE_ID}: ${BASE}/search.aspx?city=mg answered HTTP 503 to a postback`,
    );
    const noPage: SourceFetch = async () => new Response('gone', { status: 404 });
    await expect(readWindow(noPage, MAPLE_GROVE, '2026-11-01', '2026-11-30')).rejects.toThrow(
      `${SOURCE_ID}: ${BASE}/search.aspx?city=mg answered HTTP 404`,
    );
  });
});

describe('windows', () => {
  it('backfills each city month by month from a year back, then moves on', () => {
    const first = firstWindow(true, '2026-12-06');
    expect(first).toEqual({ backfill: true, city: 0, from: '2025-12-01', to: '2025-12-31', row: 0 });
    const windows: Cursor[] = [];
    for (let window: Cursor | null = first; window !== null; window = nextWindow(window, '2026-12-06')) windows.push(window);
    expect(windows).toHaveLength(13 * CITIES.length);
    expect(windows[1]).toMatchObject({ city: 0, from: '2026-01-01', to: '2026-01-31' });
    expect(windows[12]).toMatchObject({ city: 0, from: '2026-12-01', to: '2026-12-31' });
    expect(windows[13]).toMatchObject({ city: 1, from: '2025-12-01', to: '2025-12-31' });
  });

  it('rereads the last 60 days in every city after the first load', () => {
    const first = firstWindow(false, '2026-12-06');
    expect(first).toEqual({ backfill: false, city: 0, from: '2026-10-07', to: '2026-12-06', row: 0 });
    expect(nextWindow({ ...first, row: 40 }, '2026-12-06')).toEqual({ ...first, city: 1 });
    expect(nextWindow({ ...first, city: CITIES.length - 1 }, '2026-12-06')).toBeNull();
  });
});

describe('logisEpermits', () => {
  it('runs daily', () => {
    expect(logisEpermits).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('loads a year of permits with contractors, then picks up changes from the recent window', async () => {
    const db = createTestDb();
    const first = await logisEpermits.run(context(db, fakeSite({ 'mg|2026-11-01': ROWS }).fetch, NOW));
    expect(first).toEqual({ done: true, cursor: null, rowsChanged: 3 });
    const permits = await db.prepare('SELECT source_record_id, status, changed_at FROM permits ORDER BY source_record_id').all();
    expect(permits.results).toEqual([
      { source_record_id: 'mg:MG900001', status: 'issued', changed_at: NOW },
      { source_record_id: 'mg:MG900002', status: 'finaled', changed_at: NOW },
      { source_record_id: 'mg:MG900003', status: 'issued', changed_at: NOW },
    ]);
    const contacts = await db.prepare("SELECT name, name_norm FROM permit_contacts WHERE role = 'contractor' ORDER BY name").all();
    expect(contacts.results).toEqual([
      { name: 'EXAMPLE DECKS LLC', name_norm: 'EXAMPLE DECKS' },
      { name: 'SAMPLE PLUMBING CO', name_norm: 'SAMPLE PLUMBING' },
    ]);
    const people = await db.prepare('SELECT name, entity_kind, role FROM people_index ORDER BY name').all();
    expect(people.results).toEqual([
      { name: 'EXAMPLE DECKS LLC', entity_kind: 'business', role: 'permit_contractor' },
      { name: 'SAMPLE PLUMBING CO', entity_kind: 'business', role: 'permit_contractor' },
    ]);

    const changed = [ROWS[0], { ...ROWS[1], G: 'OTHER PLUMBING', L: '72706' }, ROWS[2]];
    const second = await logisEpermits.run(context(db, fakeSite({ 'mg|2026-10-08': changed }).fetch, LATER, { firstLoad: false }));
    expect(second).toEqual({ done: true, cursor: null, rowsChanged: 1 });
    const after = await db
      .prepare('SELECT source_record_id, status, contractor_name, changed_at FROM permits ORDER BY source_record_id')
      .all();
    expect(after.results).toEqual([
      { source_record_id: 'mg:MG900001', status: 'issued', contractor_name: 'EXAMPLE DECKS LLC', changed_at: NOW },
      { source_record_id: 'mg:MG900002', status: 'cancelled', contractor_name: 'OTHER PLUMBING', changed_at: LATER },
      { source_record_id: 'mg:MG900003', status: 'issued', contractor_name: null, changed_at: NOW },
    ]);
    const names = await db.prepare('SELECT name FROM people_index ORDER BY name').all();
    expect(names.results).toEqual([{ name: 'EXAMPLE DECKS LLC' }, { name: 'OTHER PLUMBING' }]);
    const kinds = await db.prepare("SELECT entity_kind FROM people_index WHERE name = 'OTHER PLUMBING'").first();
    expect(kinds).toEqual({ entity_kind: 'unknown' });
  });

  it('pauses between chunks and resumes at the saved row', async () => {
    const db = createTestDb();
    const site = fakeSite({ 'av|2026-10-07': manyRows(160) });
    const paused = await logisEpermits.run(
      context(db, site.fetch, NOW, { firstLoad: false, budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }),
    );
    expect(paused.done).toBe(false);
    expect(JSON.parse(paused.cursor as string)).toEqual({ backfill: false, city: 0, from: '2026-10-07', to: '2026-12-06', row: 150 });
    expect(paused.rowsChanged).toBe(150);
    const resumed = await logisEpermits.run(context(db, site.fetch, NOW, { firstLoad: false, cursor: paused.cursor }));
    expect(resumed).toEqual({ done: true, cursor: null, rowsChanged: 10 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 160 });
  });

  it('waits for budget before reading anything', async () => {
    const site = fakeSite({});
    const result = await logisEpermits.run(
      context(createTestDb(), site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 } }),
    );
    expect(result).toEqual({ done: false, cursor: JSON.stringify(firstWindow(true, '2026-12-06')), rowsChanged: 0 });
    expect(site.requests).toHaveLength(0);
  });
});
