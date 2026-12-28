import { parseCsv } from './csv.js';
import { blankToNull, contentHash, httpDateToIso, normalizeName, usDateToIso } from './normalize.js';
import { BadRecord, readOne } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'dli-licenses';
export const BASE_URL = 'https://secure.doli.state.mn.us/ccld/data/';
export const DLI_FILES = [
  'MNDLILicRegCertExport_Boiler.csv',
  'MNDLILicRegCertExport_Building_Officials.csv',
  'MNDLILicRegCertExport_Contractor_Registrations.csv',
  'MNDLILicRegCertExport_Continuing_Education.csv',
  'MNDLILicRegCertExport_Electrical.csv',
  'MNDLILicRegCertExport_Elevator.csv',
  'MNDLILicRegCertExport_High_Pressure_Piping.csv',
  'MNDLILicRegCertExport_Manufactured_Structures.csv',
  'MNDLILicRegCertExport_Mechanical_Contractor_Bond.csv',
  'MNDLILicRegCertExport_Plumbing.csv',
  'MNDLILicRegCertExport_Residential_Contractors.csv',
  'MNDLILicRegCertExport_Water_Conditioning.csv',
];
// Nine statements per row keeps a batch at 900; each batch is one D1 query.
const CHUNK_ROWS = 100;
const HEADER = [
  'Bus_Pers',
  'License_Type',
  'License_Subtype',
  'Name',
  'DBA_Name',
  'Addr1',
  'Addr2',
  'City',
  'St',
  'Zip',
  'Phone_No',
  'Email_Address',
  'Lic_Number',
  'Status',
  'Orig_Date',
  'Exp_Date',
  'Enforcement_Action',
  'Renewal_in_Progress',
] as const;
type Field = (typeof HEADER)[number];

// Withdrawn ends at the holder's request like a voluntary termination; a denial is the state refusing the license.
const STATUS: Record<string, string> = {
  issued: 'issued',
  licensed: 'issued',
  expired: 'expired',
  'voluntary termination': 'terminated',
  withdrawn: 'terminated',
  revoked: 'revoked',
  denied: 'revoked',
  'denied- duplicate': 'revoked',
  suspended: 'suspended',
};
const HOLDER_KIND: Record<string, 'business' | 'person'> = { business: 'business', personal: 'person' };

export interface LicenseRow {
  license_number: string;
  holder_kind: 'business' | 'person';
  license_type: string | null;
  license_subtype: string | null;
  name: string | null;
  dba_name: string | null;
  name_norm: string | null;
  dba_name_norm: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  status_raw: string;
  original_date: string | null;
  expires_on: string | null;
  enforcement_action: 0 | 1;
  renewal_in_progress: 0 | 1;
}
const COLUMNS: (keyof LicenseRow)[] = [
  'license_number',
  'holder_kind',
  'license_type',
  'license_subtype',
  'name',
  'dba_name',
  'name_norm',
  'dba_name_norm',
  'address',
  'city',
  'state',
  'zip',
  'phone',
  'email',
  'status',
  'status_raw',
  'original_date',
  'expires_on',
  'enforcement_action',
  'renewal_in_progress',
];

interface Cursor {
  passStartedAt: string;
  fileIndex: number;
  offset: number;
  etag: string | null;
  skipped: boolean;
  etags: Record<string, string>;
}

interface FileResult {
  complete: boolean;
  offset: number;
  etag: string | null;
  skipped: boolean;
  rowsChanged: number;
}

function lookup<T>(table: Record<string, T>, value: string, what: string, license: string): T {
  const found = table[value.trim().toLowerCase()];
  if (found === undefined) throw new BadRecord(`${SOURCE_ID}: ${license} has unknown ${what} "${value}"`);
  return found;
}

function flag(value: string, ones: string[], zeros: string[], what: string, license: string): 0 | 1 {
  const v = value.trim().toLowerCase();
  if (ones.includes(v)) return 1;
  if (zeros.includes(v)) return 0;
  throw new BadRecord(`${SOURCE_ID}: ${license} has unknown ${what} "${value}"`);
}

function dateOf(value: string, what: string, license: string): string | null {
  const text = blankToNull(value);
  if (text === null) return null;
  const iso = usDateToIso(text);
  if (iso === null) throw new BadRecord(`${SOURCE_ID}: ${license} has a ${what} that is not MM/DD/YYYY: "${value}"`);
  return iso;
}

export function toLicenseRow(record: Record<Field, string>): LicenseRow {
  const license = blankToNull(record.Lic_Number);
  if (license === null) throw new BadRecord(`${SOURCE_ID}: a row has no Lic_Number`);
  const name = blankToNull(record.Name);
  const dbaName = blankToNull(record.DBA_Name);
  const address = [blankToNull(record.Addr1), blankToNull(record.Addr2)].filter((part) => part !== null).join(', ');
  const status = record.Status.trim();
  return {
    license_number: license,
    holder_kind: lookup(HOLDER_KIND, record.Bus_Pers, 'Bus_Pers', license),
    license_type: blankToNull(record.License_Type),
    license_subtype: blankToNull(record.License_Subtype),
    name,
    dba_name: dbaName,
    name_norm: normalizeName(name),
    dba_name_norm: normalizeName(dbaName),
    address: address === '' ? null : address,
    city: blankToNull(record.City),
    state: blankToNull(record.St),
    zip: blankToNull(record.Zip),
    phone: blankToNull(record.Phone_No),
    email: blankToNull(record.Email_Address),
    status: lookup(STATUS, status, 'Status', license),
    status_raw: status,
    original_date: dateOf(record.Orig_Date, 'Orig_Date', license),
    expires_on: dateOf(record.Exp_Date, 'Exp_Date', license),
    enforcement_action: flag(record.Enforcement_Action, ['1'], ['0', ''], 'Enforcement_Action', license),
    renewal_in_progress: flag(record.Renewal_in_Progress, ['yes'], ['no', ''], 'Renewal_in_Progress', license),
  };
}

const UPSERT =
  recordUpsert(`INSERT INTO licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN licenses.content_hash = excluded.content_hash THEN licenses.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

const EVENT_ADDED = `INSERT INTO license_events (license_number, event, new_value, observed_at)
  SELECT ?1, 'added', ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM licenses WHERE license_number = ?1)`;
const eventChanged = (event: string, column: string) =>
  `INSERT INTO license_events (license_number, event, old_value, new_value, observed_at)
  SELECT license_number, '${event}', ${column}, ?2, ?3 FROM licenses WHERE license_number = ?1 AND ${column} IS NOT ?2`;
const EVENT_STATUS = eventChanged('status_changed', 'status');
const EVENT_EXPIRY = eventChanged('expiry_changed', 'expires_on');
const EVENT_ENFORCEMENT = eventChanged('enforcement_flagged', 'enforcement_action');

const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'licenses' AND record_id IN
  (SELECT id FROM licenses WHERE license_number = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL))`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?1, ?2, ?3, ?4, 'licenses', id, license_number, source_id, source_as_of, ?5 FROM licenses
  WHERE license_number = ?6 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'licenses' AND p.record_id = licenses.id AND p.role = ?4)`;

async function rowStatements(context: IngestContext, row: LicenseRow, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now, firstLoad } = context;
  const values = COLUMNS.map((column) => row[column]);
  const hash = await contentHash(values);
  const statements: D1PreparedStatement[] = [];
  if (!firstLoad) {
    statements.push(
      db.prepare(EVENT_ADDED).bind(row.license_number, row.status, now),
      db.prepare(EVENT_STATUS).bind(row.license_number, row.status, now),
      db.prepare(EVENT_EXPIRY).bind(row.license_number, row.expires_on, now),
      db.prepare(EVENT_ENFORCEMENT).bind(row.license_number, String(row.enforcement_action), now),
    );
  }
  statements.push(
    db.prepare(PEOPLE_DELETE).bind(row.license_number, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, row.license_number, now, asOf, hash, now, now, ...values),
  );
  const names: [string | null, string | null, string, string][] = [
    [row.name, row.name_norm, row.holder_kind, 'license_holder'],
    [row.dba_name, row.dba_name_norm, 'business', 'license_dba'],
  ];
  for (const [name, norm, kind, role] of names) {
    if (name !== null && norm !== null) {
      statements.push(db.prepare(PEOPLE_INSERT).bind(name, norm, kind, role, now, row.license_number));
    }
  }
  return statements;
}

// A skipped row's license is still published, so it is marked seen; otherwise markRemoved would report it removed.
function keepSeen(context: IngestContext, licenseNumbers: string[]): D1PreparedStatement[] {
  return licenseNumbers.map((license) =>
    context.db
      .prepare(`UPDATE licenses SET fetched_at = ?1 WHERE source_id = '${SOURCE_ID}' AND license_number = ?2`)
      .bind(context.now, license),
  );
}

async function writeChunk(context: IngestContext, rows: LicenseRow[], asOf: string | null, skipped: string[] = []): Promise<number> {
  const statements = [...(await Promise.all(rows.map((row) => rowStatements(context, row, asOf)))).flat(), ...keepSeen(context, skipped)];
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

function headerIndex(header: string[], file: string): Map<Field, number> {
  const index = new Map<Field, number>();
  for (const field of HEADER) {
    const at = header.indexOf(field);
    if (at < 0) throw new Error(`${SOURCE_ID}: ${file} has no ${field} column`);
    index.set(field, at);
  }
  return index;
}

function recordOf(values: string[], index: Map<Field, number>): Record<Field, string> {
  return Object.fromEntries(HEADER.map((field) => [field, values[index.get(field) as number] ?? ''])) as Record<Field, string>;
}

async function ingestFile(context: IngestContext, file: string, cursor: Cursor): Promise<FileResult> {
  const previousEtag = cursor.etags[file];
  const headers = cursor.offset === 0 && previousEtag ? { 'If-None-Match': previousEtag } : undefined;
  const response = await context.fetch(BASE_URL + file, { headers });
  if (response.status === 304) {
    await response.body?.cancel();
    return { complete: true, offset: 0, etag: previousEtag, skipped: true, rowsChanged: 0 };
  }
  if (!response.ok || response.body === null) throw new Error(`${SOURCE_ID}: ${file} answered HTTP ${response.status}`);
  const etag = response.headers.get('ETag');
  // A file rebuilt since the last tick has new row positions, so it starts over; the upsert makes rereading harmless.
  const start = cursor.offset > 0 && etag === cursor.etag ? cursor.offset : 0;
  const asOf = httpDateToIso(response.headers.get('Last-Modified'));
  let index: Map<Field, number> | undefined;
  let position = 0;
  // Rows up to `written` are stored or skipped; a skipped row means a chunk spans more positions than it holds rows.
  let written = start;
  let chunk: LicenseRow[] = [];
  let skippedLicenses: string[] = [];
  let rowsChanged = 0;
  for await (const values of parseCsv(response.body)) {
    if (index === undefined) {
      index = headerIndex(values, file);
      continue;
    }
    position += 1;
    if (position <= start) continue;
    const record = recordOf(values, index);
    const row = readOne(context, () => toLicenseRow(record));
    if (row !== undefined) chunk.push(row);
    else if (record.Lic_Number.trim() !== '') skippedLicenses.push(record.Lic_Number.trim());
    // Skipped rows count toward the chunk too, so a file of mostly unreadable rows never builds one huge batch.
    if (chunk.length + skippedLicenses.length === CHUNK_ROWS) {
      if (!hasBudget(context.budget)) return { complete: false, offset: written, etag, skipped: false, rowsChanged };
      rowsChanged += await writeChunk(context, chunk, asOf, skippedLicenses);
      chunk = [];
      skippedLicenses = [];
      written = position;
    }
  }
  if (position === 0) throw new Error(`${SOURCE_ID}: ${file} has no rows; refusing to treat every license in it as removed`);
  if (chunk.length > 0 || skippedLicenses.length > 0) {
    if (!hasBudget(context.budget)) return { complete: false, offset: written, etag, skipped: false, rowsChanged };
    rowsChanged += await writeChunk(context, chunk, asOf, skippedLicenses);
  }
  return { complete: true, offset: 0, etag, skipped: false, rowsChanged };
}

async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
  const { db, now, firstLoad } = context;
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const statements = [
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'licenses' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM licenses WHERE ${gone})`)
      .bind(passStartedAt, now),
    db.prepare(`UPDATE licenses SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
  ];
  if (!firstLoad) {
    statements.unshift(
      db
        .prepare(`INSERT INTO license_events (license_number, event, old_value, observed_at)
          SELECT license_number, 'removed', status, ?2 FROM licenses WHERE ${gone}`)
        .bind(passStartedAt, now),
    );
  }
  const results = await db.batch(statements);
  context.budget.queriesLeft -= 1;
  return results[results.length - 1].meta.changes;
}

function readCursor(cursor: string | null, now: string): Cursor {
  const saved: Partial<Cursor> = cursor === null ? {} : JSON.parse(cursor);
  return {
    passStartedAt: saved.passStartedAt ?? now,
    fileIndex: saved.fileIndex ?? 0,
    offset: saved.offset ?? 0,
    etag: saved.etag ?? null,
    skipped: saved.skipped ?? false,
    etags: saved.etags ?? {},
  };
}

// A full pass over every file, spread over as many ticks as it needs; rows missing from a complete pass are marked removed.
export async function ingestDliLicenses(context: IngestContext, files: string[] = DLI_FILES): Promise<IngestResult> {
  const cursor = readCursor(context.cursor, context.now);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  while (cursor.fileIndex < files.length) {
    if (!hasBudget(context.budget)) return pause();
    const file = files[cursor.fileIndex];
    const result = await ingestFile(context, file, cursor);
    rowsChanged += result.rowsChanged;
    if (!result.complete) {
      cursor.offset = result.offset;
      cursor.etag = result.etag;
      return pause();
    }
    if (result.etag !== null) cursor.etags[file] = result.etag;
    cursor.skipped ||= result.skipped;
    cursor.fileIndex += 1;
    cursor.offset = 0;
    cursor.etag = null;
  }
  // A file answered 304 keeps its rows' old fetched_at, so removals wait for a pass that reads every file.
  if (!cursor.skipped) {
    if (!hasBudget(context.budget)) return pause();
    rowsChanged += await markRemoved(context, cursor.passStartedAt);
  }
  return { done: true, cursor: JSON.stringify({ etags: cursor.etags }), rowsChanged };
}

export const dliLicenses: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: (context) => ingestDliLicenses(context) };
