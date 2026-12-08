import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  brooklynParkPermits,
  type MonthReports,
  parseEvents,
  parseValuation,
  REPORTS_PAGE,
  readMonth,
  readReportsPage,
  reportLinks,
  SOURCE_ID,
  toPermit,
} from '../src/ingest/brooklyn-park-permits.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { normalizeAddress, normalizeName } from '../src/ingest/normalize.js';
import type { TextLine } from '../src/ingest/pdf.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';
import { type ReportPage, reportPdf } from './pdf-file.js';

interface Report {
  url: string;
  pages: ReportPage[];
}

const FIXTURE: {
  reportsPage: { wpPage: { id: number; modified_gmt: string; link: string }; html: string };
  valuationReport: Report;
  eventReport: Report;
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'brooklyn-park-permits.json'), 'utf8'));
const NOW = '2099-03-03T15:00:00Z';
const LATER = '2099-03-04T15:00:00Z';
const UPLOADS = 'https://www.brooklynpark.org/wp-content/uploads';
const JANUARY: MonthReports = { month: '2099-01', valuation: FIXTURE.valuationReport.url, event: FIXTURE.eventReport.url };
const FEBRUARY: MonthReports = {
  month: '2099-02',
  valuation: `${UPLOADS}/2099/03/FEB-2099-PERMIT-VALUATION-RPT.pdf`,
  event: `${UPLOADS}/2099/03/February-2099-PermitEventReport-2.pdf`,
};
const MARCH_VALUATION = `${UPLOADS}/2099/04/March-2099-PermitValuationReport.pdf`;

const [VALUATION_PAGE_1, VALUATION_PAGE_2] = FIXTURE.valuationReport.pages;
const VALUATION_HEADER = VALUATION_PAGE_1.slice(0, 2);
const [EVENT_PAGE] = FIXTURE.eventReport.pages;

// Text lines as the PDF reader returns them, for the parsers alone.
function lines(pages: ReportPage[]): TextLine[] {
  return pages.flatMap((page, n) =>
    page.map((cells, row) => ({ page: n + 1, y: 560 - row * 10, cells: cells.map(([x, text]) => ({ x, text })) })),
  );
}

function grandTotal(count: number): [number, string][] {
  return [
    [424.4, 'Grand Totals     '],
    [483.5, String(count)],
  ];
}

function emptyValuation(): ReportPage[] {
  return [[...VALUATION_HEADER, grandTotal(0)]];
}

// `count` permits, each one line, numbered from 2099-00001000.
function manyPermits(count: number, issuedTo = 'MANY PERMITS INC'): ReportPage[] {
  const rows = Array.from({ length: count }, (_, n): [number, string][] => [
    [22.7, `2099-${String(1000 + n).padStart(8, '0')}`],
    [105.4, 'Permit Issued'],
    [176.7, '01/02/2099'],
    [245.7, issuedTo],
    [401.7, `${n + 1} MANY ST N`],
    [581.4, '10.00'],
    [667.3, '.00'],
    [733.9, '100.00'],
  ]);
  return [[...VALUATION_HEADER, ...rows, grandTotal(count)]];
}

function pageJson(html: string): string {
  return JSON.stringify([{ ...FIXTURE.reportsPage.wpPage, content: { rendered: html } }]);
}

interface Site {
  fetch: SourceFetch;
  urls: string[];
}

function fakeSite(html: string, files: Record<string, ReportPage[]>, status: Record<string, number> = {}): Site {
  const urls: string[] = [];
  const fetch: SourceFetch = async (url) => {
    urls.push(url);
    if (status[url] !== undefined) return new Response('down', { status: status[url] });
    if (url === REPORTS_PAGE) return new Response(pageJson(html), { headers: { 'Content-Type': 'application/json' } });
    const pages = files[url];
    if (pages === undefined) throw new Error(`unexpected fetch ${url}`);
    return new Response(await reportPdf(pages), { headers: { 'Content-Type': 'application/pdf' } });
  };
  return { fetch, urls };
}

function standardFiles(): Record<string, ReportPage[]> {
  return {
    [JANUARY.valuation]: FIXTURE.valuationReport.pages,
    [JANUARY.event as string]: FIXTURE.eventReport.pages,
    [FEBRUARY.valuation]: emptyValuation(),
    [FEBRUARY.event as string]: [EVENT_PAGE.slice(0, 4)],
  };
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

describe('reportLinks', () => {
  it('pairs each month valuation and event report by the link text, oldest first', () => {
    expect(reportLinks(FIXTURE.reportsPage.html)).toEqual([JANUARY, FEBRUARY]);
  });

  it('keeps a month with no event report and skips one with no valuation report', () => {
    const html = `<a href="${MARCH_VALUATION}">March 2099</a><a href="${UPLOADS}/2099/05/April-2099-PermitEventReport.pdf">April 2099</a>`;
    expect(reportLinks(html)).toEqual([{ month: '2099-03', valuation: MARCH_VALUATION, event: null }]);
  });

  it('refuses two reports of one kind for the same month', () => {
    const twice = `<a href="${MARCH_VALUATION}">March 2099</a><a href="${UPLOADS}/2099/04/MAR-2099-PERMIT-VALUATION-RPT.pdf">March 2099</a>`;
    expect(() => reportLinks(twice)).toThrow(`${SOURCE_ID}: the reports page has two valuation reports for 2099-03`);
  });

  it('refuses a report link not labelled with a month', () => {
    for (const label of ['Latest report', 'Smarch 2099']) {
      expect(() => reportLinks(`<a href="${MARCH_VALUATION}">${label}</a>`)).toThrow(
        `${SOURCE_ID}: the report link ${MARCH_VALUATION} is not labelled with a month`,
      );
    }
  });
});

describe('parseValuation and parseEvents', () => {
  it('reads every permit across pages, joining wrapped names and split address pieces', () => {
    const rows = parseValuation(lines(FIXTURE.valuationReport.pages), JANUARY.valuation);
    expect(rows).toEqual([
      {
        permitNumber: '2099-00000101',
        permitType: 'BPPC-C - Building Permit w PC - Com',
        status: 'Permit Issued',
        created: '12/05/2098',
        issuedTo: 'EXAMPLE BUILDERS CONSTRUCTION GROUP LLC',
        street: '100 85TH AVE N # 317',
        fees: '11,234.56',
        value: '180,000.00',
      },
      {
        permitNumber: '2099-00000102',
        permitType: 'BPPC-C - Building Permit w PC - Com',
        status: 'Permit Complete',
        created: '01/12/2099',
        issuedTo: 'SAMPLE CONTRACTING LLC',
        street: '200 SAMPLE BLVD N',
        fees: '543.21',
        value: '12,500.00',
      },
      {
        permitNumber: '2099-00000103',
        permitType: 'RRW - Roof/Siding/Windows',
        status: 'Permit Issued',
        created: '01/20/2099',
        issuedTo: 'DOE, JANE',
        street: '300 TEST RD N',
        fees: '112.18',
        value: '4,000.00',
      },
      {
        permitNumber: '2099-00000104',
        permitType: 'RRW - Roof/Siding/Windows',
        status: 'Permit Issued',
        created: '01/28/2099',
        issuedTo: 'TEST ROOFING INC',
        street: '400 EXAMPLE PKWY N',
        fees: '112.18',
        value: '6,000.00',
      },
    ]);
  });

  it('refuses a report whose permits do not add up to its Grand Totals', () => {
    const url = JANUARY.valuation;
    const missingRow = [VALUATION_PAGE_1, VALUATION_PAGE_2.filter((line) => line[0][1] !== '2099-00000104')];
    expect(() => parseValuation(lines(missingRow), url)).toThrow(`${SOURCE_ID}: ${url} has 3 permits, its Grand Totals line says 4`);
    expect(() => parseValuation(lines([VALUATION_PAGE_1]), url)).toThrow('has 2 permits, its Grand Totals line says nothing');
    expect(() => parseValuation(lines([[...VALUATION_HEADER, [[424.4, 'Grand Totals']]]]), url)).toThrow(
      'has 0 permits, its Grand Totals line says no count',
    );
  });

  it('refuses rows before a header, rows without amounts and a header missing a column', () => {
    const url = JANUARY.valuation;
    const row = VALUATION_PAGE_1[3];
    expect(() => parseValuation(lines([[row]]), url)).toThrow(`${SOURCE_ID}: ${url} lists permit 2099-00000101 before its header`);
    expect(() => parseValuation(lines([[...VALUATION_HEADER, row.slice(0, -1)]]), url)).toThrow(
      `${SOURCE_ID}: ${url} row 2099-00000101 does not end in fees, square footage and value`,
    );
    const noStatus = VALUATION_HEADER[1].filter(([, text]) => text !== 'Status');
    expect(() => parseValuation(lines([[noStatus, row]]), url)).toThrow(`${SOURCE_ID}: the report header has no "Status" column`);
  });

  it('keeps each permit first Permit Issued event, with wrapped comments, and no staff user', () => {
    const events = parseEvents(lines(FIXTURE.eventReport.pages), JANUARY.event as string);
    expect(Object.fromEntries(events)).toEqual({
      '2099-00000101': { issuedOn: '2099-01-05', comments: 'TENANT IMPROVEMENT FOR A NEW SAMPLE CAFE' },
      '2099-00000102': { issuedOn: '2099-01-12', comments: 'NEW CANOPY' },
      '2099-00000103': { issuedOn: '2099-01-20', comments: 'Re-roof' },
    });
    const reversed = [...EVENT_PAGE.slice(0, 4), EVENT_PAGE[8], EVENT_PAGE[7]];
    expect(parseEvents(lines([reversed]), 'x').get('2099-00000103')).toEqual({ issuedOn: '2099-01-20', comments: 'Re-roof' });
  });

  it('refuses an event before its header', () => {
    expect(() => parseEvents(lines([[EVENT_PAGE[4]]]), JANUARY.event as string)).toThrow(
      `${SOURCE_ID}: ${JANUARY.event} lists an event before its header`,
    );
  });
});

describe('toPermit', () => {
  it('maps a valuation row and its issue event to a permit', () => {
    const [row] = parseValuation(lines(FIXTURE.valuationReport.pages), JANUARY.valuation);
    expect(toPermit(row, { issuedOn: '2099-01-05', comments: 'TENANT IMPROVEMENT' })).toEqual({
      permit_number: '2099-00000101',
      agency_id: 'city-brooklyn-park',
      city_name: 'Brooklyn Park',
      county_fips: '27053',
      permit_type: 'BPPC-C - Building Permit w PC - Com',
      description: 'TENANT IMPROVEMENT',
      status: 'issued',
      status_raw: 'Permit Issued',
      applied_on: '2098-12-05',
      issued_on: '2099-01-05',
      address: '100 85TH AVE N # 317',
      address_norm: normalizeAddress('100 85TH AVE N # 317', 'Brooklyn Park'),
      valuation_cents: 18_000_000,
      fees_cents: 1_123_456,
      contractor_name: 'EXAMPLE BUILDERS CONSTRUCTION GROUP LLC',
      contractor_name_norm: normalizeName('EXAMPLE BUILDERS CONSTRUCTION GROUP LLC'),
    });
  });

  it('maps statuses and leaves out what the reports do not give', () => {
    const [, complete, owner] = parseValuation(lines(FIXTURE.valuationReport.pages), JANUARY.valuation);
    expect(toPermit(complete, undefined)).toMatchObject({ status: 'finaled', issued_on: null, description: null });
    expect(toPermit({ ...owner, status: 'Permit Void' }, undefined)).toMatchObject({ status: 'other', status_raw: 'Permit Void' });
    expect(toPermit({ ...owner, status: '', issuedTo: ' ', street: 'TEST RD N' }, undefined)).toMatchObject({
      status: 'other',
      status_raw: null,
      contractor_name: null,
      contractor_name_norm: null,
      address: 'TEST RD N',
      address_norm: null,
    });
    expect(toPermit({ ...owner, street: '' }, undefined)).toMatchObject({ address: null, address_norm: null });
    expect(toPermit(owner, undefined)).toMatchObject({ fees_cents: 11_218, valuation_cents: 400_000 });
  });
});

describe('readReportsPage and readMonth', () => {
  it('reads the month list from the page and a month from its two PDFs', async () => {
    const site = fakeSite(FIXTURE.reportsPage.html, standardFiles());
    expect(await readReportsPage(site.fetch)).toEqual([JANUARY, FEBRUARY]);
    const rows = await readMonth(site.fetch, JANUARY);
    expect(rows.map((row) => [row.permit_number, row.issued_on, row.description])).toEqual([
      ['2099-00000101', '2099-01-05', 'TENANT IMPROVEMENT FOR A NEW SAMPLE CAFE'],
      ['2099-00000102', '2099-01-12', 'NEW CANOPY'],
      ['2099-00000103', '2099-01-20', 'Re-roof'],
      ['2099-00000104', null, null],
    ]);
    expect(site.urls).toEqual([REPORTS_PAGE, JANUARY.valuation, JANUARY.event]);
  });

  it('reads a month with no event report from the valuation report alone', async () => {
    const site = fakeSite('', { [MARCH_VALUATION]: manyPermits(1) });
    const rows = await readMonth(site.fetch, { month: '2099-03', valuation: MARCH_VALUATION, event: null });
    expect(rows).toHaveLength(1);
    expect(site.urls).toEqual([MARCH_VALUATION]);
  });

  it('fails clearly on an HTTP error or a page with no content', async () => {
    const down = fakeSite('', {}, { [REPORTS_PAGE]: 503 });
    await expect(readReportsPage(down.fetch)).rejects.toThrow(`${SOURCE_ID}: ${REPORTS_PAGE} answered HTTP 503`);
    for (const body of ['[]', '[{}]']) {
      const empty: SourceFetch = async () => new Response(body);
      await expect(readReportsPage(empty)).rejects.toThrow(`${SOURCE_ID}: ${REPORTS_PAGE} returned no page content`);
    }
    const gone = fakeSite('', {}, { [JANUARY.valuation]: 404 });
    await expect(readMonth(gone.fetch, JANUARY)).rejects.toThrow(`${SOURCE_ID}: ${JANUARY.valuation} answered HTTP 404`);
  });
});

describe('brooklynParkPermits', () => {
  it('runs daily', () => {
    expect(brooklynParkPermits).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('loads every month with contacts and people, then reads only months it has not loaded', async () => {
    const db = createTestDb();
    const site = fakeSite(FIXTURE.reportsPage.html, standardFiles());
    const first = await brooklynParkPermits.run(context(db, site.fetch, NOW));
    expect(first).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2099-01', '2099-02'] }), rowsChanged: 4 });
    expect(site.urls).toHaveLength(5);
    const permits = await db.prepare('SELECT source_record_id, status, issued_on, changed_at FROM permits ORDER BY source_record_id').all();
    expect(permits.results).toEqual([
      { source_record_id: '2099-00000101', status: 'issued', issued_on: '2099-01-05', changed_at: NOW },
      { source_record_id: '2099-00000102', status: 'finaled', issued_on: '2099-01-12', changed_at: NOW },
      { source_record_id: '2099-00000103', status: 'issued', issued_on: '2099-01-20', changed_at: NOW },
      { source_record_id: '2099-00000104', status: 'issued', issued_on: null, changed_at: NOW },
    ]);
    const contacts = await db.prepare("SELECT role_raw, name FROM permit_contacts WHERE role = 'applicant' ORDER BY name").all();
    expect(contacts.results.map((row) => `${row.role_raw}: ${row.name}`)).toEqual([
      'Issued To: DOE, JANE',
      'Issued To: EXAMPLE BUILDERS CONSTRUCTION GROUP LLC',
      'Issued To: SAMPLE CONTRACTING LLC',
      'Issued To: TEST ROOFING INC',
    ]);
    const people = await db.prepare("SELECT name, entity_kind FROM people_index WHERE role = 'permit_applicant' ORDER BY name").all();
    expect(people.results).toEqual([
      { name: 'DOE, JANE', entity_kind: 'unknown' },
      { name: 'EXAMPLE BUILDERS CONSTRUCTION GROUP LLC', entity_kind: 'business' },
      { name: 'SAMPLE CONTRACTING LLC', entity_kind: 'business' },
      { name: 'TEST ROOFING INC', entity_kind: 'business' },
    ]);

    const march = `<a href="${MARCH_VALUATION}">March 2099</a>${FIXTURE.reportsPage.html}`;
    const later = fakeSite(march, { [MARCH_VALUATION]: manyPermits(1) });
    const second = await brooklynParkPermits.run(context(db, later.fetch, LATER, { firstLoad: false, cursor: first.cursor }));
    expect(second).toEqual({ done: true, cursor: first.cursor, rowsChanged: 1 });
    expect(later.urls).toEqual([REPORTS_PAGE, MARCH_VALUATION]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 5 });

    const marchEvent = `${UPLOADS}/2099/04/March-2099-PermitEventReport.pdf`;
    const issued: [number, string][] = [
      [31, '3/2/2099'],
      [102.2, 'Many'],
      [245.9, '2099-00001000'],
      [329.6, '1 MANY ST N'],
      [467.9, 'esuite'],
      [548.1, 'New sign'],
    ];
    const withEvent = fakeSite(`<a href="${marchEvent}">March 2099</a>${march}`, {
      [MARCH_VALUATION]: manyPermits(1),
      [marchEvent]: [[...EVENT_PAGE.slice(0, 4), issued]],
    });
    const third = await brooklynParkPermits.run(context(db, withEvent.fetch, LATER, { firstLoad: false, cursor: second.cursor }));
    expect(third).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2099-01', '2099-02', '2099-03'] }), rowsChanged: 1 });
    expect(await db.prepare("SELECT issued_on, description FROM permits WHERE source_record_id = '2099-00001000'").first()).toEqual({
      issued_on: '2099-03-02',
      description: 'New sign',
    });
  });

  it('replaces a permit contact when a reread report changes it', async () => {
    const db = createTestDb();
    const files = { [MARCH_VALUATION]: manyPermits(1) };
    const html = `<a href="${MARCH_VALUATION}">March 2099</a>`;
    await brooklynParkPermits.run(context(db, fakeSite(html, files).fetch, NOW));
    const renamed = { [MARCH_VALUATION]: manyPermits(1, 'RENAMED BUILDERS LLC') };
    const result = await brooklynParkPermits.run(context(db, fakeSite(html, renamed).fetch, LATER, { firstLoad: false }));
    expect(result.rowsChanged).toBe(1);
    expect((await db.prepare('SELECT name FROM permit_contacts').all()).results).toEqual([{ name: 'RENAMED BUILDERS LLC' }]);
    expect((await db.prepare('SELECT name FROM people_index').all()).results).toEqual([{ name: 'RENAMED BUILDERS LLC' }]);
  });

  it('stores a permit with no usable Issued To without a contact or people_index row', async () => {
    const db = createTestDb();
    const html = `<a href="${MARCH_VALUATION}">March 2099</a>`;
    const site = fakeSite(html, { [MARCH_VALUATION]: manyPermits(1, '---') });
    expect((await brooklynParkPermits.run(context(db, site.fetch, NOW))).rowsChanged).toBe(1);
    expect(await db.prepare('SELECT contractor_name, contractor_name_norm FROM permits').first()).toEqual({
      contractor_name: '---',
      contractor_name_norm: null,
    });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permit_contacts').first()).toEqual({ n: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM people_index').first()).toEqual({ n: 0 });
  });

  it('pauses before the page, between months and inside a month, and resumes', async () => {
    const db = createTestDb();
    const none = fakeSite(FIXTURE.reportsPage.html, standardFiles());
    const waiting = await brooklynParkPermits.run(
      context(db, none.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 } }),
    );
    expect(waiting).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 0 });
    expect(none.urls).toHaveLength(0);

    const site = fakeSite(FIXTURE.reportsPage.html, standardFiles());
    const oneMonth = await brooklynParkPermits.run(
      context(db, site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }),
    );
    expect(oneMonth).toEqual({ done: false, cursor: JSON.stringify({ loaded: ['2099-01'] }), rowsChanged: 4 });

    const html = `<a href="${MARCH_VALUATION}">March 2099</a>`;
    const big = fakeSite(html, { [MARCH_VALUATION]: manyPermits(160) });
    const partial = await brooklynParkPermits.run(
      context(db, big.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }),
    );
    expect(partial).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 150 });
    const resumed = await brooklynParkPermits.run(context(db, big.fetch, LATER, { firstLoad: false, cursor: partial.cursor }));
    expect(resumed).toEqual({ done: true, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 10 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM permits WHERE address LIKE '% MANY ST N'").first()).toEqual({ n: 160 });
  });
});
