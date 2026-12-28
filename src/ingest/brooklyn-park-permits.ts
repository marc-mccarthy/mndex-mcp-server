import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, isBusinessName, normalizeAddress, normalizeName, usDateToIso } from './normalize.js';
import { readPdfText, type TextLine, textLines } from './pdf.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'brooklyn-park-permits';
export const REPORTS_PAGE =
  'https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=building-permit-reports&_fields=id,modified_gmt,link,content';
const CITY = 'Brooklyn Park';
const COUNTY_FIPS = '27053';
// Six statements per permit keeps a batch at 900; each batch is one D1 query.
const CHUNK_ROWS = 150;
// Cells start up to this many points left of their column heading.
const SLACK = 2;
const PERMIT_NUMBER = /^\d{4}-\d{8}$/;
const MONEY = /^\$?([\d,]*\.\d{2})$/;
const EVENT_DATE = /^\d{1,2}\/\d{1,2}\/\d{4}$/;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'description',
  'status',
  'status_raw',
  'applied_on',
  'issued_on',
  'address',
  'address_norm',
  'valuation_cents',
  'fees_cents',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface MonthReports {
  month: string;
  valuation: string;
  event: string | null;
}

export interface ValuationRow {
  permitNumber: string;
  permitType: string | null;
  status: string;
  created: string;
  issuedTo: string;
  street: string;
  fees: string;
  value: string;
}

export interface IssuedEvent {
  issuedOn: string;
  comments: string;
}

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
  SELECT source_id, id, 'applicant', 'Issued To', ?2, ?3 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = 'applicant')`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'permit_applicant', 'permits', id, NULL, source_id, source_as_of, ?5 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = 'permit_applicant')`;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function decodeHtml(value: string): string {
  return value.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;/g, ' ');
}

function monthOf(label: string, href: string): string {
  const match = /^([a-z]+) (\d{4})$/i.exec(clean(decodeHtml(label)));
  const month = match === null ? -1 : MONTHS.indexOf(match[1].toLowerCase());
  if (match === null || month === -1) throw new Error(`${SOURCE_ID}: the report link ${href} is not labelled with a month`);
  return `${match[2]}-${String(month + 1).padStart(2, '0')}`;
}

// The reports page lists each month's valuation and event PDFs; file names vary, the link text names the month.
export function reportLinks(html: string): MonthReports[] {
  const months = new Map<string, { valuation?: string; event?: string }>();
  for (const link of html.matchAll(/<a\b[^>]*?\bhref="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = link[1];
    const kind = /valuation/i.test(href) ? 'valuation' : /event/i.test(href) ? 'event' : null;
    if (kind === null) continue;
    const month = monthOf(link[2], href);
    const reports = months.get(month) ?? {};
    if (reports[kind] !== undefined) throw new Error(`${SOURCE_ID}: the reports page has two ${kind} reports for ${month}`);
    reports[kind] = href;
    months.set(month, reports);
  }
  return [...months]
    .filter((entry): entry is [string, { valuation: string; event?: string }] => entry[1].valuation !== undefined)
    .map(([month, reports]) => ({ month, valuation: reports.valuation, event: reports.event ?? null }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

// Where each column starts, from the header line.
function columnStarts(line: TextLine, names: string[]): number[] {
  return names.map((name) => {
    const cell = line.cells.find((candidate) => clean(candidate.text) === name);
    if (cell === undefined) throw new Error(`${SOURCE_ID}: the report header has no "${name}" column`);
    return cell.x - SLACK;
  });
}

// Fragments of one cell (an address's ordinal suffix is its own string) join with no space.
function byColumn(starts: number[], cells: TextLine['cells']): string[] {
  const values = starts.map(() => '');
  // Header columns run left to right, so a cell belongs to the last column it starts past.
  for (const cell of cells) values[Math.max(0, starts.filter((start) => cell.x >= start).length - 1)] += cell.text;
  return values.map(clean);
}

// A wrapped cell's second line holds nothing left of its column.
function continues(line: TextLine, start: number): boolean {
  return line.cells.every((cell) => cell.x >= start);
}

const VALUATION_HEADER = ['Permit Number', 'Status', 'Created Date', 'Issued To', 'Service Address'];
const NUMBER = 0;
const STATUS = 1;
const CREATED = 2;
const ISSUED_TO = 3;
const ADDRESS = 4;
const TOTALS = /^(Totals|Average)$/;

function firstText(line: TextLine): string {
  return clean(line.cells[0].text);
}

export function parseValuation(lines: TextLine[], url: string): ValuationRow[] {
  const rows: ValuationRow[] = [];
  let starts: number[] = [];
  let permitType: string | null = null;
  let current: ValuationRow | null = null;
  let grandTotal: string | null = null;
  for (const line of lines) {
    const first = firstText(line);
    if (first === 'Permit Number') {
      starts = columnStarts(line, VALUATION_HEADER);
      current = null;
    } else if (first === 'Permit Type') {
      permitType = text(
        line.cells
          .slice(1)
          .map((cell) => cell.text)
          .join(' '),
      );
      current = null;
    } else if (PERMIT_NUMBER.test(first)) {
      if (starts.length === 0) throw new Error(`${SOURCE_ID}: ${url} lists permit ${first} before its header`);
      current = valuationRow(starts, line, permitType, url);
      rows.push(current);
    } else if (first === 'Grand Totals') {
      grandTotal = clean(line.cells[1]?.text ?? '') || 'no count';
      current = null;
    } else if (current !== null && !TOTALS.test(first) && continues(line, starts[ISSUED_TO])) {
      current.issuedTo = clean(`${current.issuedTo} ${byColumn(starts, line.cells)[ISSUED_TO]}`);
    } else current = null;
  }
  if (grandTotal !== String(rows.length))
    throw new Error(`${SOURCE_ID}: ${url} has ${rows.length} permits, its Grand Totals line says ${grandTotal ?? 'nothing'}`);
  return rows;
}

function valuationRow(starts: number[], line: TextLine, permitType: string | null, url: string): ValuationRow {
  const amounts = line.cells.slice(-3).map((cell) => clean(cell.text));
  const values = byColumn(starts, line.cells.slice(0, -3));
  if (!amounts.every((amount) => MONEY.test(amount)))
    throw new Error(`${SOURCE_ID}: ${url} row ${values[NUMBER]} does not end in fees, square footage and value`);
  return {
    permitNumber: values[NUMBER],
    permitType,
    status: values[STATUS],
    created: values[CREATED],
    issuedTo: values[ISSUED_TO],
    street: values[ADDRESS],
    fees: amounts[0],
    value: amounts[2],
  };
}

const EVENT_HEADER = ['Event Date', 'Permit Type', 'Permit/App Number', 'Address', 'User', 'Comments'];
const EVENT_NUMBER = 2;
const COMMENTS = 5;

// The "Permit Issued" events of a month; a permit issued twice keeps its first date.
export function parseEvents(lines: TextLine[], url: string): Map<string, IssuedEvent> {
  const events = new Map<string, IssuedEvent>();
  let starts: number[] = [];
  let eventType: string | null = null;
  let current: IssuedEvent | null = null;
  for (const line of lines) {
    const first = firstText(line);
    if (line.cells.some((cell) => clean(cell.text) === 'Permit/App Number')) {
      starts = columnStarts(line, EVENT_HEADER);
      current = null;
    } else if (first === 'Event Type') {
      eventType = clean(
        line.cells
          .slice(1)
          .map((cell) => cell.text)
          .join(' '),
      );
      current = null;
    } else if (EVENT_DATE.test(first)) {
      if (starts.length === 0) throw new Error(`${SOURCE_ID}: ${url} lists an event before its header`);
      current = null;
      if (eventType !== 'Permit Issued') continue;
      const values = byColumn(starts, line.cells);
      const issuedOn = usDateToIso(first) as string;
      const previous = events.get(values[EVENT_NUMBER]);
      current = { issuedOn, comments: values[COMMENTS] };
      if (previous === undefined || issuedOn < previous.issuedOn) events.set(values[EVENT_NUMBER], current);
    } else if (current !== null && continues(line, starts[COMMENTS])) {
      current.comments = clean(`${current.comments} ${line.cells.map((cell) => cell.text).join('')}`);
    } else current = null;
  }
  return events;
}

function cents(amount: string): number {
  return Math.round(Number((MONEY.exec(amount) as RegExpExecArray)[1].replace(/,/g, '')) * 100);
}

function text(value: string | null | undefined): string | null {
  const trimmed = clean(value ?? '');
  return trimmed === '' ? null : trimmed;
}

function status(raw: string): string {
  if (raw === 'Permit Issued') return 'issued';
  if (raw === 'Permit Complete') return 'finaled';
  return 'other';
}

export function toPermit(row: ValuationRow, event: IssuedEvent | undefined): PermitRow {
  const street = text(row.street);
  const issuedTo = text(row.issuedTo);
  return {
    permit_number: row.permitNumber,
    agency_id: agencyId(`City of ${CITY}`),
    city_name: CITY,
    county_fips: COUNTY_FIPS,
    permit_type: row.permitType,
    description: text(event?.comments),
    status: status(row.status),
    status_raw: text(row.status),
    applied_on: usDateToIso(row.created),
    issued_on: event?.issuedOn ?? null,
    address: street,
    // Without a house number a street name matches every parcel on it.
    address_norm: street !== null && /^\d/.test(street) ? normalizeAddress(street, CITY) : null,
    valuation_cents: cents(row.value),
    fees_cents: cents(row.fees),
    contractor_name: issuedTo,
    contractor_name_norm: normalizeName(issuedTo),
  };
}

async function get(fetch: SourceFetch, url: string): Promise<Response> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response;
}

export async function readReportsPage(fetch: SourceFetch): Promise<MonthReports[]> {
  const pages = (await (await get(fetch, REPORTS_PAGE)).json()) as { content?: { rendered?: string } }[];
  const html = pages[0]?.content?.rendered;
  if (html === undefined) throw new Error(`${SOURCE_ID}: ${REPORTS_PAGE} returned no page content`);
  return reportLinks(html);
}

async function readLines(fetch: SourceFetch, url: string): Promise<TextLine[]> {
  const bytes = new Uint8Array(await (await get(fetch, url)).arrayBuffer());
  return textLines(await readPdfText(bytes));
}

export async function readMonth(fetch: SourceFetch, reports: MonthReports): Promise<PermitRow[]> {
  const rows = parseValuation(await readLines(fetch, reports.valuation), reports.valuation);
  const events =
    reports.event === null ? new Map<string, IssuedEvent>() : parseEvents(await readLines(fetch, reports.event), reports.event);
  return rows.map((row) => toPermit(row, events.get(row.permitNumber)));
}

async function permitStatements(context: IngestContext, row: PermitRow): Promise<D1PreparedStatement[]> {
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
    statements.push(db.prepare(CONTACT_INSERT).bind(id, name, norm));
    statements.push(db.prepare(PEOPLE_INSERT).bind(id, name, norm, isBusinessName(name) ? 'business' : 'unknown', now));
  }
  return statements;
}

async function writeChunk(context: IngestContext, rows: PermitRow[]): Promise<number> {
  const statements = await Promise.all(rows.map((row) => permitStatements(context, row)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

// Each month is read once, after its valuation report appears; nothing is marked removed, since a month's report
// never lists another month's permits. A month cut short by the budget is read again on resume.
export async function ingestBrooklynParkPermits(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { loaded: [] } : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  if (!hasBudget(context.budget)) return pause();
  const months = (await readReportsPage(context.fetch)).filter((reports) => !cursor.loaded.includes(reports.month));
  for (const reports of months) {
    if (!hasBudget(context.budget)) return pause();
    const rows = await readMonth(context.fetch, reports);
    for (let start = 0; start < rows.length; start += CHUNK_ROWS) {
      if (!hasBudget(context.budget)) return pause();
      rowsChanged += await writeChunk(context, rows.slice(start, start + CHUNK_ROWS));
    }
    // A month whose event report is not up yet is read again until it is, to fill issue dates and scope.
    if (reports.event !== null) cursor.loaded = [...cursor.loaded, reports.month].sort();
  }
  return { done: true, cursor: JSON.stringify(cursor), rowsChanged };
}

export const brooklynParkPermits: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestBrooklynParkPermits };
