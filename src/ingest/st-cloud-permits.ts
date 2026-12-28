import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, isBusinessName, normalizeAddress, normalizeName, usDateToIso } from './normalize.js';
import { readPdfText, type TextItem } from './pdf.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'st-cloud-permits';
export const REPORTS_PAGE = 'https://www.ci.stcloud.mn.us/812/Building-Permit-Reports';
const ORIGIN = 'https://www.ci.stcloud.mn.us';
// robots.txt asks for 10 seconds between requests.
export const CRAWL_DELAY_MS = 10_000;
// The page lists reports back to 2018, but layouts before 2026 vary by hand (merged and misspelled headings).
export const FIRST_MONTH = '2026-01';
const CITY = 'St. Cloud';
// Six statements per permit keeps a batch at 900; each batch is one D1 query.
const CHUNK_ROWS = 150;
// Pieces of one line sit at the same y to well under this.
const TOLERANCE = 0.3;
// How far a cell's middle may sit from its row's line, in points; a 36-line description drifts 0.7.
const OFF_CENTER = 2;
// Header names stack on up to two lines around the Permit Type heading's line.
const HEADER_SPAN = 8;
const LINK = /\bhref="(?:https?:\/\/(?:www\.)?ci\.stcloud\.mn\.us)?\/DocumentCenter\/View\/(\d+)\/([A-Za-z]+)-(\d{4})"/g;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const STAMP = /^\d{1,2}\/\d{1,2}\/\d{4} \d{1,2}:\d{2}:\d{2} [AP]M$/;
const PERMIT_NUMBER = /^[A-Z]+\d{2}-\d+$/;
const MONEY = /^\$ ?([\d,]*\.\d{2})$/;
const DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
// Dates, amounts and "#" fills, one space apart.
const OVERFLOW = /^(?:#+|\$ ?[\d,.]+|[\d/.,]+)(?: (?:#+|\$ ?[\d,.]+|[\d/.,]+))+$/;

type Column =
  | 'number'
  | 'address'
  | 'permitType'
  | 'projectType'
  | 'scope'
  | 'description'
  | 'contractor'
  | 'applied'
  | 'issued'
  | 'valuation'
  | 'origin';

// Column headings with spaces removed and lowercased: a heading may wrap, or carry a stray space ("Permi t Type").
// Some tables keep the permit system's export names (RECORD ID, ADDR FULL LINE#, DATE OPENED, DATE STATUS); a
// moving permit's site is where the building goes.
const HEADERS: Record<string, Column> = {
  permitnumber: 'number',
  recordid: 'number',
  siteaddress: 'address',
  'addrfullline#': 'address',
  'to-proposedlocationofbuilding': 'address',
  'from-presentlocationofbuilding': 'origin',
  permittype: 'permitType',
  recordtype: 'permitType',
  projecttype: 'projectType',
  projecttypes: 'projectType',
  classificationofbuilding: 'projectType',
  projectscope: 'scope',
  pooltype: 'scope',
  permitdescription: 'description',
  description: 'description',
  businessname: 'contractor',
  contractorname: 'contractor',
  applieddate: 'applied',
  dateopened: 'applied',
  issueddate: 'issued',
  datestatus: 'issued',
  projectvaluation: 'valuation',
};
const REQUIRED: Column[] = ['number', 'address', 'permitType', 'contractor', 'issued'];
// Lines of one heading overlap across; neighbouring headings can sit 3.4 points apart.
const HEADER_GAP = 0;

const COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'permit_type',
  'sub_type',
  'work_type',
  'description',
  'status',
  'applied_on',
  'issued_on',
  'address',
  'address_norm',
  'valuation_cents',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface MonthReport {
  month: string;
  url: string;
}

export type ReportRow = Record<Column, string> & { contractorLabel: string };

// Months loaded in full; any other month on the page is read, so a report posted late is still picked up.
export interface Cursor {
  loaded: string[];
}

const UPSERT =
  recordUpsert(`INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN permits.content_hash = excluded.content_hash THEN permits.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

const STALE = `SELECT id FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND content_hash <> ?2`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (${STALE})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (${STALE})`;
const THIS_PERMIT = `FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm)
  SELECT source_id, id, 'contractor', ?2, ?3, ?4 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = 'contractor')`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'permit_contractor', 'permits', id, NULL, source_id, source_as_of, ?5 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = 'permit_contractor')`;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function monthOf(word: string, year: string, href: string): string {
  const name = word.toLowerCase();
  const month = name.length < 3 ? -1 : MONTHS.findIndex((candidate) => candidate.startsWith(name));
  if (month === -1) throw new Error(`${SOURCE_ID}: the report link ${href} does not name a month`);
  return `${year}-${String(month + 1).padStart(2, '0')}`;
}

// Monthly reports link as /DocumentCenter/View/<id>/<Month>-<year> ("Sept-2024" too); Year-End reports are skipped.
export function reportLinks(html: string): MonthReport[] {
  const months = new Map<string, MonthReport>();
  for (const [, id, word, year] of html.matchAll(LINK)) {
    const url = `${ORIGIN}/DocumentCenter/View/${id}/${word}-${year}`;
    const month = monthOf(word, year, url);
    const seen = months.get(month);
    if (seen !== undefined && !seen.url.startsWith(`${ORIGIN}/DocumentCenter/View/${id}/`))
      throw new Error(`${SOURCE_ID}: the reports page has two reports for ${month}`);
    months.set(month, { month, url });
  }
  return [...months.values()].filter((report) => report.month >= FIRST_MONTH).sort((a, b) => a.month.localeCompare(b.month));
}

function center(item: TextItem, where: string): number {
  if (item.width === undefined) throw new Error(`${where} draws "${item.text}" in a font with no glyph widths`);
  return item.x + item.width / 2;
}

function grandTotal(items: TextItem[], url: string): { page: number; count: number } {
  const label = items.find((item) => clean(item.text) === 'GRAND TOTAL');
  if (label === undefined) throw new Error(`${SOURCE_ID}: ${url} has no GRAND TOTAL line`);
  const count = items
    .filter((item) => item.page === label.page && Math.abs(item.y - label.y) <= HEADER_SPAN && item.x > label.x)
    .map((item) => clean(item.text))
    .find((text) => /^\d+$/.test(text));
  if (count === undefined) throw new Error(`${SOURCE_ID}: ${url} has no permit count on its GRAND TOTAL line`);
  return { page: label.page, count: Number(count) };
}

// The print stamp and page number at the foot of each page.
function withoutFooter(items: TextItem[]): TextItem[] {
  const stamp = items.find((item) => STAMP.test(clean(item.text)));
  return stamp === undefined ? items : items.filter((item) => Math.abs(item.y - stamp.y) > TOLERANCE);
}

interface Header {
  columns: Map<Column, number>;
  contractorLabel: string;
}

function compact(value: string): string {
  return value.replace(/\s+/g, '').toLowerCase();
}

// Some tables draw two headings as one string ("Project Type Project Scope"); its width is shared out by character
// count, close enough to tell the two columns apart.
function headings(label: string, left: number, right: number): { label: string; center: number }[] {
  const words = label.split(' ');
  for (let split = 1; split < words.length; split++) {
    const first = words.slice(0, split).join(' ');
    const second = words.slice(split).join(' ');
    if (HEADERS[compact(first)] === undefined || HEADERS[compact(second)] === undefined) continue;
    const perChar = (right - left) / label.length;
    return [
      { label: first, center: left + (perChar * first.length) / 2 },
      { label: second, center: right - (perChar * second.length) / 2 },
    ];
  }
  return [{ label, center: (left + right) / 2 }];
}

// Header pieces that overlap across form one heading, centered over its column.
function readHeader(items: TextItem[], url: string): Header {
  const groups: { items: TextItem[]; left: number; right: number }[] = [];
  for (const item of [...items].sort((a, b) => a.x - b.x)) {
    const right = 2 * center(item, `${SOURCE_ID}: ${url}`) - item.x;
    const last = groups[groups.length - 1];
    if (last !== undefined && item.x <= last.right + HEADER_GAP) {
      last.items.push(item);
      last.right = Math.max(last.right, right);
    } else groups.push({ items: [item], left: item.x, right });
  }
  const header: Header = { columns: new Map(), contractorLabel: '' };
  for (const group of groups) {
    const label = clean(
      group.items
        .sort((a, b) => b.y - a.y)
        .map((item) => item.text)
        .join(' '),
    );
    for (const heading of headings(label, group.left, group.right)) {
      const column = HEADERS[compact(heading.label)];
      if (column === undefined) throw new Error(`${SOURCE_ID}: ${url} has an unknown column "${heading.label}"`);
      header.columns.set(column, heading.center);
      if (column === 'contractor') header.contractorLabel = heading.label;
    }
  }
  const missing = REQUIRED.find((column) => !header.columns.has(column));
  if (missing !== undefined) throw new Error(`${SOURCE_ID}: ${url} has a table header with no ${missing} column`);
  return header;
}

function nearestColumn(columns: Map<Column, number>, x: number): Column {
  let best: Column = 'number';
  for (const [column, columnX] of columns) if (Math.abs(x - columnX) < Math.abs(x - (columns.get(best) as number))) best = column;
  return best;
}

// One line's pieces join with no space (a split string), wrapped lines with one, except at a slash
// ("Roofing/Siding/" then "Windows/Doors").
function cellText(lines: TextItem[]): string {
  let text = '';
  lines.forEach((item, n) => {
    const wrapped = n > 0 && lines[n - 1].y - item.y > TOLERANCE;
    text = wrapped ? `${text.trimEnd()}\n${item.text.trimStart()}` : text + item.text;
  });
  return clean(text.replace(/\/\n|\n\//g, '/'));
}

// A cell is centered on its row's line, so its top and bottom lines sit the same distance above and below it; its
// last line is the one that best balances the top. Line spacing rounds, so a tall cell drifts up to OFF_CENTER.
function cellsByRow(items: TextItem[], rowYs: number[], where: string): string[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  let next = 0;
  const cells = rowYs.map((rowY) => {
    if (next >= sorted.length || sorted[next].y < rowY - TOLERANCE) return '';
    const top = sorted[next].y;
    const offCenter = (index: number) => Math.abs(top + sorted[index].y - 2 * rowY);
    let last = next;
    for (let index = next; index < sorted.length && sorted[index].y >= 2 * rowY - top - 2 * OFF_CENTER; index++) {
      if (offCenter(index) <= offCenter(last)) last = index;
    }
    if (offCenter(last) > 2 * OFF_CENTER) throw new Error(`${where}: "${clean(sorted[last].text)}" is not centered on a permit row`);
    const lines = sorted.slice(next, last + 1);
    next = last + 1;
    return cellText(lines);
  });
  if (next < sorted.length) throw new Error(`${where}: "${clean(sorted[next].text)}" is outside every permit row`);
  return cells;
}

// A spreadsheet fills a cell too narrow for its value with "#", and may draw that cell in one string with the cell
// before it ("6/8/2026 ####### ##########"); each piece gets its share of the width by character count.
function splitOverflow(item: TextItem, where: string): TextItem[] {
  const text = clean(item.text);
  if (!text.includes('###') || !OVERFLOW.test(text)) return [item];
  const perChar = (center(item, where) - item.x) / (item.text.length / 2);
  const pieces: TextItem[] = [];
  for (const match of item.text.matchAll(/\$\s*[\d,.]+|\S+/g)) {
    pieces.push({ ...item, x: item.x + perChar * match.index, width: perChar * match[0].length, text: match[0] });
  }
  return pieces;
}

function pageRows(items: TextItem[], columns: Map<Column, number>, contractorLabel: string, where: string): ReportRow[] {
  const byColumn = new Map<Column, TextItem[]>([...columns.keys()].map((column) => [column, []]));
  for (const item of items.flatMap((piece) => splitOverflow(piece, where))) {
    byColumn.get(nearestColumn(columns, center(item, where)))?.push(item);
  }
  const numbers = (byColumn.get('number') as TextItem[]).sort((a, b) => b.y - a.y);
  for (const item of numbers) {
    if (!PERMIT_NUMBER.test(clean(item.text))) throw new Error(`${where}: "${clean(item.text)}" is not a permit number`);
  }
  const rowYs = numbers.map((item) => item.y);
  const cells = new Map([...byColumn].map(([column, columnItems]) => [column, cellsByRow(columnItems, rowYs, where)]));
  const value = (column: Column, row: number) => cells.get(column)?.[row] ?? '';
  return numbers.map((item, row) => ({
    number: clean(item.text),
    address: value('address', row),
    permitType: value('permitType', row),
    projectType: value('projectType', row),
    scope: value('scope', row),
    description: value('description', row),
    contractor: value('contractor', row),
    applied: value('applied', row),
    issued: value('issued', row),
    valuation: value('valuation', row),
    origin: value('origin', row),
    contractorLabel,
  }));
}

// The detail tables after the summary pages: each starts with a title and a header; a table that runs past a page
// goes on with no header. Every permit number printed there must become a row. The tables can list fewer permits
// than the summary counts (April 2026 has no Commercial Building table), never more.
export function parseReport(items: TextItem[], url: string): ReportRow[] {
  const total = grandTotal(items, url);
  const detail = items.filter((item) => item.page > total.page);
  const pages = [...new Set(detail.map((item) => item.page))].sort((a, b) => a - b);
  const rows: ReportRow[] = [];
  let header: Header | null = null;
  for (const page of pages) {
    const where = `${SOURCE_ID}: ${url} page ${page}`;
    let body = withoutFooter(detail.filter((item) => item.page === page));
    const anchor = body.find((item) => HEADERS[compact(item.text)] === 'permitType');
    if (anchor !== undefined) {
      header = readHeader(
        body.filter((item) => Math.abs(item.y - anchor.y) <= HEADER_SPAN),
        url,
      );
      // Above the header is only the table's title, which the Permit Type column repeats.
      body = body.filter((item) => item.y < anchor.y - HEADER_SPAN);
    }
    if (body.length === 0) continue;
    if (header === null) throw new Error(`${where} lists permits before a table header`);
    rows.push(...pageRows(body, header.columns, header.contractorLabel, where));
  }
  const printed = detail.filter((item) => PERMIT_NUMBER.test(clean(item.text))).length;
  if (rows.length !== printed) throw new Error(`${SOURCE_ID}: ${url} prints ${printed} permit numbers but ${rows.length} rows were read`);
  if (rows.length > total.count) throw new Error(`${SOURCE_ID}: ${url} lists ${rows.length} permits, its GRAND TOTAL says ${total.count}`);
  return rows;
}

function text(value: string): string | null {
  const trimmed = clean(value);
  return trimmed === '' ? null : trimmed;
}

function lost(value: string): boolean {
  return /^#+$/.test(value);
}

function date(value: string, field: string, permit: string): string | null {
  if (value === '' || lost(value)) return null;
  if (!DATE.test(value)) throw new Error(`${SOURCE_ID}: permit ${permit} has ${field} "${value}", not a date`);
  return usDateToIso(value);
}

// A spreadsheet prints "$ -" for zero.
function cents(value: string, permit: string): number | null {
  if (value === '' || lost(value)) return null;
  if (/^\$ ?-$/.test(value)) return 0;
  const match = MONEY.exec(value);
  if (match === null) throw new Error(`${SOURCE_ID}: permit ${permit} has valuation "${value}", not an amount`);
  return Math.round(Number(match[1].replace(/,/g, '')) * 100);
}

// "1026 4 ST SE, #202, ST CLOUD, MN 56304": the street, then the city second to last; a bare street is in St. Cloud.
function addressNorm(address: string | null): string | null {
  const parts = (address ?? '').split(',').map((part) => part.trim());
  // Without a house number a street name matches every parcel on it.
  if (!/^\d/.test(parts[0])) return null;
  return normalizeAddress(parts[0], parts.length < 3 ? 'ST CLOUD' : parts[parts.length - 2]);
}

export function toPermit(row: ReportRow): PermitRow {
  const issued = date(row.issued, 'Issued Date', row.number);
  if (row.issued === '') throw new Error(`${SOURCE_ID}: permit ${row.number} has no Issued Date`);
  const address = text(row.address);
  const contractor = text(row.contractor);
  return {
    permit_number: row.number,
    agency_id: agencyId(`City of ${CITY}`),
    city_name: CITY,
    permit_type: text(row.permitType),
    sub_type: text(row.projectType),
    work_type: text(row.scope),
    description: text(row.description) ?? (row.origin === '' ? null : `Moved from ${row.origin}`),
    status: 'issued',
    applied_on: date(row.applied, 'Applied Date', row.number),
    issued_on: issued,
    address,
    address_norm: addressNorm(address),
    valuation_cents: cents(row.valuation, row.number),
    contractor_name: contractor,
    contractor_name_norm: normalizeName(contractor),
  };
}

async function get(fetch: SourceFetch, url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response;
}

export async function readReportsPage(fetch: SourceFetch): Promise<MonthReport[]> {
  return reportLinks(await (await get(fetch, REPORTS_PAGE)).text());
}

// Each permit with its report's contractor column heading, kept as the contact's role_raw.
export interface MonthPermit {
  row: PermitRow;
  label: string;
}

export async function readMonth(fetch: SourceFetch, report: MonthReport): Promise<MonthPermit[]> {
  const bytes = new Uint8Array(await (await get(fetch, report.url)).arrayBuffer());
  return parseReport(await readPdfText(bytes), report.url).map((row) => ({ row: toPermit(row), label: row.contractorLabel }));
}

async function permitStatements(context: IngestContext, { row, label }: MonthPermit): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => row[column]);
  const hash = await contentHash(values);
  const id = row.permit_number as string;
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    db.prepare(CONTACTS_DELETE).bind(id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, id, now, now, hash, now, now, ...values),
  ];
  const name = row.contractor_name as string | null;
  const norm = row.contractor_name_norm as string | null;
  if (name !== null && norm !== null) {
    statements.push(db.prepare(CONTACT_INSERT).bind(id, label, name, norm));
    statements.push(db.prepare(PEOPLE_INSERT).bind(id, name, norm, isBusinessName(name) ? 'business' : 'unknown', now));
  }
  return statements;
}

async function writeChunk(context: IngestContext, permits: MonthPermit[]): Promise<number> {
  const statements = await Promise.all(permits.map((permit) => permitStatements(context, permit)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Each month is read once, oldest first, after its report appears; nothing is marked removed, since a month's
// report never lists another month's permits. A month cut short by the budget is read again on resume.
export function stCloudPermitsSource(crawlDelayMs: number): IngestSource {
  async function run(context: IngestContext): Promise<IngestResult> {
    const cursor: Cursor = context.cursor === null ? { loaded: [] } : JSON.parse(context.cursor);
    let rowsChanged = 0;
    const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
    if (!hasBudget(context.budget)) return pause();
    const months = (await readReportsPage(context.fetch)).filter((report) => !cursor.loaded.includes(report.month));
    for (const report of months) {
      await sleep(crawlDelayMs);
      if (!hasBudget(context.budget)) return pause();
      const permits = await readMonth(context.fetch, report);
      for (let start = 0; start < permits.length; start += CHUNK_ROWS) {
        if (!hasBudget(context.budget)) return pause();
        rowsChanged += await writeChunk(context, permits.slice(start, start + CHUNK_ROWS));
      }
      cursor.loaded = [...cursor.loaded, report.month].sort();
    }
    return { done: true, cursor: JSON.stringify(cursor), rowsChanged };
  }
  return { id: SOURCE_ID, intervalHours: 24, run };
}

export const stCloudPermits = stCloudPermitsSource(CRAWL_DELAY_MS);
