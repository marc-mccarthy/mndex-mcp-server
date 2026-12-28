import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, monthDateToIso, usDateTimeToIso } from './normalize.js';
import { readPdfText, type TextItem } from './pdf.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { type RecordUpsert, recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'state-register';
export const INDEX_URL = 'https://www.revisor.mn.gov/state_register/';
const BID_SECTIONS = new Set(['State Contracts', 'Non-State Public Bids, Contracts & Grants']);
export const MEETING_SECTION = 'Official Notices';
const READ_SECTIONS = new Set([...BID_SECTIONS, MEETING_SECTION]);
// mn.gov/robots.txt: `Visit-time: 0000-1200` (UTC); the issue PDFs live on mn.gov.
const VISIT_END_HOUR_UTC = 12;
// Font sizes of the Register's layout: section 24, agency 16, division 14, notice title 12.5, body 10, footer 12.
const SECTION_SIZE = 20;
const AGENCY_SIZE = 15;
const DIVISION_SIZE = 13;
const TITLE_SIZE = 12.25;
const FOOTER_Y = 60;
// Body superscripts (5.83 pt) and the page logo (1.84 to 4.11 pt) are smaller than any text the parser reads.
const MIN_TEXT_SIZE = 7;
// The Register sets a superscript at 0.58 of its line's size (5.83 pt in body text, 7.29 pt in a title).
const SUPERSCRIPT_RATIO = 0.75;
const LINE_TOLERANCE = 2;
const QUESTCDN_SUPPORT = 'info@questcdn.com';

export interface Issue {
  volume: number;
  number: number;
  url: string;
  date: string;
  firstPage: number;
}

export interface Notice {
  section: string;
  page: number;
  agency: string;
  division: string | null;
  title: string;
  body: string;
}

interface Line {
  page: number;
  y: number;
  size: number;
  text: string;
}

interface Cursor {
  volume: number;
  loaded: string[];
}

const COLUMNS = [
  'agency_id',
  'department',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'questcdn_id',
  'due_at',
  'due_text',
  'contact',
  'documents',
  'status',
  'posted_at',
  'detail_url',
] as const;
export type Opportunity = Record<(typeof COLUMNS)[number], string | null>;
// A notice runs again in later issues; those columns follow the latest issue and do not count as a change.
const UNHASHED = new Set<string>(['status', 'posted_at', 'detail_url']);

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(
  `INSERT INTO opportunities (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at,
    source_as_of = excluded.source_as_of, removed_at = NULL,
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) =>
      column === 'posted_at' ? 'posted_at = opportunities.posted_at' : `${column} = excluded.${column}`,
    ).join(', ')}`,
  { unhashed: { status: `?${8 + COLUMNS.indexOf('status')}`, detail_url: `?${8 + COLUMNS.indexOf('detail_url')}` } },
);
const MEETING_COLUMNS = ['agency_id', 'body', 'meeting_date', 'meeting_time_text', 'title', 'agenda_text', 'detail_url'] as const;
export type Meeting = Record<(typeof MEETING_COLUMNS)[number], string | null>;
const MEETING_UPSERT = recordUpsert(
  `INSERT INTO meetings (${provenance}, ${MEETING_COLUMNS.join(', ')})
  VALUES (${Array(7 + MEETING_COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at,
    source_as_of = excluded.source_as_of, removed_at = NULL,
    changed_at = CASE WHEN meetings.content_hash = excluded.content_hash THEN meetings.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${MEETING_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`,
  { unhashed: { detail_url: `?${8 + MEETING_COLUMNS.indexOf('detail_url')}` } },
);
const CLOSE_PAST_DUE = `UPDATE opportunities SET status = 'closed' WHERE source_id = ? AND status = 'open' AND due_at < ?`;

function decode(html: string): string {
  return html
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function newestVolume(html: string): number {
  const volumes = [...html.matchAll(/\/state_register\/(\d+)\/"/g)].map((match) => Number(match[1]));
  if (volumes.length === 0) throw new Error(`${SOURCE_ID}: ${INDEX_URL} lists no volumes`);
  return Math.max(...volumes);
}

export function volumeIssues(html: string, volume: number): Issue[] {
  const row = new RegExp(
    `<a href="(https://www\\.revisor\\.mn\\.gov/state_register/${volume}/(\\d+)/)">\\d+</a></td>\\s*<td>([^<]+)</td>\\s*<td>(\\d+)&nbsp;-`,
    'g',
  );
  const issues = [...html.matchAll(row)].map((match) => {
    const date = monthDateToIso(decode(match[3]));
    if (date === null) throw new Error(`${SOURCE_ID}: issue ${volume}:${match[2]} has date "${decode(match[3])}"`);
    return { volume, number: Number(match[2]), url: match[1], date, firstPage: Number(match[4]) };
  });
  if (issues.length === 0) throw new Error(`${SOURCE_ID}: volume ${volume} lists no issues`);
  return issues.sort((a, b) => a.number - b.number);
}

// A superscript ("14th") is set smaller than the line it rides on, raised above it by less than its own size.
function isSuperscript(line: Line, below: Line | undefined): boolean {
  return below !== undefined && below.page === line.page && line.size <= below.size * SUPERSCRIPT_RATIO && line.y - below.y < line.size;
}

// An ordinal superscript ("2nd", "14th") that starts where a number ends, raised less than its own size, moved onto
// that number's line; any other superscript (the TM of "eBidDoc", a logo) is still dropped.
function joinOrdinal(item: TextItem, items: TextItem[]): TextItem {
  if (!/^(st|nd|rd|th)$/.test(item.text)) return item;
  const host = items.find(
    (other) =>
      other.page === item.page &&
      other.width !== undefined &&
      /\d$/.test(other.text) &&
      other.size * SUPERSCRIPT_RATIO >= item.size &&
      item.y - other.y > 0 &&
      item.y - other.y < item.size &&
      Math.abs(other.x + other.width - item.x) <= 1,
  );
  return host === undefined ? item : { ...item, y: host.y, size: host.size };
}

// Items grouped into lines, top of each page first, each with its largest font size. Other superscripts are dropped:
// they sit between two lines and would split the sentence or heading they belong to.
function textLines(items: TextItem[]): Line[] {
  const sorted = items
    .map((item) => joinOrdinal(item, items))
    .filter((item) => item.size >= MIN_TEXT_SIZE)
    .sort((a, b) => a.page - b.page || b.y - a.y || a.x - b.x);
  const groups: TextItem[][] = [];
  for (const item of sorted) {
    const last = groups[groups.length - 1];
    if (last && last[0].page === item.page && last[0].y - item.y <= LINE_TOLERANCE) last.push(item);
    else groups.push([item]);
  }
  const lines = groups.map((group) => {
    const shown = group.filter((item) => item.text.trim() !== '');
    return {
      page: group[0].page,
      y: group[0].y,
      size: Math.max(0, ...shown.map((item) => item.size)),
      text: [...group]
        .sort((a, b) => a.x - b.x)
        .map((item) => item.text)
        .join('')
        .replace(/\s+/g, ' ')
        .trim(),
    };
  });
  return lines.filter((line, n) => !isSuperscript(line, lines[n + 1]));
}

// A line broken after "/", "@" or "-" continues a URL, email or word.
function joinLines(lines: string[]): string {
  return lines.reduce((text, line) => (text === '' ? line : /[/@-]$/.test(text) ? text + line : `${text} ${line}`), '');
}

type Kind = 'agency' | 'division' | 'title' | 'body';

function kindOf(size: number): Kind {
  if (size >= AGENCY_SIZE) return 'agency';
  if (size >= DIVISION_SIZE) return 'division';
  if (size >= TITLE_SIZE) return 'title';
  return 'body';
}

interface Draft {
  section: string;
  page: number;
  agency: string;
  division: string | null;
  title: string[];
  body: string[];
}

// Notices of the two bid sections and Official Notices: an agency heading, an optional division, then one or more
// titles, each with its body. A notice runs on across pages until the next heading, a change of section or an
// advertisement. Layout errors throw only in the bid sections, so an odd Official Notice never stops the bids.
export function parseIssue(items: TextItem[], issue: Issue): Notice[] {
  const where = `${SOURCE_ID}: issue ${issue.volume}:${issue.number}`;
  const drafts: Draft[] = [];
  let open = false;
  let section = '';
  let agency: string | null = null;
  let division: string | null = null;
  let previous: Kind | null = null;
  let bidSections = 0;
  let page = 0;
  let adPage = false;
  for (const line of textLines(items)) {
    if (line.y < FOOTER_Y || line.text === '') continue;
    // Every page of a section opens with its running heading; a page without one is an advertisement.
    if (line.page !== page) {
      page = line.page;
      adPage = line.size < SECTION_SIZE;
      if (adPage) [open, previous] = [false, null];
    }
    if (adPage) continue;
    if (line.size >= SECTION_SIZE) {
      if (line.text !== section) {
        section = line.text;
        if (BID_SECTIONS.has(section)) bidSections++;
        [open, previous, agency, division] = [false, null, null, null];
      }
      continue;
    }
    if (!READ_SECTIONS.has(section)) continue;
    const strict = BID_SECTIONS.has(section);
    const kind = kindOf(line.size);
    if (kind === 'agency') {
      if (previous === 'agency') agency = `${agency} ${line.text}`;
      else [agency, division, open] = [line.text, null, false];
    } else if (kind === 'body') {
      if (open) drafts[drafts.length - 1].body.push(line.text);
      else if (strict && (previous === 'agency' || previous === 'division')) {
        throw new Error(`${where} page ${line.page}: "${agency}" has text before any notice title`);
      }
    } else if (agency === null) {
      if (strict) throw new Error(`${where} page ${line.page}: heading "${line.text}" has no agency above it`);
      continue;
    } else if (kind === 'division') {
      division = previous === 'division' ? `${division} ${line.text}` : line.text;
      open = false;
    } else if (previous === 'title') drafts[drafts.length - 1].title.push(line.text);
    else {
      drafts.push({ section, page: issue.firstPage + line.page - 1, agency, division, title: [line.text], body: [] });
      open = true;
    }
    previous = kind;
  }
  // A bid section with no notice means the layout changed under the parser.
  if (bidSections > 0 && !drafts.some((draft) => BID_SECTIONS.has(draft.section)))
    throw new Error(`${where}: its bid sections hold no notice the parser can read`);
  return drafts.map((draft) => ({ ...draft, title: joinLines(draft.title), body: joinLines(draft.body) }));
}

export function solicitationType(title: string): string {
  if (/\bRFP\b|Request for Proposals?\b/i.test(title)) return 'rfp';
  if (/\bRFQ\b|Request for Qualifications?\b/i.test(title)) return 'rfq';
  if (/\bRFI\b|Request for Information\b/i.test(title)) return 'rfi';
  if (/\bbids?\b/i.test(title)) return 'bid';
  return 'other';
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DATE = new RegExp(`\\b(${MONTHS.join('|')}) (\\d{1,2})(?:st|nd|rd|th)?(?:, (\\d{4}))?\\b`, 'gi');
const TIME = /\b(?:(\d{1,2})(?::(\d{2}))? ?([ap])\.? ?m\b\.?|(?:12:00 )?noon\b)/gi;
const DUE_WORDS =
  /\b(due|deadline|no(?:t)? later than|on or before|extended through|close[sd]?|closing|submit(?:ted)?|received|delivered)\b/i;
// Dates for questions, pre-bid meetings and bid openings sit near the same words; they are not the deadline.
const NOT_DUE_WORDS = /\b(questions?|conference|pre-?bid|pre-?proposal|meeting|opened|opening)\b/i;
const NEAR_TIME = 40;

// A date without a year is the next such date on or after the issue date.
function dayOf(date: RegExpMatchArray, issueDate: string): string {
  const month = String(MONTHS.findIndex((name) => name.toLowerCase() === date[1].toLowerCase()) + 1).padStart(2, '0');
  const day = date[2].padStart(2, '0');
  if (date[3] !== undefined) return `${date[3]}-${month}-${day}`;
  const year = Number(issueDate.slice(0, 4));
  const sameYear = `${year}-${month}-${day}`;
  return sameYear >= issueDate ? sameYear : `${year + 1}-${month}-${day}`;
}

// The time printed nearest the date, as `h:mm AM`.
function nearestTime(body: string, start: number, end: number): string | null {
  const offset = Math.max(0, start - NEAR_TIME);
  let best: string | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const time of body.slice(offset, end + NEAR_TIME).matchAll(TIME)) {
    const at = offset + time.index;
    const gap = at < start ? start - at : at - end;
    if (gap < distance) {
      best = time[1] === undefined ? '12:00 PM' : `${time[1]}:${time[2] ?? '00'} ${time[3].toUpperCase()}M`;
      distance = gap;
    }
  }
  return best;
}

// The deadline: of the dates printed near deadline words, the latest one with a time, else the latest without one
// (kept as `due_text`).
export function dueDate(body: string, issueDate: string): { due_at: string | null; due_text: string | null } {
  let best: { at: string; text: string; timed: boolean } | null = null;
  for (const date of body.matchAll(DATE)) {
    const start = date.index;
    const end = start + date[0].length;
    if (!DUE_WORDS.test(body.slice(Math.max(0, start - 120), start)) || NOT_DUE_WORDS.test(body.slice(Math.max(0, start - 60), start))) {
      continue;
    }
    const day = dayOf(date, issueDate);
    const time = nearestTime(body, start, end);
    const [year, month, dayOfMonth] = day.split('-').map(Number);
    const at = time === null ? null : usDateTimeToIso(`${month}/${dayOfMonth}/${year} ${time}`);
    const candidate = { at: at ?? day, text: date[0], timed: at !== null };
    if (best === null || candidate.timed > best.timed || (candidate.timed === best.timed && candidate.at > best.at)) best = candidate;
  }
  if (best === null) return { due_at: null, due_text: null };
  return best.timed ? { due_at: best.at, due_text: null } : { due_at: null, due_text: best.text };
}

function agencyNumber(text: string): string | null {
  return (
    /\b(?:Contract|Project|Solicitation|Docket|RFP|Bid)\s+(?:Nos?\.?|Number|#)\s*:?\s*(?=[A-Z\-/.]*\d)([A-Z0-9][A-Z0-9\-/.]*[A-Z0-9])/i.exec(
      text,
    )?.[1] ?? null
  );
}

function contact(body: string): string | null {
  const emails = [...body.matchAll(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g)].map((match) => match[0]);
  const kept = [...new Set(emails)].filter((email) => email.toLowerCase() !== QUESTCDN_SUPPORT);
  return kept.length === 0 ? null : kept.join(', ');
}

function documents(body: string): string | null {
  const links = [...body.matchAll(/\bhttps?:\/\/[^\s)<>"]+|\bwww\.[^\s)<>"]+/g)].map((match) => match[0].replace(/[.,;:]+$/, ''));
  const unique = [...new Set(links)];
  if (unique.length === 0) return null;
  return JSON.stringify(unique.map((link) => ({ title: link, url: link.startsWith('www.') ? `https://${link}` : link })));
}

export function recordId(notice: Notice): string {
  return `${agencyId(notice.agency)}:${notice.division ?? ''}:${notice.title.toLowerCase()}`;
}

export function toOpportunity(notice: Notice, issue: Issue, pdfUrl: string, now: string): Opportunity {
  const due = dueDate(notice.body, issue.date);
  return {
    agency_id: agencyId(notice.agency),
    department: notice.division,
    title: notice.title,
    description: notice.body === '' ? null : notice.body,
    solicitation_type: solicitationType(notice.title),
    agency_number: agencyNumber(`${notice.title} ${notice.body}`),
    questcdn_id: /\beBidDoc(?:TM|™)?\s*#\s*(\d+)/i.exec(notice.body)?.[1] ?? null,
    due_at: due.due_at,
    due_text: due.due_text,
    contact: contact(notice.body),
    documents: documents(notice.body),
    status: due.due_at === null ? 'unknown' : due.due_at >= now ? 'open' : 'closed',
    posted_at: issue.date,
    detail_url: `${pdfUrl}#page=${notice.page - issue.firstPage + 1}`,
  };
}

const MEETING_TITLE = /\b(?:meetings?|hearings?)\b/i;
const MEETING_WORDS = /\b(?:meets?|meeting|hearing|held|convene)\b/i;
const NEAR_MEETING_WORD = 80;

// The first date printed after a meeting word, with the time printed nearest it.
export function meetingDate(body: string, issueDate: string): { date: string; time: string | null } | null {
  for (const date of body.matchAll(DATE)) {
    if (!MEETING_WORDS.test(body.slice(Math.max(0, date.index - NEAR_MEETING_WORD), date.index))) continue;
    return { date: dayOf(date, issueDate), time: nearestTime(body, date.index, date.index + date[0].length) };
  }
  return null;
}

// An Official Notice is a meeting when its title names a meeting or hearing and its body gives the date.
export function toMeeting(notice: Notice, issue: Issue, pdfUrl: string): { id: string; meeting: Meeting } | null {
  if (notice.section !== MEETING_SECTION || !MEETING_TITLE.test(notice.title)) return null;
  const when = meetingDate(notice.body, issue.date);
  if (when === null) return null;
  return {
    id: `${recordId(notice)}:${when.date}`,
    meeting: {
      agency_id: agencyId(notice.agency),
      body: notice.agency,
      meeting_date: when.date,
      meeting_time_text: when.time,
      title: notice.title,
      agenda_text: notice.body,
      detail_url: `${pdfUrl}#page=${notice.page - issue.firstPage + 1}`,
    },
  };
}

async function get(fetch: SourceFetch, url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response;
}

// The Revisor's issue link redirects to the PDF on mn.gov, whose file name is not predictable.
async function issuePdfUrl(fetch: SourceFetch, issue: Issue): Promise<string> {
  const response = await fetch(issue.url, { redirect: 'manual' });
  const location = response.headers.get('Location');
  if (response.status < 300 || response.status > 399 || location === null) {
    throw new Error(`${SOURCE_ID}: ${issue.url} answered HTTP ${response.status} without a redirect to the issue PDF`);
  }
  return new URL(location, issue.url).href;
}

export async function readIssue(fetch: SourceFetch, issue: Issue): Promise<{ pdfUrl: string; notices: Notice[] }> {
  const pdfUrl = await issuePdfUrl(fetch, issue);
  const bytes = new Uint8Array(await (await get(fetch, pdfUrl)).arrayBuffer());
  return { pdfUrl, notices: parseIssue(await readPdfText(bytes), issue) };
}

async function writeIssue(context: IngestContext, issue: Issue, pdfUrl: string, notices: Notice[]): Promise<number> {
  const bids = notices.filter((notice) => notice.section !== MEETING_SECTION);
  const rows = new Map(bids.map((notice) => [recordId(notice), toOpportunity(notice, issue, pdfUrl, context.now)]));
  const meetings = new Map(
    notices.flatMap((notice) => {
      const found = toMeeting(notice, issue, pdfUrl);
      return found === null ? [] : [[found.id, found.meeting] as const];
    }),
  );
  if (rows.size === 0 && meetings.size === 0) return 0;
  const { db, now } = context;
  const bind = async <C extends string>(upsert: RecordUpsert, columns: readonly C[], id: string, row: Record<C, string | null>) => {
    const hash = await contentHash(columns.filter((column) => !UNHASHED.has(column)).map((column) => row[column]));
    return upsertStatements(db, upsert, SOURCE_ID, id, now, issue.date, hash, now, now, ...columns.map((column) => row[column]));
  };
  const statements = await Promise.all([
    ...[...rows].map(([id, row]) => bind(UPSERT, COLUMNS, id, row)),
    ...[...meetings].map(([id, meeting]) => bind(MEETING_UPSERT, MEETING_COLUMNS, id, meeting)),
  ]);
  const results = await db.batch<{ changed_at: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === now).length;
}

async function closePastDue(context: IngestContext): Promise<void> {
  await context.db.prepare(CLOSE_PAST_DUE).bind(SOURCE_ID, context.now).run();
  context.budget.queriesLeft -= 1;
}

// Weekly: each new issue of the newest volume (and the rest of the previous one after a new volume starts) is read
// once, oldest first. Nothing is marked removed: a published notice stays published.
async function run(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor | null = context.cursor === null ? null : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const loaded = new Set(cursor?.loaded ?? []);
  const pause = (volume: number | undefined): IngestResult => ({
    done: false,
    cursor: volume === undefined ? null : JSON.stringify({ volume, loaded: [...loaded] }),
    rowsChanged,
  });
  if (!hasBudget(context.budget) || Number(context.now.slice(11, 13)) >= VISIT_END_HOUR_UTC) return pause(cursor?.volume);
  const newest = newestVolume(await (await get(context.fetch, INDEX_URL)).text());
  const volumes = cursor !== null && cursor.volume < newest ? [cursor.volume, newest] : [newest];
  for (const volume of volumes) {
    const html = await (await get(context.fetch, `${INDEX_URL}${volume}/`)).text();
    for (const issue of volumeIssues(html, volume).filter((entry) => !loaded.has(`${volume}:${entry.number}`))) {
      if (!hasBudget(context.budget)) return pause(volumes[0]);
      const { pdfUrl, notices } = await readIssue(context.fetch, issue);
      rowsChanged += await writeIssue(context, issue, pdfUrl, notices);
      loaded.add(`${volume}:${issue.number}`);
    }
  }
  await closePastDue(context);
  const kept = [...loaded].filter((key) => key.startsWith(`${newest}:`));
  return { done: true, cursor: JSON.stringify({ volume: newest, loaded: kept }), rowsChanged };
}

export const stateRegister: IngestSource = { id: SOURCE_ID, intervalHours: 24 * 7, run };
