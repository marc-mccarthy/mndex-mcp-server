import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, isBusinessName, monthDateToIso, normalizeAddress, normalizeName } from './normalize.js';
import { readPdfText, type TextLine, textLines } from './pdf.js';
import { BadRecord, readEach, readOrRetry, type Skips } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';

export const SOURCE_ID = 'moorhead-permits';
export const NEWS_LIST = 'https://www.moorheadmn.gov/news/building-and-housing/';
const CITY = 'Moorhead';
const COUNTY_FIPS = '27027';
// Five statements per permit keeps a batch at 500; each batch is one D1 query.
const CHUNK_ROWS = 100;
const PERMIT = /^PB\d{2}-\d+$/;
const DATE = /^(\d{2})\/(\d{2})\/(\d{2})$/;
const PARCEL = /^\d{2}\.\d{3}\.\d{4}$/;
// A star marks a permit updated since the last report ("*82"), explained by a "*Updated" note under the table.
const ROW_NUMBER = /^\*?\d+$/;
const FOOTNOTE = /^\*\s*[A-Za-z]/;
const MONEY = /^\$[\d,]+\.\d{2}$/;
// An owner-builder: "SELF (ALMQUIST TYLER & BRITTANY)".
const SELF = /^SELF\s*\((.*)\)$/i;
const POST = /^\/news\/posts\/[^/"]*building-housing-update[^/"]*\/$/;
const SECTIONS = [
  'SINGLE FAMILY DETACHED',
  'SINGLE FAMILY ATTACHED',
  'DUPLEX',
  'TOWNHOMES',
  'THREE AND FOUR FAMILY APARTMENTS',
  'MULTI-PLEX APARTMENTS',
];
const HEADINGS = ['PERMIT', 'NUMBER', 'DATE', 'CONTRACTOR', 'ADDRESS', 'PARCEL NUMBER', 'LEGAL DESCRIPTION', 'VALUATION'];

export interface ReportRow {
  section: string;
  date: string;
  permit: string;
  contractor: string;
  address: string;
  parcel: string;
  legal: string;
  valuation: string;
}

const COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'sub_type',
  'description',
  'status',
  'issued_on',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
  'valuation_cents',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface Permit {
  row: PermitRow;
  // The builder, or for an owner-builder the owners, as published.
  contact: { role: 'contractor' | 'owner'; name: string; norm: string } | null;
}

export interface Report {
  asOf: string | null;
  rows: ReportRow[];
}

// Update posts whose New Homes report is loaded, or that had none, and those whose report could not be read.
export interface Cursor {
  loaded: string[];
  skipped?: string[];
  // A post cut short by the budget: its unreadable rows were counted on that read, so its reread does not count them.
  partial?: string;
}

// A report never replaces a permit a newer report wrote, so a report read late cannot undo a later one; without a memo
// date on either side the later load wins.
const notNewerThan = (asOf: string) => `(${asOf} IS NULL OR permits.source_as_of IS NULL OR permits.source_as_of <= ${asOf})`;

const UPSERT = `INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN permits.content_hash = excluded.content_hash THEN permits.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}
  WHERE ${notNewerThan('excluded.source_as_of')}
  RETURNING changed_at`;

const STALE = `SELECT id FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND content_hash <> ?2
  AND ${notNewerThan('?3')}`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (${STALE})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (${STALE})`;
const THIS_PERMIT = `FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm)
  SELECT source_id, id, ?2, 'Contractor', ?3, ?4 ${THIS_PERMIT} AND content_hash = ?5
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id)`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'permits', id, NULL, source_id, source_as_of, ?6 ${THIS_PERMIT} AND content_hash = ?7
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id)`;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

// Post links in list order (newest first), and the list's other pages.
export function listLinks(html: string): { posts: string[]; pages: string[] } {
  const posts = new Set<string>();
  const pages = new Set<string>();
  for (const [, href] of html.matchAll(/<a\b[^>]*?\bhref="([^"]+)"/gi)) {
    const path = href.replace(/&amp;/g, '&');
    if (POST.test(path)) posts.add(new URL(path, NEWS_LIST).href);
    else if (/^\/news\/building-and-housing\/\?page=\d+$/.test(path) && !path.endsWith('?page=1')) pages.add(new URL(path, NEWS_LIST).href);
  }
  return { posts: [...posts], pages: [...pages] };
}

export function newHomesLink(html: string, postUrl: string): string | null {
  const links = [...html.matchAll(/<a\b[^>]*?\bhref="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi)].filter(([, , label]) =>
    /new homes report/i.test(clean(label.replace(/<[^>]*>|&nbsp;/g, ' '))),
  );
  if (links.length > 1) throw new Error(`${SOURCE_ID}: ${postUrl} links ${links.length} New Homes reports`);
  return links.length === 0 ? null : new URL(links[0][1], postUrl).href;
}

function section(line: TextLine): string | null {
  const heading = clean(line.cells.map((cell) => cell.text).join(' ')).replace(/:$/, '');
  return SECTIONS.includes(heading) ? heading : null;
}

function isHeaderOrBlank(line: TextLine): boolean {
  return line.cells.every((cell) => clean(cell.text) === '' || HEADINGS.includes(clean(cell.text)));
}

// Contractor and address cells start left of their centered headings, so the split is halfway between them.
function addressStart(line: TextLine, url: string): number {
  const at = (name: string) => {
    const cell = line.cells.find((candidate) => clean(candidate.text) === name);
    if (cell === undefined) throw new BadRecord(`${SOURCE_ID}: ${url} has no "${name}" column`);
    return cell.x;
  };
  return (at('CONTRACTOR') + at('ADDRESS')) / 2;
}

// "# DATE PERMIT CONTRACTOR ADDRESS PARCEL LEGAL VALUATION": the ends have fixed shapes; the parcel splits the middle.
function toRow(line: TextLine, split: number, current: string, url: string): ReportRow {
  const cells = line.cells.map((cell) => ({ x: cell.x, text: clean(cell.text) })).filter((cell) => cell.text !== '');
  const [, date, permit] = cells;
  const valuation = cells[cells.length - 1].text;
  const middle = cells.slice(3, -1);
  const parcelAt = middle.findIndex((cell) => PARCEL.test(cell.text));
  if (parcelAt === -1 || !MONEY.test(valuation))
    throw new BadRecord(`${SOURCE_ID}: ${url} row "${cells.map((cell) => cell.text).join(' ')}" has no parcel number or valuation`);
  const join = (part: typeof cells) => part.map((cell) => cell.text).join(' ');
  return {
    section: current,
    date: date.text,
    permit: permit.text,
    contractor: join(middle.slice(0, parcelAt).filter((cell) => cell.x < split)),
    address: join(middle.slice(0, parcelAt).filter((cell) => cell.x >= split)),
    parcel: middle[parcelAt].text,
    legal: join(middle.slice(parcelAt + 1)),
    valuation,
  };
}

function isRow(line: TextLine): boolean {
  return line.cells.length >= 3 && ROW_NUMBER.test(clean(line.cells[0].text)) && PERMIT.test(clean(line.cells[2].text));
}

// The memo text comes first; then each section heading, the header repeated on every page, and the rows.
export function parseReport(lines: TextLine[], url: string): Report {
  const rows: ReportRow[] = [];
  let split: number | null = null;
  let current: string | null = null;
  let asOf: string | null = null;
  for (const line of lines) {
    const text = clean(line.cells.map((cell) => cell.text).join(' '));
    if (current === null && asOf === null) asOf = monthDateToIso(text);
    if (line.cells.some((cell) => clean(cell.text) === 'CONTRACTOR')) split = addressStart(line, url);
    const heading = section(line);
    if (heading !== null) current = heading;
    else if (isRow(line)) {
      if (split === null || current === null) throw new BadRecord(`${SOURCE_ID}: ${url} has a permit row before the table header`);
      rows.push(toRow(line, split, current, url));
    } else if (current !== null && !isHeaderOrBlank(line) && !FOOTNOTE.test(text))
      throw new BadRecord(`${SOURCE_ID}: ${url} has a line "${text}" outside every permit row`);
  }
  if (split === null) throw new BadRecord(`${SOURCE_ID}: ${url} has no table header`);
  return { asOf, rows };
}

function issuedOn(row: ReportRow): string {
  const match = DATE.exec(row.date);
  if (match === null) throw new BadRecord(`${SOURCE_ID}: permit ${row.permit} has DATE "${row.date}", not a date`);
  return `20${match[3]}-${match[1]}-${match[2]}`;
}

function text(value: string): string | null {
  return value === '' ? null : value;
}

function contactOf(published: string): Permit['contact'] {
  const self = SELF.exec(published);
  const name = text(clean(self === null ? published : self[1]));
  const norm = normalizeName(name);
  return name === null || norm === null ? null : { role: self === null ? 'contractor' : 'owner', name, norm };
}

export function toPermit(row: ReportRow): Permit {
  const contact = contactOf(row.contractor);
  const contractor = contact?.role === 'contractor' ? contact : null;
  const pin = row.parcel.replace(/\./g, '-');
  const address = text(row.address);
  return {
    row: {
      permit_number: row.permit,
      agency_id: agencyId(`City of ${CITY}`),
      city_name: CITY,
      county_fips: COUNTY_FIPS,
      permit_type: 'New Residential Building',
      sub_type: row.section,
      description: text(row.legal),
      status: 'issued',
      issued_on: issuedOn(row),
      address,
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, CITY) : null,
      county_pin: pin,
      state_pin: `${COUNTY_FIPS}-${pin}`,
      valuation_cents: Math.round(Number(row.valuation.replace(/[$,]/g, '')) * 100),
      contractor_name: contractor?.name ?? null,
      contractor_name_norm: contractor?.norm ?? null,
    },
    contact,
  };
}

async function get(fetch: SourceFetch, url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response;
}

// Every update post on every list page, oldest first.
export async function readPosts(fetch: SourceFetch): Promise<string[]> {
  const first = listLinks(await (await get(fetch, NEWS_LIST)).text());
  const posts = [...first.posts];
  for (const page of first.pages) posts.push(...listLinks(await (await get(fetch, page)).text()).posts);
  return [...new Set(posts)].reverse();
}

export async function readPost(
  fetch: SourceFetch,
  postUrl: string,
  holder: { skips?: Skips } = {},
): Promise<{ asOf: string | null; permits: Permit[] } | null> {
  const pdf = newHomesLink(await (await get(fetch, postUrl)).text(), postUrl);
  if (pdf === null) return null;
  const bytes = new Uint8Array(await (await get(fetch, pdf)).arrayBuffer());
  const report = parseReport(textLines(await readPdfText(bytes)), pdf);
  return { asOf: report.asOf, permits: readEach(holder, report.rows, toPermit) };
}

async function permitStatements(context: IngestContext, permit: Permit, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const hash = await contentHash([...values, permit.contact?.role ?? null, permit.contact?.name ?? null]);
  const id = permit.row.permit_number as string;
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash, asOf),
    db.prepare(CONTACTS_DELETE).bind(id, hash, asOf),
    db.prepare(UPSERT).bind(SOURCE_ID, id, now, asOf, hash, now, now, ...values),
  ];
  const { contact } = permit;
  if (contact !== null) {
    const kind = isBusinessName(contact.name) ? 'business' : contact.role === 'owner' ? 'person' : 'unknown';
    statements.push(db.prepare(CONTACT_INSERT).bind(id, contact.role, contact.name, contact.norm, hash));
    statements.push(db.prepare(PEOPLE_INSERT).bind(id, contact.name, contact.norm, kind, `permit_${contact.role}`, now, hash));
  }
  return statements;
}

async function writeChunk(context: IngestContext, permits: Permit[], asOf: string | null): Promise<number> {
  const statements = await Promise.all(permits.map((permit) => permitStatements(context, permit, asOf)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

// Each update post's New Homes report lists the year to date, so a later post repeats earlier permits and nothing is
// marked removed. Posts load oldest first; a post cut short by the budget is read again on resume.
async function run(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { loaded: [] } : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  if (!hasBudget(context.budget)) return pause();
  const posts = (await readPosts(context.fetch)).filter((post) => !cursor.loaded.includes(post));
  for (const post of posts) {
    if (!hasBudget(context.budget)) return pause();
    // A report it cannot read is skipped and counted, and left unloaded so the next pass tries it again: the last post
    // of a year has no later post that repeats its permits.
    const rowSkips = cursor.partial === post ? {} : context;
    const report = await readOrRetry(context, cursor, post, () => readPost(context.fetch, post, rowSkips));
    if (cursor.partial === post) delete cursor.partial;
    if (report === undefined) continue;
    for (let start = 0; report !== null && start < report.permits.length; start += CHUNK_ROWS) {
      if (!hasBudget(context.budget)) {
        cursor.partial = post;
        return pause();
      }
      rowsChanged += await writeChunk(context, report.permits.slice(start, start + CHUNK_ROWS), report.asOf);
    }
    cursor.loaded = [...cursor.loaded, post];
  }
  return { done: true, cursor: JSON.stringify(cursor), rowsChanged };
}

export const moorheadPermits: IngestSource = { id: SOURCE_ID, intervalHours: 24, run, retriesSkippedReports: true };
