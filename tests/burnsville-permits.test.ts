import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  burnsvillePermits,
  burnsvillePermitsSource,
  CRAWL_DELAY_MS,
  type MonthReport,
  parseReport,
  REPORTS_PAGE,
  type ReportRow,
  readMonth,
  readReportsPage,
  reportLinks,
  SOURCE_ID,
  toPermit,
} from '../src/ingest/burnsville-permits.js';
import { withCookieJar } from '../src/ingest/cookie-jar.js';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { readPdfText, textLines } from '../src/ingest/pdf.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';
import { type ReportPage, reportPdf } from './pdf-file.js';

const FIXTURE: {
  reportsPage: { links: { href: string; text: string }[] };
  report: { title: string; month: string; columns: string[]; rows: string[][] };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'burnsville-permits.json'), 'utf8'));
const NOW = '2099-02-03T15:00:00Z';
const LATER = '2099-02-04T15:00:00Z';
const JANUARY: MonthReport = {
  month: '2099-01',
  url: 'https://www.burnsvillemn.gov/DocumentCenter/View/90001/January-2099-Commercial-Building-Report',
};
const DECEMBER: MonthReport = { month: '2098-12', url: 'https://burnsvillemn.gov/DocumentCenter/View/90002' };
const FEBRUARY: MonthReport = {
  month: '2099-02',
  url: 'https://www.burnsvillemn.gov/DocumentCenter/View/90003/February-2099-Commercial-Building-Report',
};
const PAGE_HTML = FIXTURE.reportsPage.links.map((link) => `<li><a href="${link.href}" target="_blank">${link.text}</a></li>`).join('\n');
const FEBRUARY_LINK = '<a href="/DocumentCenter/View/90003/February-2099-Commercial-Building-Report">February 2099</a>';
// Column starts as the November 2026 report draws them; dates and amounts are right-aligned past their headings.
const XS = [20, 66, 105, 218, 283, 550, 717];

// A permit line as the reports draw it: the valuation as "$", padding and the amount, each its own string.
function line(row: string[]): [number, string][] {
  const cells = row.slice(0, 6).map((value, n): [number, string] => [n === 1 ? XS[n] + 6 : XS[n], value]);
  const amount = row[6].replace(/^\$\s*/, '');
  return [...cells, [717, '$        '], [733, ' '], [733, amount]];
}

function page(rows: string[][], header = true): [number, string][][] {
  const top: [number, string][][] = header
    ? [[[356, FIXTURE.report.title]], [[373, FIXTURE.report.month]], FIXTURE.report.columns.map((name, n) => [XS[n], name])]
    : [];
  return [...top, ...rows.map(line)];
}

function permits(count: number, contractor = 'Many Builders LLC'): string[][] {
  return Array.from({ length: count }, (_, n) => [
    `BCOM-99-${1000 + n}`,
    '2/2/2099',
    `${n + 1} MANY ST`,
    'Roof',
    'Re-roof',
    contractor,
    '$ 1,000.00',
  ]);
}

async function lines(pages: ReportPage[]) {
  return textLines(await readPdfText(await reportPdf(pages)));
}

function row(fields: Partial<ReportRow>): ReportRow {
  return {
    record: 'BCOM-99-9',
    issued: '1/2/2099',
    location: '',
    type: '',
    description: '',
    contractor: '',
    valuation: '',
    ...fields,
  };
}

describe('reportLinks', () => {
  it('lists each month report oldest first, from the link text, skipping other links', () => {
    const html = `${PAGE_HTML}<a href="/DocumentCenter/View/1/Fee-Schedule">Fee Schedule</a>
      <a href="/DocumentCenter/View/90003"><span>February&nbsp;2099</span></a><a href="/1549/Permit-Reports">March 2099</a>`;
    expect(reportLinks(html)).toEqual([
      DECEMBER,
      JANUARY,
      { month: '2099-02', url: 'https://www.burnsvillemn.gov/DocumentCenter/View/90003' },
    ]);
    expect(reportLinks('<a href="/DocumentCenter/View/5">Smarch 2099</a>')).toEqual([]);
  });

  it('refuses two reports for one month', () => {
    expect(() => reportLinks(`${PAGE_HTML}<a href="/DocumentCenter/View/90009">January 2099</a>`)).toThrow(
      `${SOURCE_ID}: the reports page has two reports for 2099-01`,
    );
  });
});

describe('parseReport', () => {
  it('reads every row below the header, joining a wrapped cell and following a table onto the next page', async () => {
    const wrapped: [number, string][] = [
      [283, 'with a mezzanine'],
      [550, 'Inc'],
    ];
    const pages = [[...page(FIXTURE.report.rows), wrapped], page(permits(1), false)];
    const rows = parseReport(await lines(pages), JANUARY.url);
    expect(rows.map((parsed) => [parsed.record, parsed.issued, parsed.description, parsed.contractor, parsed.valuation])).toEqual([
      ['BCOM-99-1', '1/4/2099', 'Sample Cafe buildout', 'Example Builders LLC', '$ 120,000.00'],
      ['BCOM-98-250', '1/12/2099', 'Sample Plaza re-roof', 'Test Roofing Inc', '$ 64,500.50'],
      ['BCOM-99-3', '1/28/2099', 'Example warehouse with a mezzanine', 'Example Builders LLC Inc', '$ 2,400,000.00'],
      ['BCOM-99-1000', '2/2/2099', 'Re-roof', 'Many Builders LLC', '$ 1,000.00'],
    ]);
    expect(rows[0]).toMatchObject({ location: '100 EXAMPLE AVE S, Unit 101', type: 'Tenant Improvement' });
  });

  it('reads a report with a header and no permits', async () => {
    expect(parseReport(await lines([page([])]), JANUARY.url)).toEqual([]);
  });

  it('fails clearly on a report it cannot read', async () => {
    await expect(lines([[[[20, 'Nothing here']]]]).then((read) => parseReport(read, JANUARY.url))).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY.url} has no table header`,
    );
    const noValuation = [FIXTURE.report.columns.slice(0, 6).map((name, n): [number, string] => [XS[n], name])];
    await expect(lines([noValuation]).then((read) => parseReport(read, JANUARY.url))).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY.url} has no "Valuation" column`,
    );
    const stray = [
      ...page([]),
      [
        [20, 'Total'],
        [717, '$ 9.00'],
      ] as [number, string][],
    ];
    await expect(lines([stray]).then((read) => parseReport(read, JANUARY.url))).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY.url} has a line "Total $ 9.00" outside every permit row`,
    );
    const orphan = [...page([]), [[283, 'wrapped text']] as [number, string][]];
    await expect(lines([orphan]).then((read) => parseReport(read, JANUARY.url))).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY.url} has a line "wrapped text" outside every permit row`,
    );
  });
});

describe('toPermit', () => {
  it('maps a report row to a permit', async () => {
    const [first] = parseReport(await lines([page(FIXTURE.report.rows)]), JANUARY.url);
    expect(toPermit(first)).toEqual({
      permit_number: 'BCOM-99-1',
      agency_id: 'city-burnsville',
      city_name: 'Burnsville',
      county_fips: '27037',
      permit_type: 'Commercial Building',
      sub_type: 'Tenant Improvement',
      description: 'Sample Cafe buildout',
      status: 'issued',
      issued_on: '2099-01-04',
      address: '100 EXAMPLE AVE S, Unit 101',
      address_norm: '100 EXAMPLE AVE S|BURNSVILLE',
      valuation_cents: 12_000_000,
      contractor_name: 'Example Builders LLC',
      contractor_name_norm: 'EXAMPLE BUILDERS',
    });
  });

  it('leaves out a valuation of "-", an owner or "N/A" contractor and the parcel key of an address with no number', () => {
    expect(toPermit(row({ valuation: '$ -', contractor: 'Owner' }))).toMatchObject({
      valuation_cents: null,
      contractor_name: null,
      contractor_name_norm: null,
      address: null,
      address_norm: null,
      sub_type: null,
      description: null,
    });
    expect(toPermit(row({ valuation: '$', contractor: 'N/A, no new construction taking place' }))).toMatchObject({
      valuation_cents: null,
      contractor_name: null,
    });
    expect(toPermit(row({ location: 'CLIFF RD E' }))).toMatchObject({ address: 'CLIFF RD E', address_norm: null });
    expect(toPermit(row({ contractor: 'Owner Builders LLC' }))).toMatchObject({ contractor_name: 'Owner Builders LLC' });
  });

  it('refuses a date or amount it cannot read', () => {
    expect(() => toPermit(row({ issued: '' }))).toThrow(`${SOURCE_ID}: permit BCOM-99-9 has Date Issued "", not a date`);
    expect(() => toPermit(row({ valuation: '$ about 5' }))).toThrow(
      `${SOURCE_ID}: permit BCOM-99-9 has valuation "$ about 5", not an amount`,
    );
  });
});

interface Site {
  fetch: SourceFetch;
  urls: string[];
}

// The Document Center answers a request with no session cookie with the cookie and a redirect to the same URL.
function fakeSite(html: string, files: Record<string, string[][]>, status: Record<string, number> = {}): Site {
  const urls: string[] = [];
  const fetch: SourceFetch = async (url, init) => {
    urls.push(url);
    if (status[url] !== undefined) return new Response('down', { status: status[url] });
    if (url === REPORTS_PAGE) return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    const file = files[url];
    if (file === undefined) throw new Error(`unexpected fetch ${url}`);
    if (new Headers(init?.headers).get('Cookie') !== 'session=1')
      return new Response(null, { status: 302, headers: { Location: url, 'Set-Cookie': 'session=1; path=/' } });
    return new Response(await reportPdf([page(file)]), { headers: { 'Content-Type': 'application/pdf' } });
  };
  return { fetch, urls };
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

const ingest = burnsvillePermitsSource(0).run;

function standardFiles(): Record<string, string[][]> {
  return { [DECEMBER.url]: permits(1), [JANUARY.url]: FIXTURE.report.rows };
}

describe('readReportsPage and readMonth', () => {
  it('reads the month list from the page and a month from its PDF', async () => {
    const site = fakeSite(PAGE_HTML, standardFiles());
    expect(await readReportsPage(site.fetch)).toEqual([DECEMBER, JANUARY]);
    const rows = await readMonth(withCookieJar(site.fetch), JANUARY);
    expect(rows.map((permit) => [permit.permit_number, permit.issued_on])).toEqual([
      ['BCOM-99-1', '2099-01-04'],
      ['BCOM-98-250', '2099-01-12'],
      ['BCOM-99-3', '2099-01-28'],
    ]);
  });

  it('fails clearly on an HTTP error', async () => {
    const down = fakeSite('', {}, { [REPORTS_PAGE]: 503 });
    await expect(readReportsPage(down.fetch)).rejects.toThrow(`${SOURCE_ID}: ${REPORTS_PAGE} answered HTTP 503`);
  });
});

describe('burnsvillePermits', () => {
  it('runs daily at the site crawl delay', () => {
    expect(burnsvillePermits).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(CRAWL_DELAY_MS).toBe(10_000);
  });

  it('waits the crawl delay before each report', async () => {
    const site = fakeSite(PAGE_HTML, standardFiles());
    const started = Date.now();
    await burnsvillePermitsSource(25).run(context(createTestDb(), site.fetch, NOW));
    // Two 25 ms waits; timers may fire a millisecond early.
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
  });

  it('loads every month through the session cookie with contractor contacts and people, then only new months', async () => {
    const db = createTestDb();
    const site = fakeSite(PAGE_HTML, standardFiles());
    const first = await ingest(context(db, site.fetch, NOW));
    expect(first).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2098-12', '2099-01'] }), rowsChanged: 4 });
    // Each host gets its own session cookie.
    expect(site.urls).toEqual([REPORTS_PAGE, DECEMBER.url, DECEMBER.url, JANUARY.url, JANUARY.url]);
    const rows = await db
      .prepare('SELECT source_record_id, issued_on, valuation_cents, contractor_name, source_as_of FROM permits ORDER BY source_record_id')
      .all();
    expect(rows.results).toEqual([
      {
        source_record_id: 'BCOM-98-250',
        issued_on: '2099-01-12',
        valuation_cents: 6_450_050,
        contractor_name: 'Test Roofing Inc',
        source_as_of: NOW,
      },
      {
        source_record_id: 'BCOM-99-1',
        issued_on: '2099-01-04',
        valuation_cents: 12_000_000,
        contractor_name: 'Example Builders LLC',
        source_as_of: NOW,
      },
      {
        source_record_id: 'BCOM-99-1000',
        issued_on: '2099-02-02',
        valuation_cents: 100_000,
        contractor_name: 'Many Builders LLC',
        source_as_of: NOW,
      },
      {
        source_record_id: 'BCOM-99-3',
        issued_on: '2099-01-28',
        valuation_cents: 240_000_000,
        contractor_name: 'Example Builders LLC',
        source_as_of: NOW,
      },
    ]);
    const contacts = await db.prepare("SELECT role_raw, name FROM permit_contacts WHERE role = 'contractor' ORDER BY name").all();
    expect(contacts.results.map((contact) => `${contact.role_raw}: ${contact.name}`)).toEqual([
      'Contractor: Example Builders LLC',
      'Contractor: Example Builders LLC',
      'Contractor: Many Builders LLC',
      'Contractor: Test Roofing Inc',
    ]);
    const people = await db
      .prepare("SELECT DISTINCT name, entity_kind FROM people_index WHERE role = 'permit_contractor' ORDER BY name")
      .all();
    expect(people.results).toEqual([
      { name: 'Example Builders LLC', entity_kind: 'business' },
      { name: 'Many Builders LLC', entity_kind: 'business' },
      { name: 'Test Roofing Inc', entity_kind: 'business' },
    ]);

    const later = fakeSite(`${FEBRUARY_LINK}${PAGE_HTML}`, { [FEBRUARY.url]: permits(2) });
    const second = await ingest(context(db, later.fetch, LATER, { firstLoad: false, cursor: first.cursor }));
    expect(second).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2098-12', '2099-01', '2099-02'] }), rowsChanged: 1 });
    expect(later.urls).toEqual([REPORTS_PAGE, FEBRUARY.url, FEBRUARY.url]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 5 });
  });

  it('replaces a permit contact when a reread report changes it, and drops it for an owner', async () => {
    const db = createTestDb();
    await ingest(context(db, fakeSite(FEBRUARY_LINK, { [FEBRUARY.url]: permits(1) }).fetch, NOW));
    const renamed = fakeSite(FEBRUARY_LINK, { [FEBRUARY.url]: permits(1, 'Renamed Roofing') });
    expect((await ingest(context(db, renamed.fetch, LATER, { firstLoad: false }))).rowsChanged).toBe(1);
    expect((await db.prepare('SELECT name FROM permit_contacts').all()).results).toEqual([{ name: 'Renamed Roofing' }]);
    expect((await db.prepare('SELECT name, entity_kind FROM people_index').all()).results).toEqual([
      { name: 'Renamed Roofing', entity_kind: 'unknown' },
    ]);
    const owner = fakeSite(FEBRUARY_LINK, { [FEBRUARY.url]: permits(1, 'Owner') });
    expect((await ingest(context(db, owner.fetch, LATER, { firstLoad: false }))).rowsChanged).toBe(1);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permit_contacts').first()).toEqual({ n: 0 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM people_index').first()).toEqual({ n: 0 });
  });

  it('pauses before the page, between months and inside a month, and resumes', async () => {
    const db = createTestDb();
    const none = fakeSite(PAGE_HTML, standardFiles());
    const waiting = await ingest(context(db, none.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 } }));
    expect(waiting).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 0 });
    expect(none.urls).toHaveLength(0);

    const site = fakeSite(PAGE_HTML, standardFiles());
    const oneMonth = await ingest(context(db, site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(oneMonth).toEqual({ done: false, cursor: JSON.stringify({ loaded: ['2098-12'] }), rowsChanged: 1 });

    const fresh = createTestDb();
    const big = fakeSite(FEBRUARY_LINK, { [FEBRUARY.url]: permits(160) });
    const partial = await ingest(context(fresh, big.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(partial).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 150 });
    const resumed = await ingest(context(fresh, big.fetch, LATER, { firstLoad: false, cursor: partial.cursor }));
    expect(resumed).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2099-02'] }), rowsChanged: 10 });
    expect(await fresh.prepare("SELECT COUNT(*) AS n FROM permits WHERE address LIKE '% MANY ST'").first()).toEqual({ n: 160 });
  });
});
