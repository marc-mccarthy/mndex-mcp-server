import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceFetch } from '../src/ingest/fetch.js';
import { readPdfText, type TextItem } from '../src/ingest/pdf.js';
import type { IngestContext } from '../src/ingest/source.js';
import {
  dueDate,
  INDEX_URL,
  type Issue,
  MEETING_SECTION,
  meetingDate,
  newestVolume,
  parseIssue,
  readIssue,
  SOURCE_ID,
  solicitationType,
  stateRegister,
  toMeeting,
  toOpportunity,
  volumeIssues,
} from '../src/ingest/state-register.js';
import { createTestDb } from './d1.js';
import { type PlacedText, placedPdf } from './pdf-file.js';

type PrintedLine = [number, string];

interface Fixture {
  volumeIndex: { volumes: string[] };
  volumePage: { rows: { href: string; number: string; date: string; pages: string }[] };
  issueRedirect: { url: string; location: string };
  issue: { volume: number; number: number; date: string; firstPage: number; pages: PrintedLine[][] };
  expected: Record<string, unknown>[];
}

const FIXTURE: Fixture = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'fixtures', 'state-register.json'), 'utf8'));
const ISSUE: Issue = {
  volume: 99,
  number: 2,
  url: FIXTURE.issueRedirect.url,
  date: FIXTURE.issue.date,
  firstPage: FIXTURE.issue.firstPage,
};
const PDF_URL = FIXTURE.issueRedirect.location;
const NOW = '2099-01-12T06:00:00Z';
const HANGAR = FIXTURE.issue.pages[2].slice(0, 8);

// Each page's lines drawn top down 14 points apart at their font size, with the Register's footer at the bottom.
function issuePdf(pages: PrintedLine[][], firstPage: number): Promise<Uint8Array<ArrayBuffer>> {
  return placedPdf(
    pages.map((lines, n) => [
      ...lines.map(([size, text], row): PlacedText => [72, 740 - row * 14, text, size]),
      [72, 47, `(Cite 99 SR ${firstPage + n})Sample State Register, Monday 11 January 2099Page${firstPage + n}`, 12],
    ]),
  );
}

const item = (page: number, y: number, text: string, size: number): TextItem => ({ page, x: 72, y, text, size });

function indexHtml(volumes: number[]): string {
  return volumes.map((volume) => `<li><a href="${INDEX_URL}${volume}/">Volume ${volume}</a></li>`).join('\n');
}

interface SiteIssue {
  number: number;
  date: string;
  firstPage: number;
  pages: PrintedLine[][];
}

function volumeHtml(volume: number, issues: SiteIssue[]): string {
  const rows = issues.map(
    (issue) => `<tr>
            <td><a href="${INDEX_URL}${volume}/${issue.number}/">${issue.number}</a></td>
            <td>${issue.date}</td>
            <td>${issue.firstPage}&nbsp;-&nbsp;${issue.firstPage + issue.pages.length - 1}</td>
        </tr>`,
  );
  return `<table>${rows.join('\n')}</table>`;
}

const pdfUrl = (volume: number, number: number) => `https://mn.gov/admin/assets/SR${volume}_${number}_tcm36-9${number}.pdf`;

function fakeSite(volumes: Record<number, SiteIssue[]>, status: Record<string, number> = {}) {
  const calls: string[] = [];
  const fetch: SourceFetch = async (url, init) => {
    calls.push(url);
    if (status[url] !== undefined) return new Response('down', { status: status[url] });
    if (url === INDEX_URL) return new Response(indexHtml(Object.keys(volumes).map(Number)));
    for (const [volume, issues] of Object.entries(volumes)) {
      if (url === `${INDEX_URL}${volume}/`) return new Response(volumeHtml(Number(volume), issues));
      for (const issue of issues) {
        if (url === `${INDEX_URL}${volume}/${issue.number}/`) {
          expect(init?.redirect).toBe('manual');
          return new Response(null, { status: 302, headers: { Location: pdfUrl(Number(volume), issue.number) } });
        }
        if (url === pdfUrl(Number(volume), issue.number)) return new Response(await issuePdf(issue.pages, issue.firstPage));
      }
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetch, calls };
}

const SECOND: SiteIssue = { number: 2, date: 'Jan&nbsp;11,&nbsp;2099', firstPage: 17, pages: FIXTURE.issue.pages };
const FIRST: SiteIssue = { number: 1, date: 'Jan&nbsp;4,&nbsp;2099', firstPage: 1, pages: [HANGAR] };

function context(db: D1Database, fetch: SourceFetch, now: string, extra: Partial<IngestContext> = {}): IngestContext {
  return { db, fetch, now, cursor: null, firstLoad: true, budget: { deadline: Date.now() + 60_000, queriesLeft: 900 }, ...extra };
}

async function rows(db: D1Database) {
  const result = await db
    .prepare(`SELECT * FROM opportunities WHERE source_id = ? ORDER BY detail_url, source_record_id`)
    .bind(SOURCE_ID)
    .all<Record<string, unknown>>();
  return result.results;
}

describe('newestVolume and volumeIssues', () => {
  it('reads the newest volume from the index and the issues from a volume page, oldest first', () => {
    expect(newestVolume(indexHtml(FIXTURE.volumeIndex.volumes.map(Number)))).toBe(99);
    const html = FIXTURE.volumePage.rows
      .map((row) => `<td><a href="${row.href}">${row.number}</a></td>\n<td>${row.date}</td>\n<td>${row.pages}</td>`)
      .join('\n');
    expect(volumeIssues(html, 99)).toEqual([
      { volume: 99, number: 1, url: `${INDEX_URL}99/1/`, date: '2099-01-04', firstPage: 1 },
      { volume: 99, number: 2, url: `${INDEX_URL}99/2/`, date: '2099-01-11', firstPage: 17 },
    ]);
  });

  it('fails clearly on pages it cannot read', () => {
    expect(() => newestVolume('<p>moved</p>')).toThrow('state-register: https://www.revisor.mn.gov/state_register/ lists no volumes');
    expect(() => volumeIssues('<p>none</p>', 99)).toThrow('state-register: volume 99 lists no issues');
    const badDate = `<a href="${INDEX_URL}99/3/">3</a></td><td>Someday&nbsp;1,&nbsp;2099</td><td>41&nbsp;-&nbsp;50</td>`;
    expect(() => volumeIssues(badDate, 99)).toThrow('state-register: issue 99:3 has date "Someday 1, 2099"');
  });
});

describe('parseIssue and toOpportunity', () => {
  it('cuts the bid sections and Official Notices into notices and maps each bid to an opportunity', async () => {
    const all = parseIssue(await readPdfText(await issuePdf(FIXTURE.issue.pages, 17)), ISSUE);
    expect(all[0]).toMatchObject({ section: MEETING_SECTION, title: 'Notice of Hearing on Sample Rules' });
    expect(toMeeting(all[0], ISSUE, PDF_URL)).toBeNull();
    const notices = all.slice(1);
    expect(notices.map(({ section, page, agency, division }) => [section, page, agency, division])).toEqual([
      ['State Contracts', 17, 'Department of Examples', 'Sample Services Division'],
      ['State Contracts', 18, 'Department of Samples', null],
      ['Non-State Public Bids, Contracts & Grants', 18, 'Sample Watershed District', null],
      ['Non-State Public Bids, Contracts & Grants', 19, 'Example Airports Commission (EAC)', null],
      ['Non-State Public Bids, Contracts & Grants', 19, 'Example Airports Commission (EAC)', null],
    ]);
    expect(notices[0].body).toBe(
      'Docket No. X999/ZZ-99-001 The Department of Examples seeks proposals from qualified firms to review sample programs. ' +
        'Questions must be received by January 20, 2099 at 4:00 p.m. The RFP is at https://example.mn.gov/rfp/ and proposals ' +
        'must be submitted to rfp.example@example.mn.us no later than Monday, February 1, 2099 at 4:00 PM CT. ' +
        'This request does not obligate the State to complete the work.',
    );
    expect(notices[4].body).toBe('Bids are due on February 9, 2099, with no time given.');
    const opportunities = notices.map((notice) => toOpportunity(notice, ISSUE, PDF_URL, NOW));
    expect(opportunities).toEqual(
      FIXTURE.expected.map(({ source_record_id: _, documents, ...row }) => ({
        ...row,
        description: expect.any(String),
        documents: documents === null ? null : JSON.stringify(documents),
      })),
    );
  });

  it('drops superscripts, joins wrapped divisions, skips advertisement pages, and reads an issue without bid sections', () => {
    const items = [
      item(1, 740, 'State Contracts', 24),
      item(1, 720, 'Agency', 16),
      item(1, 710, 'Division One', 14),
      item(1, 705, 'Continued', 14),
      item(1, 700, 'Request for Bids', 12.5),
      item(1, 680, 'Due December 14', 10),
      item(1, 684, 'th', 5.8),
      item(1, 680, ' at 2:00 p.m.', 10),
      item(1, 660, ' ', 10),
      item(2, 700, 'Read the Register today!', 15),
      item(2, 680, 'Advertisement text.', 10),
      item(3, 740, 'State Contracts', 24),
      item(3, 720, 'Second Request', 12.5),
      item(3, 700, 'Second body.', 10),
    ];
    const notices = parseIssue(items, ISSUE);
    expect(notices.map((notice) => [notice.page, notice.agency, notice.division, notice.title, notice.body])).toEqual([
      [17, 'Agency', 'Division One Continued', 'Request for Bids', 'Due December 14 at 2:00 p.m.'],
      [19, 'Agency', 'Division One Continued', 'Second Request', 'Second body.'],
    ]);
    expect(dueDate(notices[0].body, ISSUE.date)).toEqual({ due_at: '2099-12-14T20:00:00Z', due_text: null });
    expect(parseIssue([item(1, 740, 'Official Notices', 24), item(1, 700, 'Notice text', 10)], ISSUE)).toEqual([]);
  });

  // Issue 51:13, PDF page 102 (51 SR 460): the 7.29 pt "th" of a 12.5 pt title sits 4.2 points above it.
  it('drops a superscript of any size that rides on the line below it, as in issue 51:13 page 102', () => {
    const placed = (y: number, x: number, text: string, size: number): TextItem => ({ page: 1, x, y, text, size });
    const items = [
      placed(736.3, 55, 'Non-State Public Bids, Contracts & Grants', 24),
      placed(605.1, 54, 'QuestCDN Online.', 10),
      placed(533.2, 300, 'st', 9.33),
      placed(527.9, 54, 'Metropolitan Airports Commission (MAC) District 1', 16),
      placed(512.5666, 236.1157, 'th', 7.2875),
      placed(508.4041, 55, 'Notice of Call for Bids for 2026 34', 12.5),
      placed(508.4041, 242.5955, ' Avenue Sanitary Sewer Replacement', 12.5),
      placed(475.7, 230.5, 'th', 5.83),
      placed(472.4, 70, 'Project Name: 2026 34', 10),
      placed(472.4, 236.3, ' Avenue Sanitary Sewer Replacement', 10),
      placed(448.4, 70, 'Bids Close At: 2:00 PM on October 13, 2026', 10),
      placed(420, 70, 'A footnote set small, well apart from the line below.', 7),
      placed(400, 70, 'Last line.', 10),
      // Issue 51:10, PDF page 332: a 2.81 pt logo sits above the footer.
      placed(88.2, 520, 'Minnesota ', 2.81),
      placed(84.8, 520, 'State Register', 2.81),
      placed(46.9, 55, 'Page 460 Minnesota State Register, Monday 21 September 2026 (Cite 51 SR 460)', 12),
    ];
    expect(parseIssue(items, ISSUE)).toEqual([
      {
        section: 'Non-State Public Bids, Contracts & Grants',
        page: 17,
        agency: 'Metropolitan Airports Commission (MAC) District 1',
        division: null,
        title: 'Notice of Call for Bids for 2026 34 Avenue Sanitary Sewer Replacement',
        body:
          'Project Name: 2026 34 Avenue Sanitary Sewer Replacement Bids Close At: 2:00 PM on October 13, 2026 ' +
          'A footnote set small, well apart from the line below. Last line.',
      },
    ]);
  });

  // Real items from .cache/state-register/51-5.pdf page 14 and 51-20.pdf page 13 (readPdfText): the 5.83 pt ordinal
  // starts where the number before it ends.
  it('joins an ordinal superscript to the number it follows, and reads a due date written "December 14th"', () => {
    const items: TextItem[] = [
      { page: 14, x: 55, y: 736.3, text: 'State Contracts', size: 24 },
      { page: 14, x: 54, y: 727.4, text: 'Example Agency', size: 16 },
      { page: 14, x: 54, y: 720.5, text: 'Request for Proposals', size: 12.5 },
      { page: 14, x: 243.0625, y: 716.3964, text: 'nd', size: 5.83, width: 6.48296 },
      { page: 14, x: 54, y: 713.0664, text: 'Local Time', size: 10, width: 48.249 },
      { page: 14, x: 102.2422, y: 713.0664, text: ' at the', size: 10, width: 24.44 },
      { page: 14, x: 126.6758, y: 713.0664, text: ' Mill City Museum, 704 S 2', size: 10, width: 116.39 },
      { page: 14, x: 249.5472, y: 713.0664, text: ' Street, Minneapolis, MN 55401.', size: 10, width: 137.309 },
      { page: 14, x: 264.3623, y: 705.6941, text: 'th', size: 5.83, width: 4.53574 },
      { page: 14, x: 210.79, y: 702.3641, text: 'by December', size: 10, width: 41.09 },
      { page: 14, x: 254.38, y: 702.3641, text: ' 14', size: 10, width: 10 },
      { page: 14, x: 271.397, y: 702.3641, text: ' at 11:00 a.m.', size: 10, width: 52.06 },
      { page: 14, x: 300, y: 690.4, text: 'TM', size: 5.83, width: 6 },
      { page: 14, x: 54, y: 687.1, text: 'A logo-sized mark that follows no number.', size: 10, width: 200 },
    ];
    const [notice] = parseIssue(items, ISSUE);
    expect(notice.body).toBe(
      'Local Time at the Mill City Museum, 704 S 2nd Street, Minneapolis, MN 55401. by December 14th at 11:00 a.m. ' +
        'A logo-sized mark that follows no number.',
    );
    // 51-5 "Sump Pump Control" prints the trademark as plain 10 pt text: "eBidDocTM #".
    const base = { section: 'State Contracts', page: 14, agency: 'Agency', division: null, title: 'Request for Bids' };
    for (const body of ['QuestCDN eBidDoc #9876543.', 'QuestCDN eBidDocTM #9876543.', 'QuestCDN eBidDoc™ # 9876543.']) {
      expect(toOpportunity({ ...base, body }, ISSUE, PDF_URL, NOW).questcdn_id).toBe('9876543');
    }
    expect(dueDate('All bids must be submitted by December 14th at 11:00 a.m.', '2026-11-09')).toEqual({
      due_at: '2026-12-14T17:00:00Z',
      due_text: null,
    });
  });

  it('stores an empty body as no description, a notice already past due as closed, and only numbers with a digit', () => {
    const notice = { section: 'State Contracts', page: 17, agency: 'Agency', division: null, title: 'Request for Bids', body: '' };
    expect(toOpportunity(notice, ISSUE, PDF_URL, NOW)).toMatchObject({ description: null, status: 'unknown' });
    const late = { ...notice, body: 'Bid Number is pending. Bids are due January 2, 2099 at 1:00 p.m.' };
    expect(toOpportunity(late, ISSUE, PDF_URL, NOW)).toMatchObject({
      agency_number: null,
      due_at: '2099-01-02T19:00:00Z',
      status: 'closed',
    });
  });

  it('fails clearly when a bid section does not follow the heading layout', () => {
    const where = 'state-register: issue 99:2';
    const section = item(1, 740, 'State Contracts', 24);
    expect(() => parseIssue([section, item(1, 700, 'Division', 14)], ISSUE)).toThrow(
      `${where} page 1: heading "Division" has no agency above it`,
    );
    expect(() => parseIssue([section, item(1, 700, 'Title', 12.5)], ISSUE)).toThrow(
      `${where} page 1: heading "Title" has no agency above it`,
    );
    expect(() => parseIssue([section, item(1, 720, 'Agency', 16), item(1, 700, 'Body', 10)], ISSUE)).toThrow(
      `${where} page 1: "Agency" has text before any notice title`,
    );
    expect(() => parseIssue([section, item(1, 700, 'Only boilerplate.', 10)], ISSUE)).toThrow(
      `${where}: its bid sections hold no notice the parser can read`,
    );
  });
});

describe('dueDate', () => {
  it('takes the latest timed deadline, skipping question and meeting dates', () => {
    const body =
      'Questions are due January 5, 2099 at 1:00 p.m. A pre-bid meeting is on January 6, 2099 at 9:00 a.m. ' +
      'Proposals must be received no later than January 20, 2099 by 12:00 noon CT. The utility may later choose to submit a filing on February 1, 2099.';
    expect(dueDate(body, '2099-01-01')).toEqual({ due_at: '2099-01-20T18:00:00Z', due_text: null });
    const untimedFirst = 'Bids are due March 9, 2099. Proposals are due no later than March 2, 2099 at 2:00 p.m.';
    expect(dueDate(untimedFirst, '2099-01-01')).toEqual({ due_at: '2099-03-02T20:00:00Z', due_text: null });
    const extended = 'Bids close January 10, 2099 at 1:00 p.m. The deadline is now January 17, 2099 at 1:00 p.m.';
    expect(dueDate(extended, '2099-01-01')).toEqual({ due_at: '2099-01-17T19:00:00Z', due_text: null });
  });

  it('reads a date without a year as the next one after the issue, and keeps an untimed deadline as text', () => {
    expect(dueDate('Bids are due January 3 at 10 a.m.', '2098-12-28')).toEqual({ due_at: '2099-01-03T16:00:00Z', due_text: null });
    expect(dueDate('RESPONSES ARE EXTENDED THROUGH DECEMBER 31, 2099.', '2099-12-01')).toEqual({
      due_at: null,
      due_text: 'DECEMBER 31, 2099',
    });
    expect(dueDate('The program began on March 1, 2099.', '2099-01-01')).toEqual({ due_at: null, due_text: null });
  });

  it('names the kind of solicitation from the title', () => {
    expect(['RFI for Space', 'Request for Information', 'Notices Regarding Contracting'].map(solicitationType)).toEqual([
      'rfi',
      'rfi',
      'other',
    ]);
  });
});

describe('readIssue', () => {
  it('follows the Revisor redirect to the issue PDF and fails clearly without one', async () => {
    const site = fakeSite({ 99: [SECOND] });
    const issue = { ...ISSUE, url: `${INDEX_URL}99/2/` };
    const { pdfUrl: url, notices } = await readIssue(site.fetch, issue);
    expect([url, notices.length]).toEqual([pdfUrl(99, 2), 6]);
    const moved: SourceFetch = async () => new Response('gone', { status: 200 });
    await expect(readIssue(moved, issue)).rejects.toThrow(
      'state-register: https://www.revisor.mn.gov/state_register/99/2/ answered HTTP 200 without a redirect to the issue PDF',
    );
    const noLocation: SourceFetch = async () => new Response(null, { status: 302 });
    await expect(readIssue(noLocation, issue)).rejects.toThrow('answered HTTP 302 without a redirect');
    const down = fakeSite({ 99: [SECOND] }, { [pdfUrl(99, 2)]: 503 });
    await expect(readIssue(down.fetch, issue)).rejects.toThrow(`state-register: ${pdfUrl(99, 2)} answered HTTP 503`);
  });
});

describe('stateRegister.run', () => {
  it('loads each new issue once, keeps a republished notice as one row, and closes notices past due', async () => {
    const db = createTestDb();
    const firstRun = await stateRegister.run(context(db, fakeSite({ 99: [FIRST] }).fetch, '2099-01-05T06:00:00Z'));
    expect(firstRun).toEqual({ done: true, cursor: JSON.stringify({ volume: 99, loaded: ['99:1'] }), rowsChanged: 1 });

    const site = fakeSite({ 99: [FIRST, SECOND] });
    const secondRun = await stateRegister.run(context(db, site.fetch, NOW, { cursor: firstRun.cursor }));
    expect(secondRun).toEqual({ done: true, cursor: JSON.stringify({ volume: 99, loaded: ['99:1', '99:2'] }), rowsChanged: 4 });
    expect(site.calls).toEqual([INDEX_URL, `${INDEX_URL}99/`, `${INDEX_URL}99/2/`, pdfUrl(99, 2)]);
    const stored = await rows(db);
    expect(stored.map((row) => row.source_record_id)).toEqual(FIXTURE.expected.map((row) => row.source_record_id));
    const hangar = stored.find((row) => String(row.title).includes('Hangar'));
    expect(hangar).toMatchObject({
      posted_at: '2099-01-04',
      source_as_of: '2099-01-11',
      first_seen_at: '2099-01-05T06:00:00Z',
      changed_at: '2099-01-05T06:00:00Z',
      fetched_at: NOW,
      detail_url: `${pdfUrl(99, 2)}#page=3`,
    });

    const again = fakeSite({ 99: [FIRST, SECOND] });
    const later = '2099-03-01T06:00:00Z';
    expect(await stateRegister.run(context(db, again.fetch, later, { cursor: secondRun.cursor }))).toEqual({
      ...secondRun,
      rowsChanged: 0,
    });
    expect(again.calls).toEqual([INDEX_URL, `${INDEX_URL}99/`]);
    expect((await rows(db)).map((row) => row.status)).toEqual(['closed', 'unknown', 'closed', 'closed', 'unknown']);
  });

  it('marks a republished notice changed when its text changes', async () => {
    const db = createTestDb();
    const changed: SiteIssue = {
      ...FIRST,
      number: 2,
      pages: [[...HANGAR.slice(0, 5), [10, 'Bids Close At: 2:00 PM on February 3, 2099']]],
    };
    const first = await stateRegister.run(context(db, fakeSite({ 99: [FIRST] }).fetch, '2099-01-05T06:00:00Z'));
    const second = await stateRegister.run(context(db, fakeSite({ 99: [FIRST, changed] }).fetch, NOW, { cursor: first.cursor }));
    expect(second.rowsChanged).toBe(1);
    expect(await rows(db)).toEqual([
      expect.objectContaining({ changed_at: NOW, first_seen_at: '2099-01-05T06:00:00Z', due_at: '2099-02-03T20:00:00Z' }),
    ]);
  });

  it('finishes the previous volume after a new one starts, then keeps only the new volume in its cursor', async () => {
    const db = createTestDb();
    const site = fakeSite({ 98: [FIRST], 99: [{ ...SECOND, number: 1 }] });
    const result = await stateRegister.run(context(db, site.fetch, NOW, { cursor: JSON.stringify({ volume: 98, loaded: [] }) }));
    // The hangar notice runs in both issues; its second write in the same run counts again.
    expect(result).toEqual({ done: true, cursor: JSON.stringify({ volume: 99, loaded: ['99:1'] }), rowsChanged: 6 });
    expect(site.calls).toEqual([
      INDEX_URL,
      `${INDEX_URL}98/`,
      `${INDEX_URL}98/1/`,
      pdfUrl(98, 1),
      `${INDEX_URL}99/`,
      `${INDEX_URL}99/1/`,
      pdfUrl(99, 1),
    ]);
  });

  it('waits outside mn.gov visit time or without budget, and resumes from its cursor', async () => {
    const db = createTestDb();
    const none = fakeSite({});
    const afternoon = await stateRegister.run(context(db, none.fetch, '2099-01-12T15:00:00Z'));
    expect(afternoon).toEqual({ done: false, cursor: null, rowsChanged: 0 });
    const spent = { budget: { deadline: Date.now() + 60_000, queriesLeft: 0 }, cursor: JSON.stringify({ volume: 99, loaded: ['99:1'] }) };
    expect(await stateRegister.run(context(db, none.fetch, NOW, spent))).toEqual({ done: false, cursor: spent.cursor, rowsChanged: 0 });
    expect(none.calls).toEqual([]);

    const site = fakeSite({ 99: [FIRST, SECOND] });
    const oneIssue = await stateRegister.run(context(db, site.fetch, NOW, { budget: { deadline: Date.now() + 60_000, queriesLeft: 1 } }));
    expect(oneIssue).toEqual({ done: false, cursor: JSON.stringify({ volume: 99, loaded: ['99:1'] }), rowsChanged: 1 });
    const rest = await stateRegister.run(context(db, site.fetch, '2099-01-12T07:00:00Z', { cursor: oneIssue.cursor }));
    expect(rest).toEqual({ done: true, cursor: JSON.stringify({ volume: 99, loaded: ['99:1', '99:2'] }), rowsChanged: 4 });
  });

  it('skips the write for an issue with no bid notices and fails clearly when a page is down', async () => {
    const db = createTestDb();
    const quiet: SiteIssue = {
      ...FIRST,
      pages: [
        [
          [24, 'Official Notices'],
          [10, 'No bids this week.'],
        ],
      ],
    };
    expect(await stateRegister.run(context(db, fakeSite({ 99: [quiet] }).fetch, NOW))).toMatchObject({ done: true, rowsChanged: 0 });
    const down = fakeSite({ 99: [FIRST] }, { [INDEX_URL]: 500 });
    await expect(stateRegister.run(context(db, down.fetch, NOW))).rejects.toThrow(`state-register: ${INDEX_URL} answered HTTP 500`);
  });
});

const NOTICES_PAGE: PrintedLine[] = [
  [24, 'Official Notices'],
  [10, 'Boilerplate before any agency.'],
  [12.5, 'Stray Title Before Any Agency'],
  [16, 'Sample Board of Examples'],
  [10, 'Text before any notice title.'],
  [12.5, 'Official Meeting Notice'],
  [10, 'The Sample Board of Examples will meet on Thursday, January 21, 2099, at 12:00 p.m. in Room 10.'],
  [12.5, 'Notice of Public Hearing on a Sample Grant'],
  [10, 'Written comments close January 15. A public hearing will be'],
  [10, 'held January 28 at 6:30 p.m. at Example Hall.'],
  [12.5, 'Notice of Sample Rates'],
  [10, 'The rates change on February 1, 2099.'],
];

async function meetingRows(db: D1Database) {
  const result = await db
    .prepare(`SELECT * FROM meetings WHERE source_id = ? ORDER BY meeting_date`)
    .bind(SOURCE_ID)
    .all<Record<string, unknown>>();
  return result.results;
}

describe('Official Notices', () => {
  it('reads the meeting date and nearest time after a meeting word', () => {
    expect(meetingDate('Comments close March 1, 2099. The board meets March 3, 2099 at 9 a.m.', '2099-01-01')).toEqual({
      date: '2099-03-03',
      time: '9:00 AM',
    });
    expect(meetingDate('The hearing is on March 3.', '2099-01-01')).toEqual({ date: '2099-03-03', time: null });
    expect(meetingDate('No date here.', '2099-01-01')).toBeNull();
  });

  it('stores only meeting and hearing notices with a date, skipping odd layout instead of failing', async () => {
    const db = createTestDb();
    const issue: SiteIssue = { ...FIRST, pages: [NOTICES_PAGE] };
    const first = await stateRegister.run(context(db, fakeSite({ 99: [issue] }).fetch, '2099-01-05T06:00:00Z'));
    expect(first).toMatchObject({ done: true, rowsChanged: 2 });
    expect(await rows(db)).toEqual([]);
    const stored = await meetingRows(db);
    expect(stored).toEqual([
      expect.objectContaining({
        source_record_id: expect.stringMatching(/:official meeting notice:2099-01-21$/),
        agency_id: expect.any(String),
        body: 'Sample Board of Examples',
        meeting_date: '2099-01-21',
        meeting_time_text: '12:00 PM',
        title: 'Official Meeting Notice',
        agenda_text: NOTICES_PAGE[6][1],
        detail_url: `${pdfUrl(99, 1)}#page=1`,
        source_as_of: '2099-01-04',
      }),
      expect.objectContaining({
        source_record_id: expect.stringMatching(/:notice of public hearing on a sample grant:2099-01-28$/),
        meeting_date: '2099-01-28',
        meeting_time_text: '6:30 PM',
        agenda_text: `${NOTICES_PAGE[8][1]} ${NOTICES_PAGE[9][1]}`,
      }),
    ]);

    const republished: SiteIssue = { ...SECOND, pages: [NOTICES_PAGE] };
    const site = fakeSite({ 99: [issue, republished] });
    const second = await stateRegister.run(context(db, site.fetch, NOW, { cursor: first.cursor }));
    expect(second.rowsChanged).toBe(0);
    expect((await meetingRows(db))[0]).toMatchObject({
      changed_at: '2099-01-05T06:00:00Z',
      fetched_at: NOW,
      source_as_of: '2099-01-11',
      detail_url: `${pdfUrl(99, 2)}#page=1`,
    });
  });
});
