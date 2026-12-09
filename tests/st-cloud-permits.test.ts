import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { normalizeName } from '../src/ingest/normalize.js';
import type { TextItem } from '../src/ingest/pdf.js';
import type { IngestContext } from '../src/ingest/source.js';
import {
  CRAWL_DELAY_MS,
  FIRST_MONTH,
  type MonthReport,
  parseReport,
  REPORTS_PAGE,
  type ReportRow,
  readMonth,
  readReportsPage,
  reportLinks,
  SOURCE_ID,
  stCloudPermits,
  stCloudPermitsSource,
  toPermit,
} from '../src/ingest/st-cloud-permits.js';
import { createTestDb } from './d1.js';
import { GLYPH_WIDTH, type PlacedText, placedPdf } from './pdf-file.js';

interface Table {
  title: string;
  columns: string[];
  rows: string[][];
}

interface Report {
  summary: { grandTotal: { qty: number } };
  stamp: string;
  tables: Table[];
}

const FIXTURE: { reportsPage: { links: { href: string; text: string }[] }; report: Report } = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', 'fixtures', 'st-cloud-permits.json'), 'utf8'),
);
const NOW = '2099-03-03T15:00:00Z';
const LATER = '2099-03-04T15:00:00Z';
const VIEW = 'https://www.ci.stcloud.mn.us/DocumentCenter/View';
const JANUARY: MonthReport = { month: '2099-01', url: `${VIEW}/90001/January-2099` };
const SEPTEMBER: MonthReport = { month: '2099-09', url: `${VIEW}/90002/Sept-2099` };
const OCTOBER: MonthReport = { month: '2099-10', url: `${VIEW}/90004/October-2099` };
const PAGE_HTML = FIXTURE.reportsPage.links.map((link) => `<li><a href="${link.href}">${link.text}</a></li>`).join('\n');
const LINE = 9.2;
const HEADER_Y = 525;

function centered(x: number, y: number, text: string): PlacedText {
  return [x - (text.length * GLYPH_WIDTH) / 2, y, text];
}

// A cell's printed lines, centered on its column and on the row's line, as the reports draw them.
function cell(x: number, y: number, value: string): PlacedText[] {
  const lines = value === '' ? [] : value.split('\n');
  return lines.map((line, k) => centered(x, y + ((lines.length - 1) / 2 - k) * LINE, line));
}

// The report as pages of placed text: a summary page, then each table from a new page with its title and header,
// running on to header-less pages after `rowsPerPage` rows; every page gets the print stamp and page number.
function layout(report: Report, options: { rowsPerPage?: number; step?: number } = {}): PlacedText[][] {
  const { rowsPerPage = 30, step = 75 } = options;
  const pages: PlacedText[][] = [
    [
      [293.3, 491.2, 'Building Permits - Summary'],
      [24.6, 232.7, 'GRAND TOTAL'],
      [416.9, 232.7, String(report.summary.grandTotal.qty)],
      [500.6, 232.7, '$1,250,000.00'],
    ],
  ];
  for (const table of report.tables) {
    const xs = table.columns.map((_, n) => 50 + n * step);
    let page: PlacedText[] = [];
    let top = 0;
    table.rows.forEach((row, n) => {
      if (n % rowsPerPage === 0) {
        page = n === 0 ? [[20.5, 547.1, table.title], ...table.columns.flatMap((name, c) => cell(xs[c], HEADER_Y, name))] : [];
        top = n === 0 ? HEADER_Y - 14 : 540;
        pages.push(page);
      }
      const height = Math.max(...row.map((value) => value.split('\n').length)) * LINE + 6;
      page.push(...row.flatMap((value, c) => cell(xs[c], top - height / 2, value)));
      top -= height;
    });
  }
  return pages.map((page, n) => [...page, [55.1, 26.8, ` ${report.stamp} `], [731.8, 26.8, String(n + 1)]]);
}

// What the PDF reader returns for placed text, without drawing a PDF.
function textItems(pages: PlacedText[][]): TextItem[] {
  return pages.flatMap((page, n) => page.map(([x, y, text]) => ({ page: n + 1, x, y, text, size: 8, width: text.length * GLYPH_WIDTH })));
}

function report(tables: Table[], qty = 99): Report {
  return { summary: { grandTotal: { qty } }, stamp: '2/1/2099 12:51:03 PM', tables };
}

const TRADE_COLUMNS = [
  'Permit\nNumber',
  'Site Address',
  'Permit Type',
  'Project Type',
  'Description',
  'Contractor Name',
  'Applied Date',
  'Issued Date',
];

// `count` one-line electrical permits, numbered from ELEC99-1000.
function manyPermits(count: number, contractor = 'MANY ELECTRIC LLC'): Report {
  const rows = Array.from({ length: count }, (_, n) => [
    `ELEC99-${1000 + n}`,
    `${n + 1} MANY ST N`,
    'Residential Electrical Permit',
    'Remodel',
    'Wiring',
    contractor,
    '9/1/2099',
    '9/2/2099',
  ]);
  return report([{ title: 'Residential Electrical Permits', columns: TRADE_COLUMNS, rows }], count);
}

function row(fields: Partial<ReportRow>): ReportRow {
  return {
    number: 'ELEC99-0001',
    address: '',
    permitType: '',
    projectType: '',
    scope: '',
    description: '',
    contractor: '',
    applied: '',
    issued: '1/2/2099',
    valuation: '',
    origin: '',
    contractorLabel: 'Contractor Name',
    ...fields,
  };
}

const FIXTURE_ROWS: ReportRow[] = [
  {
    number: 'CBLD99-0001',
    address: '100 EXAMPLE AVE S, ST CLOUD, MN 56301',
    permitType: 'Commercial Building Permit',
    projectType: 'Commercial/Industrial',
    scope: 'Alteration/Tenant Finish',
    description: 'Tenant finish for a sample office with new walls and doors',
    contractor: 'EXAMPLE BUILDERS INC',
    applied: '12/15/2098',
    issued: '1/5/2099',
    valuation: '$1,200,000.00',
    origin: '',
    contractorLabel: 'BUSINESS NAME',
  },
  {
    number: 'RBLD99-0001',
    address: '200 SAMPLE ST N, #4, ST CLOUD, MN 56303',
    permitType: 'Residential Building Permit',
    projectType: 'Single Family',
    scope: 'Alteration',
    description: 'Finish basement',
    contractor: '',
    applied: '1/8/2099',
    issued: '1/9/2099',
    valuation: '$ 50,000.00',
    origin: '',
    contractorLabel: 'BUSINESS NAME',
  },
  row({
    number: 'ELEC99-0001',
    address: '300 TEST RD, ST CLOUD, MN 56304',
    permitType: 'Residential Electrical Permit',
    projectType: 'Residential Dwelling Remodel',
    description: 'Replace panel',
    contractor: 'SAMPLE ELECTRIC LLC',
    applied: '1/12/2099',
    issued: '1/12/2099',
  }),
  row({
    number: 'ELEC99-0002',
    address: '400 FAKE LN',
    permitType: 'Residential Electrical Permit',
    projectType: 'Residential Dwelling Remodel',
    description: 'Add circuits',
    contractor: 'Pat Example',
    applied: '1/20/2099',
    issued: '1/21/2099',
  }),
];

describe('reportLinks', () => {
  it('lists each month report from 2026 on, oldest first, at its www address', () => {
    const html = `${PAGE_HTML}<a href="/DocumentCenter/View/90001/January-2099"></a><a href="/DocumentCenter/View/23/DocumentCenter/View/90009/May-2099">May</a>`;
    expect(reportLinks(html)).toEqual([JANUARY, SEPTEMBER]);
    expect(FIRST_MONTH).toBe('2026-01');
  });

  it('refuses two reports for one month and a link that names no month', () => {
    expect(() => reportLinks(`${PAGE_HTML}<a href="/DocumentCenter/View/90005/Jan-2099">x</a>`)).toThrow(
      `${SOURCE_ID}: the reports page has two reports for 2099-01`,
    );
    for (const slug of ['Summary-2099', 'Ja-2099']) {
      expect(() => reportLinks(`<a href="/DocumentCenter/View/90006/${slug}">x</a>`)).toThrow(
        `${SOURCE_ID}: the report link ${VIEW}/90006/${slug} does not name a month`,
      );
    }
  });
});

describe('parseReport', () => {
  it('reads every detail table row, joining wrapped cells and stacked headings', () => {
    expect(parseReport(textItems(layout(FIXTURE.report)), 'jan.pdf')).toEqual(FIXTURE_ROWS);
  });

  it('gives each row the lines that balance on its line when two rows nearly touch', () => {
    const [summary] = layout(FIXTURE.report);
    const xs = TRADE_COLUMNS.map((_, c) => 50 + c * 75);
    const permit = (y: number, number: string) =>
      [number, '1 A ST', 'Permit', 'New', 'Wiring', 'KUEPERS\nCONSTRUCTION,\nINC.', '1/1/2099', '1/2/2099'].flatMap((value, c) =>
        cell(xs[c], y, value),
      );
    // The second row's top line sits 1.1 points below the first row's bottom line; November 2026 has 0.8.
    const page = [
      ...TRADE_COLUMNS.flatMap((name, c) => cell(xs[c], HEADER_Y, name)),
      ...permit(480, 'ELEC99-0001'),
      ...permit(460.5, 'ELEC99-0002'),
    ];
    expect(parseReport(textItems([summary, page]), 'x.pdf').map((parsed) => parsed.contractor)).toEqual([
      'KUEPERS CONSTRUCTION, INC.',
      'KUEPERS CONSTRUCTION, INC.',
    ]);
  });

  it('follows a table onto pages with no header and skips pages with nothing below the header', () => {
    const pages = layout(FIXTURE.report, { rowsPerPage: 1 });
    pages.push([[20, 547, 'Sign Permits'], ...TRADE_COLUMNS.flatMap((name, c) => cell(50 + c * 75, HEADER_Y, name))]);
    const rows = parseReport(textItems(pages), 'jan.pdf');
    expect(rows.map((parsed) => parsed.number)).toEqual(['CBLD99-0001', 'RBLD99-0001', 'ELEC99-0001', 'ELEC99-0002']);
    expect(rows[3]).toEqual(FIXTURE_ROWS[3]);
  });

  it('reads export-style headings, pool and moving tables, and spreadsheet "#" and "$ -" cells', () => {
    const pool: Table = {
      title: 'Residential Pool/Spa',
      columns: [
        'RECORD ID',
        'ADDR FULL LINE#',
        'RECORD TYPE',
        'Pool Type',
        'Project Types',
        'BUSINESS NAME',
        'DATE\nOPENED',
        'DATE\nSTATUS',
        'Project\nValuation',
      ],
      rows: [
        [
          'RBLD99-0081',
          '919 TEST DR, ST\nCLOUD, MN 56303',
          'Residential Pool/Spa\nPermit',
          'In Ground',
          'Pool',
          'Example Pools',
          '2/17/2099',
          '2/23/2099',
          '$ -',
        ],
      ],
    };
    const moving: Table = {
      title: 'Moving Permits',
      columns: [
        'Permit Number',
        'From-Present Location\nof Building',
        'To-Proposed Location\nof Building',
        'Permit Type',
        'Classification\nof building',
        'Contractor Name',
        'Applied Date',
        'Issued Date',
      ],
      rows: [
        [
          'MOVE99-0001',
          '4200 Example St. (Old\nSchool)',
          '315 19 1/2 Ave N',
          'Moving Permit',
          'Dwelling unit',
          'EXAMPLE\nBUILDING MOVERS',
          '2/27/2099',
          '3/5/2099',
        ],
      ],
    };
    const [summary, poolPage] = layout(report([pool]));
    const [, movingPage] = layout(report([moving]), { step: 100 });
    const rows = parseReport(textItems([summary, poolPage, movingPage]), 'feb.pdf');
    expect(rows).toEqual([
      {
        number: 'RBLD99-0081',
        address: '919 TEST DR, ST CLOUD, MN 56303',
        permitType: 'Residential Pool/Spa Permit',
        projectType: 'Pool',
        scope: 'In Ground',
        description: '',
        contractor: 'Example Pools',
        applied: '2/17/2099',
        issued: '2/23/2099',
        valuation: '$ -',
        origin: '',
        contractorLabel: 'BUSINESS NAME',
      },
      row({
        number: 'MOVE99-0001',
        address: '315 19 1/2 Ave N',
        permitType: 'Moving Permit',
        projectType: 'Dwelling unit',
        contractor: 'EXAMPLE BUILDING MOVERS',
        applied: '2/27/2099',
        issued: '3/5/2099',
        origin: '4200 Example St. (Old School)',
      }),
    ]);
    expect(toPermit(rows[0])).toMatchObject({ valuation_cents: 0, work_type: 'In Ground', sub_type: 'Pool' });
    expect(toPermit(rows[1])).toMatchObject({
      description: 'Moved from 4200 Example St. (Old School)',
      address_norm: '315 19 1/2 AVE N|SAINT CLOUD',
    });
  });

  it('splits two headings drawn as one string and a date drawn with "#" cells', () => {
    const [summary, page] = layout(report([FIXTURE.report.tables[0]]));
    const merged = page.filter(([, , text]) => text !== 'Project Type' && text !== 'Project Scope');
    merged.push([251, HEADER_Y, 'Project Type Project Scope']);
    const rowY = merged.find(([, , text]) => text === 'CBLD99-0001')?.[1] as number;
    const overflow = merged.filter(([, , text]) => !['12/15/2098', '1/5/2099', '$1,200,000.00'].includes(text));
    overflow.push([559, rowY, `6/8/2099${' '.repeat(11)}#######${' '.repeat(11)}##########`]);
    const [parsed] = parseReport(textItems([summary, overflow]), 'jul.pdf');
    expect(parsed).toMatchObject({
      projectType: 'Commercial/Industrial',
      scope: 'Alteration/Tenant Finish',
      applied: '6/8/2099',
      issued: '#######',
      valuation: '##########',
    });
    expect(toPermit(parsed)).toMatchObject({ applied_on: '2099-06-08', issued_on: null, valuation_cents: null });
  });

  it('fails clearly on a report it cannot read', () => {
    const good = layout(FIXTURE.report);
    const [summary, firstTable] = good;
    const at = (page: PlacedText[], drop: string[], add: PlacedText[] = []): PlacedText[][] => [
      summary,
      [...page.filter(([, , text]) => !drop.includes(text)), ...add],
    ];
    const rowY = firstTable.find(([, , text]) => text === 'CBLD99-0001')?.[1] as number;
    const cases: [TextItem[], string][] = [
      [textItems(good).filter((item) => item.text !== 'GRAND TOTAL'), 'x.pdf has no GRAND TOTAL line'],
      [textItems(good).filter((item) => item.text !== '5'), 'x.pdf has no permit count on its GRAND TOTAL line'],
      [textItems([summary, firstTable.filter(([, y]) => y < 500)]), 'x.pdf page 2 lists permits before a table header'],
      [textItems(at(firstTable, ['Issued Date'], [centered(650, HEADER_Y, 'Fee Paid')])), 'x.pdf has an unknown column "Fee Paid"'],
      [textItems(at(firstTable, ['Issued Date'])), 'x.pdf has a table header with no issued column'],
      [textItems(at(firstTable, [], [centered(50, 300, 'TOTAL')])), 'x.pdf page 2: "TOTAL" is not a permit number'],
      [
        textItems(at(firstTable, ['1/5/2099'], [centered(650, rowY + 5, '1/5/2099')])),
        'x.pdf page 2: "1/5/2099" is not centered on a permit row',
      ],
      [textItems(at(firstTable, [], [centered(650, 100, '1/6/2099')])), 'x.pdf page 2: "1/6/2099" is outside every permit row'],
      [textItems(at(firstTable, [], [centered(425, rowY, 'CBLD99-0009')])), 'x.pdf prints 2 permit numbers but 1 rows were read'],
      [textItems(layout(report(FIXTURE.report.tables, 3))), 'x.pdf lists 4 permits, its GRAND TOTAL says 3'],
    ];
    for (const [items, message] of cases) expect(() => parseReport(items, 'x.pdf')).toThrow(`${SOURCE_ID}: ${message}`);
    const noWidth = textItems(good).map((item) => (item.text === 'CBLD99-0001' ? { ...item, width: undefined } : item));
    expect(() => parseReport(noWidth, 'x.pdf')).toThrow(`${SOURCE_ID}: x.pdf page 2 draws "CBLD99-0001" in a font with no glyph widths`);
  });
});

describe('toPermit', () => {
  it('maps a report row to a permit', () => {
    expect(toPermit(FIXTURE_ROWS[0])).toEqual({
      permit_number: 'CBLD99-0001',
      agency_id: 'city-st-cloud',
      city_name: 'St. Cloud',
      permit_type: 'Commercial Building Permit',
      sub_type: 'Commercial/Industrial',
      work_type: 'Alteration/Tenant Finish',
      description: 'Tenant finish for a sample office with new walls and doors',
      status: 'issued',
      applied_on: '2098-12-15',
      issued_on: '2099-01-05',
      address: '100 EXAMPLE AVE S, ST CLOUD, MN 56301',
      address_norm: '100 EXAMPLE AVE S|SAINT CLOUD',
      valuation_cents: 120_000_000,
      contractor_name: 'EXAMPLE BUILDERS INC',
      contractor_name_norm: normalizeName('EXAMPLE BUILDERS INC'),
    });
  });

  it('leaves out what a row does not give and normalizes each address form', () => {
    expect(toPermit(FIXTURE_ROWS[1])).toMatchObject({
      contractor_name: null,
      contractor_name_norm: null,
      valuation_cents: 5_000_000,
      address_norm: '200 SAMPLE ST N|SAINT CLOUD',
    });
    expect(toPermit(FIXTURE_ROWS[3])).toMatchObject({ address_norm: '400 FAKE LN|SAINT CLOUD', work_type: null, valuation_cents: null });
    expect(toPermit(row({ address: 'PARK ST, ST CLOUD, MN 56301' }))).toMatchObject({ address_norm: null });
    expect(toPermit(row({}))).toMatchObject({ address: null, address_norm: null, applied_on: null, description: null, permit_type: null });
  });

  it('refuses a row with no issue date or with a date or amount it cannot read', () => {
    expect(() => toPermit(row({ issued: '' }))).toThrow(`${SOURCE_ID}: permit ELEC99-0001 has no Issued Date`);
    expect(() => toPermit(row({ applied: 'soon' }))).toThrow(`${SOURCE_ID}: permit ELEC99-0001 has Applied Date "soon", not a date`);
    expect(() => toPermit(row({ valuation: 'about $5' }))).toThrow(
      `${SOURCE_ID}: permit ELEC99-0001 has valuation "about $5", not an amount`,
    );
  });
});

interface Site {
  fetch: SourceFetch;
  urls: string[];
}

function fakeSite(html: string, files: Record<string, Report>, status: Record<string, number> = {}): Site {
  const urls: string[] = [];
  const fetch: SourceFetch = async (url) => {
    urls.push(url);
    if (status[url] !== undefined) return new Response('down', { status: status[url] });
    if (url === REPORTS_PAGE) return new Response(html, { headers: { 'Content-Type': 'text/html' } });
    const file = files[url];
    if (file === undefined) throw new Error(`unexpected fetch ${url}`);
    return new Response(await placedPdf(layout(file)), { headers: { 'Content-Type': 'application/pdf' } });
  };
  return { fetch, urls };
}

function standardFiles(): Record<string, Report> {
  return { [JANUARY.url]: FIXTURE.report, [SEPTEMBER.url]: manyPermits(1) };
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

const ingest = stCloudPermitsSource(0).run;
const OCTOBER_LINK = '<a href="/DocumentCenter/View/90004/October-2099">October (PDF)</a>';

describe('readReportsPage and readMonth', () => {
  it('reads the month list from the page and a month from its PDF, with each contractor heading', async () => {
    const site = fakeSite(PAGE_HTML, standardFiles());
    expect(await readReportsPage(site.fetch)).toEqual([JANUARY, SEPTEMBER]);
    const permits = await readMonth(site.fetch, JANUARY);
    expect(permits.map(({ row: permit, label }) => [permit.permit_number, permit.issued_on, label])).toEqual([
      ['CBLD99-0001', '2099-01-05', 'BUSINESS NAME'],
      ['RBLD99-0001', '2099-01-09', 'BUSINESS NAME'],
      ['ELEC99-0001', '2099-01-12', 'Contractor Name'],
      ['ELEC99-0002', '2099-01-21', 'Contractor Name'],
    ]);
    expect(site.urls).toEqual([REPORTS_PAGE, JANUARY.url]);
  });

  it('fails clearly on an HTTP error', async () => {
    const down = fakeSite('', {}, { [REPORTS_PAGE]: 503 });
    await expect(readReportsPage(down.fetch)).rejects.toThrow(`${SOURCE_ID}: ${REPORTS_PAGE} answered HTTP 503`);
    const gone = fakeSite('', {}, { [JANUARY.url]: 404 });
    await expect(readMonth(gone.fetch, JANUARY)).rejects.toThrow(`${SOURCE_ID}: ${JANUARY.url} answered HTTP 404`);
  });
});

describe('stCloudPermits', () => {
  it('runs daily at the site crawl delay', () => {
    expect(stCloudPermits).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
    expect(CRAWL_DELAY_MS).toBe(10_000);
  });

  it('waits the crawl delay before each report', async () => {
    const site = fakeSite(PAGE_HTML, standardFiles());
    const started = Date.now();
    await stCloudPermitsSource(25).run(context(createTestDb(), site.fetch, NOW));
    // Two 25 ms waits; timers may fire a millisecond early.
    expect(Date.now() - started).toBeGreaterThanOrEqual(45);
  });

  it('loads every month with contractor contacts and people, then reads only months it has not loaded', async () => {
    const db = createTestDb();
    const site = fakeSite(PAGE_HTML, standardFiles());
    const first = await ingest(context(db, site.fetch, NOW));
    expect(first).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2099-01', '2099-09'] }), rowsChanged: 5 });
    expect(site.urls).toEqual([REPORTS_PAGE, JANUARY.url, SEPTEMBER.url]);
    const permits = await db
      .prepare('SELECT source_record_id, issued_on, contractor_name, changed_at FROM permits ORDER BY source_record_id')
      .all();
    expect(permits.results).toEqual([
      { source_record_id: 'CBLD99-0001', issued_on: '2099-01-05', contractor_name: 'EXAMPLE BUILDERS INC', changed_at: NOW },
      { source_record_id: 'ELEC99-0001', issued_on: '2099-01-12', contractor_name: 'SAMPLE ELECTRIC LLC', changed_at: NOW },
      { source_record_id: 'ELEC99-0002', issued_on: '2099-01-21', contractor_name: 'Pat Example', changed_at: NOW },
      { source_record_id: 'ELEC99-1000', issued_on: '2099-09-02', contractor_name: 'MANY ELECTRIC LLC', changed_at: NOW },
      { source_record_id: 'RBLD99-0001', issued_on: '2099-01-09', contractor_name: null, changed_at: NOW },
    ]);
    const contacts = await db.prepare("SELECT role_raw, name FROM permit_contacts WHERE role = 'contractor' ORDER BY name").all();
    expect(contacts.results.map((contact) => `${contact.role_raw}: ${contact.name}`)).toEqual([
      'BUSINESS NAME: EXAMPLE BUILDERS INC',
      'Contractor Name: MANY ELECTRIC LLC',
      'Contractor Name: Pat Example',
      'Contractor Name: SAMPLE ELECTRIC LLC',
    ]);
    const people = await db.prepare("SELECT name, entity_kind FROM people_index WHERE role = 'permit_contractor' ORDER BY name").all();
    expect(people.results).toEqual([
      { name: 'EXAMPLE BUILDERS INC', entity_kind: 'business' },
      { name: 'MANY ELECTRIC LLC', entity_kind: 'business' },
      { name: 'Pat Example', entity_kind: 'unknown' },
      { name: 'SAMPLE ELECTRIC LLC', entity_kind: 'business' },
    ]);

    const later = fakeSite(`${OCTOBER_LINK}${PAGE_HTML}`, { [OCTOBER.url]: manyPermits(2) });
    const second = await ingest(context(db, later.fetch, LATER, { firstLoad: false, cursor: first.cursor }));
    expect(second).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2099-01', '2099-09', '2099-10'] }), rowsChanged: 1 });
    expect(later.urls).toEqual([REPORTS_PAGE, OCTOBER.url]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 6 });
  });

  it('replaces a permit contact when a reread report changes it', async () => {
    const db = createTestDb();
    await ingest(context(db, fakeSite(OCTOBER_LINK, { [OCTOBER.url]: manyPermits(1) }).fetch, NOW));
    const renamed = fakeSite(OCTOBER_LINK, { [OCTOBER.url]: manyPermits(1, 'RENAMED ELECTRIC LLC') });
    const result = await ingest(context(db, renamed.fetch, LATER, { firstLoad: false }));
    expect(result.rowsChanged).toBe(1);
    expect((await db.prepare('SELECT name FROM permit_contacts').all()).results).toEqual([{ name: 'RENAMED ELECTRIC LLC' }]);
    expect((await db.prepare('SELECT name FROM people_index').all()).results).toEqual([{ name: 'RENAMED ELECTRIC LLC' }]);
  });

  it('pauses before the page, between months and inside a month, and resumes', async () => {
    const db = createTestDb();
    const none = fakeSite(PAGE_HTML, standardFiles());
    const waiting = await ingest(context(db, none.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 } }));
    expect(waiting).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 0 });
    expect(none.urls).toHaveLength(0);

    const site = fakeSite(PAGE_HTML, standardFiles());
    const oneMonth = await ingest(context(db, site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(oneMonth).toEqual({ done: false, cursor: JSON.stringify({ loaded: ['2099-01'] }), rowsChanged: 4 });

    const big = fakeSite(OCTOBER_LINK, { [OCTOBER.url]: manyPermits(160) });
    const partial = await ingest(context(db, big.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(partial).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 150 });
    const resumed = await ingest(context(db, big.fetch, LATER, { firstLoad: false, cursor: partial.cursor }));
    expect(resumed).toEqual({ done: true, cursor: JSON.stringify({ loaded: ['2099-10'] }), rowsChanged: 10 });
    expect(await db.prepare("SELECT COUNT(*) AS n FROM permits WHERE address LIKE '% MANY ST N'").first()).toEqual({ n: 160 });
  });
});
