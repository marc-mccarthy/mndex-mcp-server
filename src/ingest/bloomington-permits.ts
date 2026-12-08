import { contentHash, httpDateToIso, normalizeAddress, normalizeName } from './normalize.js';
import { BadRecord, readEach, readOrRetry, type Skips } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { excelSerialToIso, readFirstSheet } from './xlsx.js';

export const SOURCE_ID = 'bloomington-permits';
export const REPORTS_URL = 'https://www.bloomingtonmn.gov/bldg/permit-status-inspection-results-and-monthly-building-reports';
const CITY = 'Bloomington';
const COUNTY_FIPS = '27053';
// Three statements per permit keeps a batch at 300; each batch is one D1 query.
const CHUNK_ROWS = 100;
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

const HEADERS = {
  id: 'Permit Number',
  issued: 'Date Issued',
  tenant: 'Tenant Name',
  location: 'Location',
  description: 'Description',
  valuation: 'Total Valuation',
} as const;
type Field = keyof typeof HEADERS;
export type SheetRecord = Record<Field, string>;

const COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'description',
  'status',
  'issued_on',
  'address',
  'address_norm',
  'valuation_cents',
  'valuation_kind',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface Permit {
  row: PermitRow;
  tenant: string | null;
}

export interface ReportFile {
  url: string;
  month: string;
}

// `loaded` lists each loaded file's URL; `skipped` each file that could not be read; `pending` holds a load in progress.
interface Cursor {
  loaded: string[];
  skipped?: string[];
  pending?: { queue: ReportFile[]; row: number };
}

// A file never replaces a permit a newer file wrote, so a file read late cannot undo a later one; without a
// Last-Modified date on either side the later load wins.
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

const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (SELECT id FROM permits WHERE source_id = '${SOURCE_ID}'
  AND source_record_id = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL) AND ${notNewerThan('?3')})`;
const TENANT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm)
  SELECT source_id, id, 'tenant', 'Tenant Name', ?2, ?3 FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1
  AND content_hash = ?4 AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = 'tenant')`;

function text(value: string): string | null {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function number(value: string, field: Field, permitNumber: string): number | null {
  const raw = text(value);
  if (raw === null) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new BadRecord(`${SOURCE_ID}: ${permitNumber} has a non-numeric ${field} "${raw}"`);
  return parsed;
}

// "7506 W 111TH ST, BLOOMINGTON, MN 55438": the street, then the city second to last.
function addressNorm(address: string | null): string | null {
  if (address === null) return null;
  const parts = address.split(',').map((part) => part.trim());
  // Without a house number a street name matches every parcel on it.
  if (parts.length < 3 || !/^\d/.test(parts[0])) return null;
  return normalizeAddress(parts[0], parts[parts.length - 2]);
}

export function toPermit(record: SheetRecord): Permit {
  const permitNumber = text(record.id);
  if (permitNumber === null) throw new BadRecord(`${SOURCE_ID}: a permit has no Permit Number`);
  const issued = number(record.issued, 'issued', permitNumber);
  const valuation = number(record.valuation, 'valuation', permitNumber);
  const address = text(record.location);
  return {
    row: {
      permit_number: permitNumber,
      agency_id: 'city-bloomington',
      city_name: CITY,
      county_fips: COUNTY_FIPS,
      permit_type: 'Building',
      description: text(record.description),
      status: 'issued',
      issued_on: issued === null ? null : excelSerialToIso(issued),
      address,
      address_norm: addressNorm(address),
      valuation_cents: valuation === null ? null : Math.round(valuation * 100),
      valuation_kind: valuation === null ? null : 'city',
    },
    tenant: text(record.tenant),
  };
}

// The header is the first row in most files; some re-run reports start with an empty row.
export function sheetRecords(rows: string[][], url: string): SheetRecord[] {
  const headerAt = Math.max(
    0,
    rows.findIndex((row) => row.some((cell) => cell.trim() === HEADERS.id)),
  );
  const header = (rows[headerAt] ?? []).map((cell) => cell.trim());
  const columns = Object.fromEntries(
    Object.entries(HEADERS).map(([field, name]) => {
      const index = header.indexOf(name);
      if (index === -1) throw new BadRecord(`${SOURCE_ID}: ${url} has no "${name}" column`);
      return [field, index];
    }),
  ) as Record<Field, number>;
  return rows
    .slice(headerAt + 1)
    .map((row) => Object.fromEntries(Object.entries(columns).map(([field, index]) => [field, row[index] ?? ''])) as SheetRecord)
    .filter((record) => text(record.id) !== null);
}

// The report month from a name like `Building-Permits-Issued-November-2026.xlsx`; the last month and year named wins
// ("October 1 run of January 2021"). '' when the name has none, which sorts first.
export function reportMonth(url: string): string {
  const name = decodeURIComponent(url.split('/').pop() as string).toLowerCase();
  const matches = [...name.matchAll(new RegExp(`(${MONTHS.join('|')})[^a-z0-9]*(\\d{4})`, 'g'))];
  const last = matches.at(-1);
  return last === undefined ? '' : `${last[2]}-${String(MONTHS.indexOf(last[1]) + 1).padStart(2, '0')}`;
}

export function reportLinks(html: string): ReportFile[] {
  const urls = new Set(Array.from(html.matchAll(/href="([^"]+\.xlsx)"/gi), (match) => new URL(match[1], REPORTS_URL).href));
  return Array.from(urls, (url) => ({ url, month: reportMonth(url) }));
}

async function permitStatements(context: IngestContext, permit: Permit, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const id = permit.row.permit_number as string;
  const hash = await contentHash([...values, permit.tenant]);
  const statements = [
    db.prepare(CONTACTS_DELETE).bind(id, hash, asOf),
    db.prepare(UPSERT).bind(SOURCE_ID, id, now, asOf, hash, now, now, ...values),
  ];
  if (permit.tenant !== null) statements.push(db.prepare(TENANT_INSERT).bind(id, permit.tenant, normalizeName(permit.tenant), hash));
  return statements;
}

async function writeChunk(context: IngestContext, permits: Permit[], asOf: string | null): Promise<number> {
  const statements = await Promise.all(permits.map((permit) => permitStatements(context, permit, asOf)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

async function listReports(context: IngestContext): Promise<ReportFile[]> {
  const response = await context.fetch(REPORTS_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: the reports page answered HTTP ${response.status}`);
  const files = reportLinks(await response.text());
  if (files.length === 0) throw new Error(`${SOURCE_ID}: the reports page links no .xlsx files`);
  return files;
}

async function readReport(
  context: IngestContext,
  file: ReportFile,
  holder: { skips?: Skips },
): Promise<{ permits: Permit[]; asOf: string | null }> {
  const response = await context.fetch(file.url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${file.url} answered HTTP ${response.status}`);
  const rows = await readFirstSheet(new Uint8Array(await response.arrayBuffer()));
  return { permits: readEach(holder, sheetRecords(rows, file.url), toPermit), asOf: httpDateToIso(response.headers.get('last-modified')) };
}

// Oldest month first, so a permit listed again later keeps its newest row unless the earlier file is dated later
// (notNewerThan). Nothing is marked removed: each file holds one month's issued permits, not a full list.
export async function ingestBloomingtonPermits(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { loaded: [] } : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  if (cursor.pending === undefined) {
    const loaded = new Set(cursor.loaded);
    const queue = (await listReports(context))
      .filter((file) => !loaded.has(file.url))
      .sort((a, b) => a.month.localeCompare(b.month) || a.url.localeCompare(b.url));
    cursor.pending = { queue, row: 0 };
  }
  const pending = cursor.pending;
  while (pending.queue.length > 0) {
    if (!hasBudget(context.budget)) return pause();
    const file = pending.queue[0];
    // A file it cannot read is skipped and counted, and left unloaded so the next pass tries it again.
    // A file resumed mid-way was counted on its first read, so its unreadable rows are not counted again.
    const rowSkips = pending.row > 0 ? {} : context;
    const report = await readOrRetry(context, cursor, file.url, () => readReport(context, file, rowSkips));
    if (report !== undefined) {
      for (let start = pending.row; start < report.permits.length; start += CHUNK_ROWS) {
        if (!hasBudget(context.budget)) return pause();
        rowsChanged += await writeChunk(context, report.permits.slice(start, start + CHUNK_ROWS), report.asOf);
        pending.row = start + CHUNK_ROWS;
      }
      cursor.loaded.push(file.url);
    }
    pending.queue.shift();
    pending.row = 0;
  }
  return { done: true, cursor: JSON.stringify({ loaded: cursor.loaded, skipped: cursor.skipped }), rowsChanged };
}

export const bloomingtonPermits: IngestSource = {
  id: SOURCE_ID,
  intervalHours: 24,
  run: ingestBloomingtonPermits,
  retriesSkippedReports: true,
};
