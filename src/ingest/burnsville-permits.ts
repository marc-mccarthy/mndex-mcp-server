import { withCookieJar } from './cookie-jar.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, isBusinessName, normalizeAddress, normalizeName, usDateToIso } from './normalize.js';
import { readPdfText, type TextLine, textLines } from './pdf.js';
import { BadRecord, readEach, readOrRetry, type Skips } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'burnsville-permits';
export const REPORTS_PAGE = 'https://www.burnsvillemn.gov/1549/Permit-Reports';
// robots.txt: Crawl-delay: 10.
export const CRAWL_DELAY_MS = 10_000;
const CITY = 'Burnsville';
const COUNTY_FIPS = '27037';
// Six statements per permit keeps a batch at 900; each batch is one D1 query.
const CHUNK_ROWS = 150;
// Cells start up to this many points left of their column heading.
const SLACK = 2;
const RECORD = /^[A-Z]+-\d{2}-\d+$/;
const MONEY = /^[\d,]+\.\d{2}$/;
// The Contractor column sometimes says who did not hire one.
const NO_CONTRACTOR = /^(owner|n\/a\b.*)$/i;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const HEADER = ['Record #', 'Date Issued', 'Location', 'Construction Type', 'Description of Work', 'Contractor', 'Valuation'];
const FIELDS = ['record', 'issued', 'location', 'type', 'description', 'contractor', 'valuation'] as const;
export type ReportRow = Record<(typeof FIELDS)[number], string>;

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
  'valuation_cents',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface MonthReport {
  month: string;
  url: string;
}

// Months loaded in full; any other month on the page is read, so a report posted late is still picked up. `skipped`
// lists the months whose report could not be read.
export interface Cursor {
  loaded: string[];
  skipped?: string[];
  // A month cut short by the budget: its unreadable rows were counted on that read, so its reread does not count them.
  partial?: string;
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
  SELECT source_id, id, 'contractor', 'Contractor', ?2, ?3 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = 'contractor')`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'permit_contractor', 'permits', id, NULL, source_id, source_as_of, ?5 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = 'permit_contractor')`;

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function text(value: string): string | null {
  const trimmed = clean(value);
  return trimmed === '' ? null : trimmed;
}

// Links carry the month only in their text ("November 2026"); older ones have no file name. Other links are skipped.
export function reportLinks(html: string): MonthReport[] {
  const months = new Map<string, MonthReport>();
  for (const [, href, label] of html.matchAll(/<a\b[^>]*?\bhref="([^"]*\/DocumentCenter\/View\/\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const match = /^([a-z]+) (\d{4})$/i.exec(clean(label.replace(/<[^>]*>|&nbsp;/g, ' ')));
    const month = match === null ? -1 : MONTHS.indexOf(match[1].toLowerCase());
    if (match === null || month === -1) continue;
    const key = `${match[2]}-${String(month + 1).padStart(2, '0')}`;
    if (months.has(key)) throw new Error(`${SOURCE_ID}: the reports page has two reports for ${key}`);
    months.set(key, { month: key, url: new URL(href, REPORTS_PAGE).href });
  }
  return [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
}

// June 2024 cuts a heading short ("Constructio"), so a heading of five or more letters matches the start of a name.
function columnStarts(line: TextLine, url: string): number[] {
  return HEADER.map((name) => {
    const cell = line.cells.find((candidate) => {
      const text = clean(candidate.text);
      return text === name || (text.length >= 5 && name.startsWith(text));
    });
    if (cell === undefined) throw new BadRecord(`${SOURCE_ID}: ${url} has no "${name}" column`);
    return cell.x - SLACK;
  });
}

// Pieces of one cell (the valuation's "$", padding and amount) join with no space.
function byColumn(starts: number[], cells: TextLine['cells']): string[] {
  const values = starts.map(() => '');
  // Header columns run left to right, so a cell belongs to the last column it starts past.
  for (const cell of cells) values[Math.max(0, starts.filter((start) => cell.x >= start).length - 1)] += cell.text;
  return values.map(clean);
}

// The title and month come before the header, and later pages repeat them. Cells are bottom-aligned, so a wrapped
// cell's earlier lines (nothing in the Record # column) come above its permit's line.
export function parseReport(lines: TextLine[], url: string): ReportRow[] {
  const rows: string[][] = [];
  const headings = new Set<string>();
  let starts: number[] | null = null;
  let wrapped: string[][] = [];
  const outside = (values: string[]) =>
    new BadRecord(`${SOURCE_ID}: ${url} has a line "${clean(values.join(' '))}" outside every permit row`);
  for (const line of lines) {
    const text = clean(line.cells.map((cell) => cell.text).join(' '));
    if (clean(line.cells[0].text) === HEADER[0]) {
      starts = columnStarts(line, url);
      continue;
    }
    if (starts === null) headings.add(text);
    if (starts === null || headings.has(text)) continue;
    const values = byColumn(starts, line.cells);
    // The table's total: a valuation alone, under the last permit.
    if (values.slice(0, -1).every((value) => value === '')) continue;
    if (RECORD.test(values[0])) {
      rows.push(values.map((value, n) => clean([...wrapped.map((above) => above[n]), value].join(' '))));
      wrapped = [];
    } else if (values[0] === '') wrapped.push(values);
    else throw outside(values);
  }
  if (starts === null) throw new BadRecord(`${SOURCE_ID}: ${url} has no table header`);
  if (wrapped.length > 0) throw outside(wrapped[0]);
  return rows.map((values) => Object.fromEntries(FIELDS.map((field, n) => [field, values[n]])) as ReportRow);
}

// "$ 2,500,000.00"; "$ -" when no valuation was given.
function cents(value: string, record: string): number | null {
  const amount = clean(value.replace(/^\$/, ''));
  if (amount === '' || amount === '-') return null;
  if (!MONEY.test(amount)) throw new BadRecord(`${SOURCE_ID}: permit ${record} has valuation "${value}", not an amount`);
  return Math.round(Number(amount.replace(/,/g, '')) * 100);
}

// "12701 SHERIDAN AVE S, Unit 106": the street before the unit; every address is in Burnsville.
function addressNorm(address: string | null): string | null {
  const street = (address ?? '').split(',')[0].trim();
  // Without a house number a street name matches every parcel on it.
  return /^\d/.test(street) ? normalizeAddress(street, CITY) : null;
}

export function toPermit(row: ReportRow): PermitRow {
  const issued = usDateToIso(row.issued);
  if (issued === null) throw new BadRecord(`${SOURCE_ID}: permit ${row.record} has Date Issued "${row.issued}", not a date`);
  const address = text(row.location);
  const contractor = NO_CONTRACTOR.test(row.contractor) ? null : text(row.contractor);
  return {
    permit_number: row.record,
    agency_id: agencyId(`City of ${CITY}`),
    city_name: CITY,
    county_fips: COUNTY_FIPS,
    permit_type: 'Commercial Building',
    sub_type: text(row.type),
    description: text(row.description),
    status: 'issued',
    issued_on: issued,
    address,
    address_norm: addressNorm(address),
    valuation_cents: cents(row.valuation, row.record),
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

// A month is 30 to 60 KB; July 2025 is 15 MB over 26,215 pages and takes ~490 MB to parse, past a Worker's 128 MB.
export const MAX_REPORT_BYTES = 2_000_000;

function tooLarge(url: string, size: number): BadRecord {
  return new BadRecord(`${SOURCE_ID}: ${url} is ${size} bytes, more than the ${MAX_REPORT_BYTES} this loader reads`);
}

export async function readMonth(fetch: SourceFetch, report: MonthReport, holder: { skips?: Skips } = {}): Promise<PermitRow[]> {
  const response = await get(fetch, report.url);
  const declared = Number(response.headers.get('Content-Length') ?? 0);
  if (declared > MAX_REPORT_BYTES) {
    await response.body?.cancel();
    throw tooLarge(report.url, declared);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length > MAX_REPORT_BYTES) throw tooLarge(report.url, bytes.length);
  return readEach(holder, parseReport(textLines(await readPdfText(bytes)), report.url), toPermit);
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

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Each month is loaded once, oldest first, after its report appears; nothing is marked removed, since a month's
// report never lists another month's permits. A month cut short by the budget is read again on resume. The
// Document Center answers a first request with a cookie and a redirect to the same URL, so requests share a jar.
export function burnsvillePermitsSource(crawlDelayMs: number): IngestSource {
  async function run(context: IngestContext): Promise<IngestResult> {
    const cursor: Cursor = context.cursor === null ? { loaded: [] } : JSON.parse(context.cursor);
    let rowsChanged = 0;
    const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
    if (!hasBudget(context.budget)) return pause();
    const fetch = withCookieJar(context.fetch);
    const months = (await readReportsPage(fetch)).filter((report) => !cursor.loaded.includes(report.month));
    for (const report of months) {
      await sleep(crawlDelayMs);
      if (!hasBudget(context.budget)) return pause();
      // A month it cannot read is skipped and counted, and left unloaded so the next pass tries it again.
      const rowSkips = cursor.partial === report.month ? {} : context;
      const rows = await readOrRetry(context, cursor, report.month, () => readMonth(fetch, report, rowSkips));
      if (cursor.partial === report.month) delete cursor.partial;
      if (rows === undefined) continue;
      for (let start = 0; start < rows.length; start += CHUNK_ROWS) {
        if (!hasBudget(context.budget)) {
          cursor.partial = report.month;
          return pause();
        }
        rowsChanged += await writeChunk(context, rows.slice(start, start + CHUNK_ROWS));
      }
      cursor.loaded = [...cursor.loaded, report.month].sort();
    }
    return { done: true, cursor: JSON.stringify(cursor), rowsChanged };
  }
  return { id: SOURCE_ID, intervalHours: 24, run, retriesSkippedReports: true };
}

export const burnsvillePermits = burnsvillePermitsSource(CRAWL_DELAY_MS);
