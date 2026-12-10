import { contentHash, isBusinessName, normalizeAddress, normalizeName, usDateToIso } from './normalize.js';
import { BadRecord, readEach, readOrRetry, type Skips } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { excelSerialToIso, readFirstSheet } from './xlsx.js';

export const SOURCE_ID = 'rochester-permits';
export const WEBLINK = 'https://lf.rochestermn.gov/WebLink';
export const ROOT_FOLDER_ID = 3001428;
const REPO = 'ROCHESTER';
const CITY = 'Rochester';
const COUNTY_FIPS = '27109';
// The xls files before 2018 are BIFF, which this reader cannot open.
const FIRST_YEAR = 2018;
const LISTING_PAGE = 100;
const DOCUMENT_TYPE = -2;
const SPREADSHEET_NAME = /^\d{4}\.\d{2} Detail Report Spreadsheet$/;
// Seven statements per permit keeps a batch at 700; each batch is one D1 query.
const CHUNK_ROWS = 100;

// Every header name the 2018 to 2026 spreadsheets use (read from all of them on 2026-12-07), matched in any case:
// the city renames, misspells and re-cases them from month to month (2021.01 calls the issue date "EP FILTER").
const HEADERS = {
  type: ['Permit Type', 'Type of Permit', 'Type of Permt', 'Sub Type Level'],
  category: ['Category', 'Category Level'],
  alteration: ['Alteration Description'],
  addition: ['Addition Description'],
  id: ['Permit ID', 'Permit #', 'Permit', 'Permit#', 'Alt ID'],
  issued: ['Date of Issue', 'Issue Date', 'EP FILTER'],
  address: ['Address', 'Address Info'],
  valuation: ['Valuation', 'EP VAL CON'],
  description: ['Work Description'],
  contractor: ['Contractor', 'Construction', 'Lic Prof'],
  owner: ['Owner'],
} as const;
type Field = keyof typeof HEADERS;
export type SheetRecord = Record<Field, string>;

const COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'sub_type',
  'work_type',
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

interface Party {
  name: string;
  address: string | null;
}

export interface Permit {
  row: PermitRow;
  contractor: Party | null;
  owner: Party | null;
}

interface SheetFile {
  entryId: number;
  name: string;
  modified: string;
  asOf: string;
}

// `loaded` maps each loaded file's entry id to its modified time; `skipped` lists the entry id of each file that could
// not be read; `pending` holds a load in progress.
interface Cursor {
  loaded: Record<string, string>;
  skipped?: string[];
  pending?: { queue: SheetFile[]; row: number };
}

// A file never replaces a permit a file modified later wrote, so a file read late cannot undo a newer one.
const notNewerThan = (asOf: string) => `(${asOf} IS NULL OR permits.source_as_of IS NULL OR permits.source_as_of <= ${asOf})`;

interface ListingEntry {
  name: string;
  entryId: number;
  type: number;
  extension: string | null;
  data: unknown[];
}

interface Listing {
  data?: { results?: ListingEntry[]; totalEntries?: number; failed?: boolean; errMsg?: string | null };
}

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

const STALE = `SELECT id FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL)
  AND ${notNewerThan('?3')}`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (${STALE})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (${STALE})`;
const THIS_PERMIT = `FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm, address)
  SELECT source_id, id, ?2, ?3, ?4, ?5, ?6 ${THIS_PERMIT} AND content_hash = ?7
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = ?2)`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'permits', id, NULL, source_id, source_as_of, ?6 ${THIS_PERMIT} AND content_hash = ?7
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = ?5)`;

function text(value: string): string | null {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function lines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => text(line))
    .filter((line): line is string => line !== null);
}

function number(value: string, field: Field, permitNumber: string): number | null {
  const raw = text(value);
  if (raw === null) return null;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) throw new BadRecord(`${SOURCE_ID}: ${permitNumber} has a non-numeric ${field} "${raw}"`);
  return parsed;
}

// An owner-pulled permit shows OWNER as the contractor; an owner of `*` means none was entered.
function party(value: string, placeholder: RegExp): Party | null {
  const [name, ...rest] = lines(value);
  if (name === undefined || placeholder.test(name)) return null;
  return { name, address: rest.length === 0 ? null : rest.join(', ') };
}

const QUADRANTS = new Set(['NW', 'NE', 'SW', 'SE', 'N', 'S', 'E', 'W']);

// "1821 SW RESTORATION RD, ROCHESTER, MN 55902": parcels write the quadrant last ("1821 RESTORATION RD SW").
function addressNorm(address: string | null): string | null {
  if (address === null) return null;
  const parts = address.split(',').map((part) => part.trim());
  // Without a house number a street name matches every parcel on it.
  if (parts.length < 3 || !/^\d/.test(parts[0])) return null;
  const words = parts[0].split(/\s+/);
  if (words.length > 2 && QUADRANTS.has(words[1])) words.push(...words.splice(1, 1));
  return normalizeAddress(words.join(' '), parts[parts.length - 2]);
}

export function toPermit(record: SheetRecord): Permit {
  const permitNumber = text(record.id);
  if (permitNumber === null) throw new BadRecord(`${SOURCE_ID}: a permit has no Permit ID`);
  const issued = number(record.issued, 'issued', permitNumber);
  const valuation = number(record.valuation, 'valuation', permitNumber);
  const address = text(record.address);
  const contractor = party(record.contractor, /^OWNER$/i);
  return {
    row: {
      permit_number: permitNumber,
      agency_id: 'city-rochester',
      city_name: CITY,
      county_fips: COUNTY_FIPS,
      permit_type: text(record.type),
      sub_type: text(record.category),
      work_type: text(record.alteration) ?? text(record.addition),
      description: text(record.description),
      status: 'issued',
      issued_on: issued === null ? null : excelSerialToIso(issued),
      address,
      address_norm: addressNorm(address),
      valuation_cents: valuation === null ? null : Math.round(valuation * 100),
      contractor_name: contractor?.name ?? null,
      contractor_name_norm: normalizeName(contractor?.name ?? null),
    },
    contractor,
    owner: party(record.owner, /^\*+$/),
  };
}

// By header text, wherever the header row starts.
export function sheetRecords(rows: string[][], fileName: string): SheetRecord[] {
  const key = (cell: string) => cell.trim().toLowerCase();
  const matches = (names: readonly string[]) => (cell: string) => names.some((name) => key(name) === key(cell));
  const headerAt = rows.findIndex((row) => row.some(matches(HEADERS.id)));
  if (headerAt === -1) throw new BadRecord(`${SOURCE_ID}: ${fileName} has no Permit ID header row`);
  const header = rows[headerAt];
  const columns = Object.fromEntries(
    Object.entries(HEADERS).map(([field, names]) => {
      const index = header.findIndex(matches(names));
      if (index === -1) throw new BadRecord(`${SOURCE_ID}: ${fileName} has no "${names[0]}" column`);
      return [field, index];
    }),
  ) as Record<Field, number>;
  return rows
    .slice(headerAt + 1)
    .map((row) => Object.fromEntries(Object.entries(columns).map(([field, index]) => [field, row[index] ?? ''])) as SheetRecord)
    .filter((record) => text(record.id) !== null);
}

async function permitStatements(context: IngestContext, permit: Permit, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const id = permit.row.permit_number as string;
  const hash = await contentHash([
    ...values,
    permit.contractor?.address ?? null,
    permit.owner?.name ?? null,
    permit.owner?.address ?? null,
  ]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash, asOf),
    db.prepare(CONTACTS_DELETE).bind(id, hash, asOf),
    db.prepare(UPSERT).bind(SOURCE_ID, id, now, asOf, hash, now, now, ...values),
  ];
  const contacts: [Party | null, 'contractor' | 'owner', string, string][] = [
    [permit.contractor, 'contractor', 'Contractor', 'permit_contractor'],
    [permit.owner, 'owner', 'Owner', 'permit_owner'],
  ];
  for (const [contact, role, roleRaw, peopleRole] of contacts) {
    if (contact === null) continue;
    const norm = normalizeName(contact.name);
    statements.push(db.prepare(CONTACT_INSERT).bind(id, role, roleRaw, contact.name, norm, contact.address, hash));
    if (norm !== null) {
      const kind = isBusinessName(contact.name) ? 'business' : 'unknown';
      statements.push(db.prepare(PEOPLE_INSERT).bind(id, contact.name, norm, kind, peopleRole, now, hash));
    }
  }
  return statements;
}

async function writeChunk(context: IngestContext, permits: Permit[], asOf: string | null): Promise<number> {
  const statements = await Promise.all(permits.map((permit) => permitStatements(context, permit, asOf)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

async function listFolder(context: IngestContext, folderId: number): Promise<ListingEntry[]> {
  const entries: ListingEntry[] = [];
  for (let start = 0; ; start += LISTING_PAGE) {
    const response = await context.fetch(`${WEBLINK}/FolderListingService.aspx/GetFolderListing2`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        repoName: REPO,
        folderId,
        getNewListing: true,
        start,
        end: start + LISTING_PAGE,
        sortColumn: '',
        sortAscending: true,
      }),
    });
    if (!response.ok) throw new Error(`${SOURCE_ID}: folder ${folderId} listing answered HTTP ${response.status}`);
    const listing = ((await response.json()) as Listing).data;
    if (listing === undefined || listing.failed === true || !Array.isArray(listing.results))
      throw new Error(`${SOURCE_ID}: folder ${folderId} listing failed: ${listing?.errMsg ?? 'no results'}`);
    entries.push(...listing.results);
    if (listing.results.length === 0 || entries.length >= Number(listing.totalEntries)) return entries;
  }
}

const isYearFolder = (entry: ListingEntry) =>
  entry.type !== DOCUMENT_TYPE && /^\d{4}$/.test(entry.name) && Number(entry.name) >= FIRST_YEAR;

// The current year sits under the root, earlier years (and the current year's first months) under *Archive.
async function listSpreadsheets(context: IngestContext): Promise<SheetFile[]> {
  const root = await listFolder(context, ROOT_FOLDER_ID);
  const archive = root.find((entry) => entry.type !== DOCUMENT_TYPE && entry.name === '*Archive');
  if (archive === undefined) throw new Error(`${SOURCE_ID}: the reports folder has no *Archive folder`);
  const years = [...root, ...(await listFolder(context, archive.entryId))].filter(isYearFolder);
  const files: SheetFile[] = [];
  for (const year of years) {
    for (const entry of await listFolder(context, year.entryId)) {
      if (entry.type !== DOCUMENT_TYPE || entry.extension !== 'xlsx' || !SPREADSHEET_NAME.test(entry.name)) continue;
      const modified = entry.data[9];
      const asOf = typeof modified === 'string' ? usDateToIso(modified.split(' ')[0]) : null;
      if (asOf === null) throw new Error(`${SOURCE_ID}: ${entry.name} has no modified date (got ${JSON.stringify(modified)})`);
      files.push({ entryId: entry.entryId, name: entry.name, modified: modified as string, asOf });
    }
  }
  return files;
}

async function readSpreadsheet(context: IngestContext, file: SheetFile, holder: { skips?: Skips }): Promise<Permit[]> {
  const response = await context.fetch(`${WEBLINK}/ElectronicFile.aspx?docid=${file.entryId}&dbid=0&repo=${REPO}`);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${file.name} answered HTTP ${response.status}`);
  const rows = await readFirstSheet(new Uint8Array(await response.arrayBuffer()));
  return readEach(holder, sheetRecords(rows, file.name), toPermit);
}

// Oldest month first, so a permit listed again later keeps its newest row unless the earlier file is dated later
// (notNewerThan). Nothing is marked removed: each file holds one month's issued permits, not a full list.
export async function ingestRochesterPermits(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { loaded: {} } : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  if (cursor.pending === undefined) {
    const files = await listSpreadsheets(context);
    const queue = files.filter((file) => cursor.loaded[file.entryId] !== file.modified).sort((a, b) => a.name.localeCompare(b.name));
    cursor.pending = { queue, row: 0 };
  }
  const pending = cursor.pending;
  while (pending.queue.length > 0) {
    if (!hasBudget(context.budget)) return pause();
    const file = pending.queue[0];
    // A file it cannot read is skipped and counted, and left unloaded so the next pass tries it again.
    // A file resumed mid-way was counted on its first read, so its unreadable rows are not counted again.
    const rowSkips = pending.row > 0 ? {} : context;
    const permits = await readOrRetry(context, cursor, String(file.entryId), () => readSpreadsheet(context, file, rowSkips));
    if (permits !== undefined) {
      for (let start = pending.row; start < permits.length; start += CHUNK_ROWS) {
        if (!hasBudget(context.budget)) return pause();
        rowsChanged += await writeChunk(context, permits.slice(start, start + CHUNK_ROWS), file.asOf);
        pending.row = start + CHUNK_ROWS;
        context.checkpoint?.(JSON.stringify(cursor));
      }
      cursor.loaded[file.entryId] = file.modified;
    }
    pending.queue.shift();
    pending.row = 0;
    context.checkpoint?.(JSON.stringify(cursor));
  }
  return { done: true, cursor: JSON.stringify({ loaded: cursor.loaded, skipped: cursor.skipped }), rowsChanged };
}

export const rochesterPermits: IngestSource = {
  id: SOURCE_ID,
  intervalHours: 24,
  run: ingestRochesterPermits,
  retriesSkippedReports: true,
};
