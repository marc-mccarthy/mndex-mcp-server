import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import {
  listLinks,
  moorheadPermits,
  NEWS_LIST,
  newHomesLink,
  parseReport,
  type ReportRow,
  readPost,
  readPosts,
  SOURCE_ID,
  toPermit,
} from '../src/ingest/moorhead-permits.js';
import { readPdfText, textLines } from '../src/ingest/pdf.js';
import { type Skips, tooManySkipped } from '../src/ingest/skips.js';
import type { IngestContext } from '../src/ingest/source.js';
import { createTestDb } from './d1.js';
import { type ReportPage, reportPdf } from './pdf-file.js';

const FIXTURE: {
  newsList: { posts: string[] };
  post: { url: string; links: { href: string; text: string }[] };
  newHomes: { sections: Record<string, string[][]> };
} = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'moorhead-permits.json'), 'utf8'));
const NOW = '2099-02-03T15:00:00Z';
const LATER = '2099-03-03T15:00:00Z';
const BASE = 'https://www.moorheadmn.gov';
const [JANUARY_POST, OLDER_POST] = FIXTURE.newsList.posts.map((path) => `${BASE}${path}`);
const FEBRUARY_POST = `${BASE}/news/posts/february-2099-building-housing-update/`;
const PAGE_2 = `${NEWS_LIST}?page=2`;
const [BPV_PDF, JANUARY_PDF] = FIXTURE.post.links.map((link) => link.href);
const FEBRUARY_PDF = 'https://media-001-us.cdn.govstack.com/moorheadmn-003-us/media/aaaa0004/february-new-homes-2099.pdf';
// Cell starts as the October 2026 report draws them; the headings are centered over their columns.
const XS = [50.5, 62.6, 105.1, 150.6, 299.5, 414.7, 476.4, 708.7];
const HEADER: [number, string][][] = [
  [[109.3, 'PERMIT ']],
  [
    [66.6, 'DATE'],
    [198.5, 'CONTRACTOR'],
    [328.8, 'ADDRESS'],
    [403.4, 'PARCEL NUMBER'],
    [546.3, 'LEGAL DESCRIPTION'],
    [692.5, 'VALUATION'],
  ],
  [[106.9, 'NUMBER']],
];
const MEMO: [number, string][][] = [[[355.8, 'MEMORANDUM']], [[358.8, 'February 2, 2099']], [[38, 'RE: New Home Construction']]];

function line(row: string[]): [number, string][] {
  return row.flatMap((value, n): [number, string][] => (value === '' ? [] : [[XS[n], value]]));
}

function sections(rows: Record<string, string[][]>): [number, string][][] {
  return Object.entries(rows).flatMap(([name, list]) => [[[38, `${name}:`]] as [number, string][], ...list.map(line)]);
}

// The real reports have a line holding one space after a section's rows.
function report(rows: Record<string, string[][]> = FIXTURE.newHomes.sections): ReportPage[] {
  return [[...MEMO, ...HEADER, ...sections(rows), [[476.5, ' ']]]];
}

async function lines(pages: ReportPage[]) {
  return textLines(await readPdfText(await reportPdf(pages)));
}

function row(fields: Partial<ReportRow>): ReportRow {
  return {
    section: 'DUPLEX',
    date: '01/02/99',
    permit: 'PB99-0100',
    contractor: '',
    address: '',
    parcel: '58.900.0100',
    legal: '',
    valuation: '$1.00',
    ...fields,
  };
}

function postHtml(links: { href: string; text: string }[]): string {
  return links.map((link) => `<p><a href="${link.href}" title="x">${link.text}</a></p>`).join('\n');
}

describe('listLinks and newHomesLink', () => {
  it('lists update posts newest first and the other list pages, skipping other posts', () => {
    const html = `<a href="/news/building-and-housing/?page=1">1</a><a href="/news/building-and-housing/?page=2">2</a>
      ${FIXTURE.newsList.posts.map((post) => `<a href="${post}">x</a><a href="${post}">again</a>`).join('')}
      <a href="/news/posts/city-partners-with-a-bank/">Bank</a><a href="/news/city-news/">News</a>`;
    expect(listLinks(html)).toEqual({ posts: [JANUARY_POST, OLDER_POST], pages: [PAGE_2] });
  });

  it('finds the New Homes report among a post links, or none', () => {
    expect(newHomesLink(postHtml(FIXTURE.post.links), JANUARY_POST)).toBe(JANUARY_PDF);
    expect(newHomesLink('<a href="/media/x/new.pdf"><span>2099 New Homes</span> Report</a>', JANUARY_POST)).toBe(`${BASE}/media/x/new.pdf`);
    expect(newHomesLink(postHtml(FIXTURE.post.links.slice(0, 1)), JANUARY_POST)).toBeNull();
  });

  it('refuses a post with two New Homes reports', () => {
    const twice = postHtml([FIXTURE.post.links[1], { href: FEBRUARY_PDF, text: 'New Homes Report' }]);
    expect(() => newHomesLink(twice, JANUARY_POST)).toThrow(`${SOURCE_ID}: ${JANUARY_POST} links 2 New Homes reports`);
  });
});

describe('parseReport', () => {
  it('reads every section row across pages, with the memo date as of', async () => {
    const pages = report();
    pages.push([...HEADER, [[38, 'DUPLEX:']], line(['1', '01/30/99', 'PB99-0010', '', '1 DUPLEX RD', '58.903.0010', '', '$2.00'])]);
    const parsed = parseReport(await lines(pages), JANUARY_PDF);
    expect(parsed.asOf).toBe('2099-02-02');
    expect(parsed.rows.map((r) => [r.section, r.permit, r.contractor, r.address, r.parcel, r.legal, r.valuation])).toEqual([
      [
        'SINGLE FAMILY DETACHED',
        'PB99-0001',
        'EXAMPLE CUSTOM HOMES',
        '100 1 AVE S',
        '58.900.0010',
        'EXAMPLE ADDITION, BLOCK 1, LOT 1',
        '$300,000.00',
      ],
      [
        'SINGLE FAMILY DETACHED',
        'PB99-0004',
        'SAMPLE HOMES, LLC',
        '102 1 AVE S',
        '58.900.0020',
        'EXAMPLE ADDITION, BLOCK 1, LOT 2',
        '$250,000.00',
      ],
      [
        'SINGLE FAMILY DETACHED',
        'PB99-0007',
        'SELF (DOE JOHN & JANE)',
        '9 TEST ST NW',
        '58.901.0050',
        'TEST ADDITION, BLOCK 2, LOT 5',
        '$500,000.00',
      ],
      ['SINGLE FAMILY ATTACHED', 'PB99-0009', 'FAKE PROPERTIES LLC', '200 SAMPLE LN', '58.902.0010', 'SAMPLE ADDITION', '$1,000,000.00'],
      ['DUPLEX', 'PB99-0010', '', '1 DUPLEX RD', '58.903.0010', '', '$2.00'],
    ]);
  });

  it('reads a starred row and leaves out the star note under the table', async () => {
    // The December 2025 report's updated permit and its note, which failed the live run as "outside every permit row".
    const starred = line([
      '*82',
      '09/03/25',
      'PB25-0647',
      'BROOKSTONE COMPANIES',
      '3632 33 ST S',
      '58.810.0390',
      'VILLAGE GREEN 7TH ADDITION, BLOCK 2, LOT 17',
      '$220,000.00',
    ]);
    const parsed = parseReport(
      await lines([[...MEMO, ...HEADER, [[38, 'SINGLE FAMILY DETACHED:']], starred, [[38, '*Updated']]]]),
      JANUARY_PDF,
    );
    expect(parsed.rows).toEqual([
      {
        section: 'SINGLE FAMILY DETACHED',
        date: '09/03/25',
        permit: 'PB25-0647',
        contractor: 'BROOKSTONE COMPANIES',
        address: '3632 33 ST S',
        parcel: '58.810.0390',
        legal: 'VILLAGE GREEN 7TH ADDITION, BLOCK 2, LOT 17',
        valuation: '$220,000.00',
      },
    ]);
  });

  it('has no as-of date when the memo gives none', async () => {
    expect(parseReport(await lines([[...HEADER, [[38, 'DUPLEX:']]]]), JANUARY_PDF)).toEqual({ asOf: null, rows: [] });
  });

  it('fails clearly on a report it cannot read', async () => {
    const fail = (pages: ReportPage[]) => lines(pages).then((read) => parseReport(read, JANUARY_PDF));
    await expect(fail([MEMO])).rejects.toThrow(`${SOURCE_ID}: ${JANUARY_PDF} has no table header`);
    await expect(fail([[[[198.5, 'CONTRACTOR']]]])).rejects.toThrow(`${SOURCE_ID}: ${JANUARY_PDF} has no "ADDRESS" column`);
    const permit = line(FIXTURE.newHomes.sections['SINGLE FAMILY DETACHED'][0]);
    await expect(fail([[...HEADER, permit]])).rejects.toThrow(`${SOURCE_ID}: ${JANUARY_PDF} has a permit row before the table header`);
    await expect(fail([[[[38, 'DUPLEX:']], permit]])).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY_PDF} has a permit row before the table header`,
    );
    await expect(fail([[...HEADER, [[38, 'DUPLEX:']], [[38, 'Total: 4']]]])).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY_PDF} has a line "Total: 4" outside every permit row`,
    );
    const noParcel = line(['1', '01/05/99', 'PB99-0001', 'A HOMES', '1 A ST', '', '', '$1.00']);
    await expect(fail([[...HEADER, [[38, 'DUPLEX:']], noParcel]])).rejects.toThrow(
      `${SOURCE_ID}: ${JANUARY_PDF} row "1 01/05/99 PB99-0001 A HOMES 1 A ST $1.00" has no parcel number or valuation`,
    );
    const noValuation = line(['1', '01/05/99', 'PB99-0001', 'A HOMES', '1 A ST', '58.900.0010', 'LOT 1', '']);
    await expect(fail([[...HEADER, [[38, 'DUPLEX:']], noValuation]])).rejects.toThrow('has no parcel number or valuation');
  });
});

describe('toPermit', () => {
  it('maps a builder row to a permit with the Clay County parcel', () => {
    const permit = toPermit(
      row({
        section: 'SINGLE FAMILY DETACHED',
        contractor: 'SAMPLE HOMES, LLC',
        address: '102 1 AVE S',
        legal: 'LOT 2',
        valuation: '$250,000.50',
      }),
    );
    expect(permit).toEqual({
      row: {
        permit_number: 'PB99-0100',
        agency_id: 'city-moorhead',
        city_name: 'Moorhead',
        county_fips: '27027',
        permit_type: 'New Residential Building',
        sub_type: 'SINGLE FAMILY DETACHED',
        description: 'LOT 2',
        status: 'issued',
        issued_on: '2099-01-02',
        address: '102 1 AVE S',
        address_norm: '102 1 AVE S|MOORHEAD',
        county_pin: '58-900-0100',
        state_pin: '27027-58-900-0100',
        valuation_cents: 25_000_050,
        contractor_name: 'SAMPLE HOMES, LLC',
        contractor_name_norm: 'SAMPLE HOMES',
      },
      contact: { role: 'contractor', name: 'SAMPLE HOMES, LLC', norm: 'SAMPLE HOMES' },
    });
  });

  it('takes an owner-builder as the owner, and leaves out what is blank', () => {
    expect(toPermit(row({ contractor: 'SELF (DOE JOHN & JANE)' }))).toMatchObject({
      row: { contractor_name: null, contractor_name_norm: null, address: null, address_norm: null, description: null },
      contact: { role: 'owner', name: 'DOE JOHN & JANE', norm: 'DOE JOHN AND JANE' },
    });
    expect(toPermit(row({ contractor: 'SELF ()', address: 'PRAIRIE LN' }))).toMatchObject({
      row: { address: 'PRAIRIE LN', address_norm: null },
      contact: null,
    });
  });

  it('refuses a date it cannot read', () => {
    expect(() => toPermit(row({ date: '1/2/2099' }))).toThrow(`${SOURCE_ID}: permit PB99-0100 has DATE "1/2/2099", not a date`);
  });
});

interface Site {
  fetch: SourceFetch;
  urls: string[];
}

function fakeSite(pages: Record<string, string>, pdfs: Record<string, ReportPage[]>, status: Record<string, number> = {}): Site {
  const urls: string[] = [];
  const fetch: SourceFetch = async (url) => {
    urls.push(url);
    if (status[url] !== undefined) return new Response('down', { status: status[url] });
    if (pages[url] !== undefined) return new Response(pages[url], { headers: { 'Content-Type': 'text/html' } });
    if (pdfs[url] === undefined) throw new Error(`unexpected fetch ${url}`);
    return new Response(await reportPdf(pdfs[url]), { headers: { 'Content-Type': 'application/pdf' } });
  };
  return { fetch, urls };
}

const listHtml = (posts: string[], more = '') => `${posts.map((post) => `<a href="${new URL(post).pathname}">x</a>`).join('')}${more}`;

function standardSite(): Site {
  return fakeSite(
    {
      [NEWS_LIST]: listHtml([JANUARY_POST], '<a href="/news/building-and-housing/?page=2">2</a>'),
      [PAGE_2]: listHtml([OLDER_POST]),
      [JANUARY_POST]: postHtml(FIXTURE.post.links),
      // The oldest post has only its valuation report.
      [OLDER_POST]: postHtml(FIXTURE.post.links.slice(0, 1)),
    },
    { [JANUARY_PDF]: report() },
  );
}

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

const ingest = moorheadPermits.run;

describe('readPosts and readPost', () => {
  it('reads every list page, oldest post first, and a post report', async () => {
    const site = standardSite();
    expect(await readPosts(site.fetch)).toEqual([OLDER_POST, JANUARY_POST]);
    expect(await readPost(site.fetch, OLDER_POST)).toBeNull();
    const read = await readPost(site.fetch, JANUARY_POST);
    expect(read?.asOf).toBe('2099-02-02');
    expect(read?.permits.map((permit) => permit.row.permit_number)).toEqual(['PB99-0001', 'PB99-0004', 'PB99-0007', 'PB99-0009']);
    expect(site.urls).not.toContain(BPV_PDF);
  });

  it('fails clearly on an HTTP error', async () => {
    const down = fakeSite({}, {}, { [NEWS_LIST]: 503 });
    await expect(readPosts(down.fetch)).rejects.toThrow(`${SOURCE_ID}: ${NEWS_LIST} answered HTTP 503`);
  });
});

describe('moorheadPermits', () => {
  it('runs daily', () => {
    expect(moorheadPermits).toMatchObject({ id: SOURCE_ID, intervalHours: 24 });
  });

  it('loads every post with builder and owner contacts and people, then only new posts', async () => {
    const db = createTestDb();
    const first = await ingest(context(db, standardSite().fetch, NOW));
    expect(first).toEqual({ done: true, cursor: JSON.stringify({ loaded: [OLDER_POST, JANUARY_POST] }), rowsChanged: 4 });
    const rows = await db
      .prepare('SELECT source_record_id, sub_type, state_pin, valuation_cents, contractor_name, source_as_of FROM permits ORDER BY 1')
      .all();
    expect(rows.results).toEqual([
      {
        source_record_id: 'PB99-0001',
        sub_type: 'SINGLE FAMILY DETACHED',
        state_pin: '27027-58-900-0010',
        valuation_cents: 30_000_000,
        contractor_name: 'EXAMPLE CUSTOM HOMES',
        source_as_of: '2099-02-02',
      },
      {
        source_record_id: 'PB99-0004',
        sub_type: 'SINGLE FAMILY DETACHED',
        state_pin: '27027-58-900-0020',
        valuation_cents: 25_000_000,
        contractor_name: 'SAMPLE HOMES, LLC',
        source_as_of: '2099-02-02',
      },
      {
        source_record_id: 'PB99-0007',
        sub_type: 'SINGLE FAMILY DETACHED',
        state_pin: '27027-58-901-0050',
        valuation_cents: 50_000_000,
        contractor_name: null,
        source_as_of: '2099-02-02',
      },
      {
        source_record_id: 'PB99-0009',
        sub_type: 'SINGLE FAMILY ATTACHED',
        state_pin: '27027-58-902-0010',
        valuation_cents: 100_000_000,
        contractor_name: 'FAKE PROPERTIES LLC',
        source_as_of: '2099-02-02',
      },
    ]);
    const contacts = await db.prepare('SELECT role, role_raw, name FROM permit_contacts ORDER BY name').all();
    expect(contacts.results).toEqual([
      { role: 'owner', role_raw: 'Contractor', name: 'DOE JOHN & JANE' },
      { role: 'contractor', role_raw: 'Contractor', name: 'EXAMPLE CUSTOM HOMES' },
      { role: 'contractor', role_raw: 'Contractor', name: 'FAKE PROPERTIES LLC' },
      { role: 'contractor', role_raw: 'Contractor', name: 'SAMPLE HOMES, LLC' },
    ]);
    const people = await db.prepare('SELECT name, entity_kind, role, shared_key FROM people_index ORDER BY name').all();
    expect(people.results).toEqual([
      { name: 'DOE JOHN & JANE', entity_kind: 'person', role: 'permit_owner', shared_key: null },
      { name: 'EXAMPLE CUSTOM HOMES', entity_kind: 'unknown', role: 'permit_contractor', shared_key: null },
      { name: 'FAKE PROPERTIES LLC', entity_kind: 'business', role: 'permit_contractor', shared_key: null },
      { name: 'SAMPLE HOMES, LLC', entity_kind: 'business', role: 'permit_contractor', shared_key: null },
    ]);

    // February's report repeats January's permits, renames one builder and adds one permit.
    const sectionsNow = structuredClone(FIXTURE.newHomes.sections);
    sectionsNow['SINGLE FAMILY DETACHED'][0][3] = 'RENAMED HOMES';
    sectionsNow.DUPLEX = [['1', '02/10/99', 'PB99-0020', 'SELF (ROE RICHARD)', '5 TEST ST', '58.903.0050', 'LOT 5', '$400,000.00']];
    const later = fakeSite(
      {
        [NEWS_LIST]: listHtml([FEBRUARY_POST, JANUARY_POST]),
        [FEBRUARY_POST]: postHtml([{ href: FEBRUARY_PDF, text: '2099 year-to-date New Homes Report' }]),
      },
      { [FEBRUARY_PDF]: report(sectionsNow) },
    );
    const second = await ingest(context(db, later.fetch, LATER, { firstLoad: false, cursor: first.cursor }));
    expect(second).toEqual({
      done: true,
      cursor: JSON.stringify({ loaded: [OLDER_POST, JANUARY_POST, FEBRUARY_POST] }),
      rowsChanged: 2,
    });
    expect(later.urls).toEqual([NEWS_LIST, FEBRUARY_POST, FEBRUARY_PDF]);
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 5 });
    expect((await db.prepare("SELECT name FROM permit_contacts WHERE role = 'contractor' ORDER BY name").all()).results).toEqual([
      { name: 'FAKE PROPERTIES LLC' },
      { name: 'RENAMED HOMES' },
      { name: 'SAMPLE HOMES, LLC' },
    ]);
    expect(await db.prepare("SELECT COUNT(*) AS n FROM people_index WHERE name = 'EXAMPLE CUSTOM HOMES'").first()).toEqual({ n: 0 });
    expect(await db.prepare("SELECT role FROM people_index WHERE name = 'ROE RICHARD'").first()).toEqual({ role: 'permit_owner' });
  });

  it('skips and counts a report it cannot read, keeps loading, and tries that post again on the next pass', async () => {
    const pages = {
      [NEWS_LIST]: listHtml([FEBRUARY_POST, JANUARY_POST]),
      [JANUARY_POST]: postHtml(FIXTURE.post.links),
      [FEBRUARY_POST]: postHtml([{ href: FEBRUARY_PDF, text: 'New Homes Report' }]),
    };
    const site = fakeSite(pages, { [JANUARY_PDF]: report(), [FEBRUARY_PDF]: [[...HEADER, [[38, 'DUPLEX:']], [[38, 'Total: 4']]]] });
    const ctx = context(createTestDb(), site.fetch, NOW);
    const result = await ingest(ctx);
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ loaded: [JANUARY_POST], skipped: [FEBRUARY_POST] }), rowsChanged: 4 });
    expect(ctx.skips).toMatchObject({ skipped: 1, first: `${SOURCE_ID}: ${FEBRUARY_PDF} has a line "Total: 4" outside every permit row` });
    const next = context(createTestDb(), site.fetch, NOW, { cursor: result.cursor });
    expect(await ingest(next)).toEqual({ done: true, cursor: result.cursor, rowsChanged: 0 });
    expect(next.skips).toMatchObject({ checked: 2, skipped: 1 });
  });

  it('counts a newly unreadable report in full, however many posts loaded before, so a changed layout fails the run', async () => {
    const pages = {
      [NEWS_LIST]: listHtml([FEBRUARY_POST, JANUARY_POST]),
      [FEBRUARY_POST]: postHtml([{ href: FEBRUARY_PDF, text: 'New Homes Report' }]),
    };
    const site = fakeSite(pages, { [FEBRUARY_PDF]: [[...HEADER, [[38, 'DUPLEX:']], [[38, 'Total: 4']]]] });
    const ctx = context(createTestDb(), site.fetch, LATER, {
      firstLoad: false,
      cursor: JSON.stringify({ loaded: [OLDER_POST, JANUARY_POST] }),
    });
    const result = await ingest(ctx);
    expect(ctx.skips).toMatchObject({ checked: 1, skipped: 1 });
    expect(tooManySkipped(ctx.skips as Skips)).toBe(true);
    expect(result.cursor).toBe(JSON.stringify({ loaded: [OLDER_POST, JANUARY_POST], skipped: [FEBRUARY_POST] }));
  });

  it('never lets a report read late overwrite a newer report, its contacts or its people', async () => {
    const db = createTestDb();
    const marchPost = `${BASE}/news/posts/march-2099-building-housing-update/`;
    const marchPdf = 'https://media-001-us.cdn.govstack.com/moorheadmn-003-us/media/aaaa0005/march-new-homes-2099.pdf';
    const dated = (date: string, rows: Record<string, string[][]>): ReportPage[] => [
      [[[355.8, 'MEMORANDUM']], [[358.8, date]], ...HEADER, ...sections(rows), [[476.5, ' ']]],
    ];
    const pages = {
      [NEWS_LIST]: listHtml([marchPost, FEBRUARY_POST]),
      [FEBRUARY_POST]: postHtml([{ href: FEBRUARY_PDF, text: 'New Homes Report' }]),
      [marchPost]: postHtml([{ href: marchPdf, text: 'New Homes Report' }]),
    };
    const pdfs: Record<string, ReportPage[]> = {
      [FEBRUARY_PDF]: [[...HEADER, [[38, 'DUPLEX:']], [[38, 'Total: 4']]]],
      [marchPdf]: dated('April 2, 2099', {
        DUPLEX: [
          ['1', '02/10/99', 'PB99-0001', 'MARCH HOMES', '1 A ST', '58.903.0010', 'LOT 1', '$300.00'],
          ['2', '02/11/99', 'PB99-0002', '', '2 A ST', '58.903.0020', 'LOT 2', '$200.00'],
        ],
      }),
    };
    const first = await ingest(context(db, fakeSite(pages, pdfs).fetch, NOW));
    expect(first.rowsChanged).toBe(2);

    pdfs[FEBRUARY_PDF] = dated('March 2, 2099', {
      DUPLEX: [
        ['1', '02/10/99', 'PB99-0001', 'FEBRUARY HOMES', '1 A ST', '58.903.0010', 'LOT 1', '$100.00'],
        ['2', '02/11/99', 'PB99-0002', 'SELF (ROE RICHARD)', '2 A ST', '58.903.0020', 'LOT 2', '$200.00'],
        ['3', '02/12/99', 'PB99-0003', 'ONLY FEBRUARY LLC', '3 A ST', '58.903.0030', 'LOT 3', '$50.00'],
      ],
    });
    const late = await ingest(context(db, fakeSite(pages, pdfs).fetch, LATER, { firstLoad: false, cursor: first.cursor }));
    expect(late).toEqual({ done: true, cursor: JSON.stringify({ loaded: [marchPost, FEBRUARY_POST] }), rowsChanged: 1 });
    const permits = await db
      .prepare('SELECT source_record_id, contractor_name, valuation_cents, source_as_of, changed_at FROM permits ORDER BY 1')
      .all();
    expect(permits.results).toEqual([
      {
        source_record_id: 'PB99-0001',
        contractor_name: 'MARCH HOMES',
        valuation_cents: 30_000,
        source_as_of: '2099-04-02',
        changed_at: NOW,
      },
      { source_record_id: 'PB99-0002', contractor_name: null, valuation_cents: 20_000, source_as_of: '2099-04-02', changed_at: NOW },
      {
        source_record_id: 'PB99-0003',
        contractor_name: 'ONLY FEBRUARY LLC',
        valuation_cents: 5_000,
        source_as_of: '2099-03-02',
        changed_at: LATER,
      },
    ]);
    const contacts = await db
      .prepare('SELECT p.source_record_id, c.name FROM permit_contacts c JOIN permits p ON p.id = c.permit_id ORDER BY 1')
      .all();
    expect(contacts.results).toEqual([
      { source_record_id: 'PB99-0001', name: 'MARCH HOMES' },
      { source_record_id: 'PB99-0003', name: 'ONLY FEBRUARY LLC' },
    ]);
    const people = await db.prepare('SELECT name, source_as_of FROM people_index ORDER BY name').all();
    expect(people.results).toEqual([
      { name: 'MARCH HOMES', source_as_of: '2099-04-02' },
      { name: 'ONLY FEBRUARY LLC', source_as_of: '2099-03-02' },
    ]);
  });

  it('stores no as of when the memo has no date', async () => {
    const db = createTestDb();
    const pdf: ReportPage[] = [
      [...HEADER, ...sections({ DUPLEX: [['1', '01/30/99', 'PB99-0010', '', '1 A ST', '58.903.0010', '', '$2.00']] })],
    ];
    const site = fakeSite({ [NEWS_LIST]: listHtml([JANUARY_POST]), [JANUARY_POST]: postHtml(FIXTURE.post.links) }, { [JANUARY_PDF]: pdf });
    expect((await ingest(context(db, site.fetch, NOW))).rowsChanged).toBe(1);
    expect(await db.prepare('SELECT source_as_of, contractor_name FROM permits').first()).toEqual({
      source_as_of: null,
      contractor_name: null,
    });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permit_contacts').first()).toEqual({ n: 0 });
  });

  it("counts a resumed report's unreadable rows only on its first read", async () => {
    const db = createTestDb();
    const rows = Array.from({ length: 130 }, (_, n) => [
      `${n + 1}`,
      n === 0 ? '1/2/2099' : '01/05/99',
      `PB99-${1000 + n}`,
      'MANY HOMES LLC',
      `${n + 1} MANY ST`,
      '58.900.0010',
      'LOT',
      '$1.00',
    ]);
    const site = fakeSite(
      { [NEWS_LIST]: listHtml([JANUARY_POST]), [JANUARY_POST]: postHtml(FIXTURE.post.links) },
      { [JANUARY_PDF]: report({ DUPLEX: rows }) },
    );
    const firstRun = context(db, site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } });
    const first = await ingest(firstRun);
    expect(first).toMatchObject({ done: false });
    expect(firstRun.skips).toMatchObject({ skipped: 1 });
    const secondRun = context(db, site.fetch, LATER, { cursor: first.cursor });
    expect(await ingest(secondRun)).toMatchObject({ done: true, cursor: JSON.stringify({ loaded: [JANUARY_POST] }) });
    expect(secondRun.skips?.skipped ?? 0).toBe(0);
  });

  it('pauses before the list, between posts and inside a report, and resumes', async () => {
    const db = createTestDb();
    const none = standardSite();
    const waiting = await ingest(context(db, none.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 } }));
    expect(waiting).toEqual({ done: false, cursor: JSON.stringify({ loaded: [] }), rowsChanged: 0 });
    expect(none.urls).toHaveLength(0);

    const many = Array.from({ length: 130 }, (_, n) => [
      `${n + 1}`,
      '01/05/99',
      `PB99-${1000 + n}`,
      'MANY HOMES LLC',
      `${n + 1} MANY ST`,
      '58.900.0010',
      'LOT',
      '$1.00',
    ]);
    const big = fakeSite(
      {
        [NEWS_LIST]: listHtml([FEBRUARY_POST, JANUARY_POST]),
        [JANUARY_POST]: postHtml(FIXTURE.post.links),
        [FEBRUARY_POST]: postHtml([{ href: FEBRUARY_PDF, text: 'New Homes Report' }]),
      },
      { [JANUARY_PDF]: report({ DUPLEX: many }), [FEBRUARY_PDF]: report() },
    );
    const partial = await ingest(context(db, big.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(partial).toEqual({ done: false, cursor: JSON.stringify({ loaded: [], partial: JANUARY_POST }), rowsChanged: 100 });
    // The first 100 rows are unchanged, so only the last 30 count.
    const oneMore = await ingest(
      context(db, big.fetch, LATER, { cursor: partial.cursor, budget: { deadline: Date.now() + 60_000, queriesLeft: 2 } }),
    );
    expect(oneMore).toEqual({ done: false, cursor: JSON.stringify({ loaded: [JANUARY_POST] }), rowsChanged: 30 });
    const resumed = await ingest(context(db, big.fetch, '2099-04-03T15:00:00Z', { firstLoad: false, cursor: oneMore.cursor }));
    expect(resumed).toEqual({ done: true, cursor: JSON.stringify({ loaded: [JANUARY_POST, FEBRUARY_POST] }), rowsChanged: 4 });
    expect(await db.prepare('SELECT COUNT(*) AS n FROM permits').first()).toEqual({ n: 134 });
  });
});
