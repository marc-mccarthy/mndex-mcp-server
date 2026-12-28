import { withCookieJar } from './cookie-jar.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, centralDate, contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';
import { excelSerialToIso, readFirstSheet } from './xlsx.js';

export const SOURCE_ID = 'logis-epermits';
export const BASE = 'https://epermits.logis.org';
// The first load reads this many months back; the schema's size estimate counts one year of LOGIS.
const BACKFILL_MONTHS = 12;
// Later runs reread this many days of issued permits, so finals and cancellations show up.
const RECENT_DAYS = 60;
// Six statements per permit keeps a batch at 900; each batch is one D1 query.
const CHUNK_ROWS = 150;
const SEARCH_BUTTON = 'm$m$b$b$btnSearch';
const EXCEL_BUTTON = 'm$m$b$b$grd$ctl00$ctl02$ctl00$btnExcel';
const XLSX_TYPE = 'spreadsheetml';

export interface City {
  code: string;
  name: string;
  countyFips: string;
}

// Farmington (`fa`) is a member, but its search page sends visitors to its home page.
export const CITIES: City[] = [
  { code: 'av', name: 'Apple Valley', countyFips: '27037' },
  { code: 'cy', name: 'Crystal', countyFips: '27053' },
  { code: 'ep', name: 'Eden Prairie', countyFips: '27053' },
  { code: 'ed', name: 'Edina', countyFips: '27053' },
  { code: 'gv', name: 'Golden Valley', countyFips: '27053' },
  { code: 'ls', name: 'Le Sueur', countyFips: '27079' },
  { code: 'mg', name: 'Maple Grove', countyFips: '27053' },
  { code: 'mi', name: 'Minnetonka', countyFips: '27053' },
  { code: 'ra', name: 'Ramsey', countyFips: '27003' },
  { code: 'sa', name: 'Savage', countyFips: '27139' },
  { code: 'ss', name: 'South St. Paul', countyFips: '27037' },
  { code: 'sl', name: 'St. Louis Park', countyFips: '27053' },
  { code: 'wa', name: 'Waconia', countyFips: '27019' },
  { code: 'wb', name: 'White Bear Lake', countyFips: '27123' },
];

const HEADERS = {
  id: 'Permit #',
  type: 'Permit Type',
  subType: 'Sub Type',
  workType: 'Work Type',
  description: 'Description',
  address: 'Address',
  contractor: 'Contractor',
  issued: 'Issued Date',
  applied: 'Applied Date',
  finaled: 'Final Date',
  expires: 'Expiration Date',
  cancelled: 'Cancelled Date',
} as const;
type Field = keyof typeof HEADERS;
export type ExportRecord = Record<Field, string>;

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
  'applied_on',
  'issued_on',
  'finaled_on',
  'expires_on',
  'cancelled_on',
  'address',
  'address_norm',
  'contractor_name',
  'contractor_name_norm',
  'detail_url',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | null>;

export interface Permit {
  recordId: string;
  row: PermitRow;
}

// One search window: a city and an issued-date range. `row` is how far into its export the writes got.
export interface Cursor {
  backfill: boolean;
  city: number;
  from: string;
  to: string;
  row: number;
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

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeHtml(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, entity: string) => {
    if (entity.startsWith('#x')) return String.fromCodePoint(Number.parseInt(entity.slice(2), 16));
    if (entity.startsWith('#')) return String.fromCodePoint(Number(entity.slice(1)));
    return ENTITIES[entity];
  });
}

const attribute = (attributes: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attributes)?.[1];

// Every input a browser would post: buttons only when clicked, check boxes and radios only when checked.
export function formFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const input of html.matchAll(/<input\b([^>]*)>/g)) {
    const name = attribute(input[1], 'name');
    const type = (attribute(input[1], 'type') ?? 'text').toLowerCase();
    if (name === undefined || ['button', 'image', 'submit', 'reset'].includes(type)) continue;
    if ((type === 'checkbox' || type === 'radio') && !/(?:^|\s)checked\b/.test(input[1])) continue;
    fields[decodeHtml(name)] = decodeHtml(attribute(input[1], 'value') ?? '');
  }
  if (fields.__VIEWSTATE === undefined) throw new Error(`${SOURCE_ID}: the search page has no __VIEWSTATE`);
  return fields;
}

const usDate = (iso: string) => {
  const [year, month, day] = iso.split('-').map(Number);
  return `${month}/${day}/${year}`;
};

// The Telerik date pickers read their value from the JSON client state, so the search must send it too.
export function dateFields(from: string, to: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const [end, iso] of [
    ['From', from],
    ['To', to],
  ]) {
    const us = usDate(iso);
    fields[`m$m$b$b$dpIssuedDate${end}`] = iso;
    fields[`m$m$b$b$dpIssuedDate${end}$dateInput`] = us;
    fields[`m_m_b_b_dpIssuedDate${end}_dateInput_ClientState`] = JSON.stringify({
      enabled: true,
      emptyMessage: '',
      validationText: `${iso}-00-00-00`,
      valueAsString: `${iso}-00-00-00`,
      minDateStr: '1980-01-01-00-00-00',
      maxDateStr: '2099-12-31-00-00-00',
      lastSetTextBoxValue: us,
    });
  }
  return fields;
}

export function resultCount(html: string, city: City): number {
  const match = /\d+ to \d+ of (\d+)/.exec(html);
  if (match === null) throw new Error(`${SOURCE_ID}: the ${city.name} search returned no result count`);
  return Number(match[1]);
}

function text(value: string): string | null {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

// Header names are matched trimmed: the export writes " Issued Date" with a leading space.
export function exportRecords(rows: string[][], city: City): ExportRecord[] {
  const header = (rows[0] ?? []).map((cell) => cell.trim());
  const columns = Object.fromEntries(
    Object.entries(HEADERS).map(([field, name]) => {
      const index = header.indexOf(name);
      if (index === -1) throw new Error(`${SOURCE_ID}: the ${city.name} export has no "${name}" column`);
      return [field, index];
    }),
  ) as Record<Field, number>;
  return rows
    .slice(1)
    .map((row) => Object.fromEntries(Object.entries(columns).map(([field, index]) => [field, row[index] ?? ''])) as ExportRecord)
    .filter((record) => text(record.id) !== null);
}

function date(value: string, field: Field, permitNumber: string): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const serial = Number(raw);
  if (!Number.isFinite(serial)) throw new Error(`${SOURCE_ID}: ${permitNumber} has a non-numeric ${HEADERS[field]} "${raw}"`);
  return excelSerialToIso(serial);
}

function status(dates: { issued: string | null; finaled: string | null; cancelled: string | null }): string {
  if (dates.cancelled !== null) return 'cancelled';
  if (dates.finaled !== null) return 'finaled';
  return dates.issued === null ? 'applied' : 'issued';
}

export function toPermit(city: City, record: ExportRecord): Permit {
  const permitNumber = text(record.id) as string;
  const issued = date(record.issued, 'issued', permitNumber);
  const finaled = date(record.finaled, 'finaled', permitNumber);
  const cancelled = date(record.cancelled, 'cancelled', permitNumber);
  const address = text(record.address);
  const contractor = text(record.contractor);
  return {
    recordId: `${city.code}:${permitNumber}`,
    row: {
      permit_number: permitNumber,
      agency_id: agencyId(`City of ${city.name}`),
      city_name: city.name,
      county_fips: city.countyFips,
      permit_type: text(record.type),
      sub_type: text(record.subType),
      work_type: text(record.workType),
      description: text(record.description),
      status: status({ issued, finaled, cancelled }),
      applied_on: date(record.applied, 'applied', permitNumber),
      issued_on: issued,
      finaled_on: finaled,
      expires_on: date(record.expires, 'expires', permitNumber),
      cancelled_on: cancelled,
      address,
      // Without a house number a street name matches every parcel on it.
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, city.name) : null,
      contractor_name: contractor,
      contractor_name_norm: normalizeName(contractor),
      detail_url: `${BASE}/permits/permitdetails.aspx?city=${city.code}&permitnbr=${encodeURIComponent(permitNumber)}`,
    },
  };
}

async function post(fetch: SourceFetch, url: string, form: Record<string, string>): Promise<Response> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status} to a postback`);
  return response;
}

// GET the form, post the search, then post the export from the results page. The export must restate the dates,
// or it returns only the ten rows on screen; the row count check catches that.
export async function readWindow(fetch: SourceFetch, city: City, from: string, to: string): Promise<ExportRecord[]> {
  const url = `${BASE}/search.aspx?city=${city.code}`;
  const page = await fetch(url);
  if (!page.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${page.status}`);
  const dates = dateFields(from, to);
  const search = { ...formFields(await page.text()), ...dates, __EVENTTARGET: SEARCH_BUTTON, __EVENTARGUMENT: '' };
  const results = await (await post(fetch, url, search)).text();
  const total = resultCount(results, city);
  if (total === 0) return [];
  const exportForm = { ...formFields(results), ...dates, [`${EXCEL_BUTTON}.x`]: '5', [`${EXCEL_BUTTON}.y`]: '5' };
  const file = await post(fetch, url, exportForm);
  if (!(file.headers.get('Content-Type') ?? '').includes(XLSX_TYPE))
    throw new Error(`${SOURCE_ID}: the ${city.name} export for ${from} to ${to} is not an xlsx file`);
  const records = exportRecords(await readFirstSheet(new Uint8Array(await file.arrayBuffer())), city);
  if (records.length !== total)
    throw new Error(`${SOURCE_ID}: the ${city.name} export for ${from} to ${to} has ${records.length} permits, the search found ${total}`);
  return records;
}

async function permitStatements(context: IngestContext, permit: Permit): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const hash = await contentHash(values);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(permit.recordId, hash),
    db.prepare(CONTACTS_DELETE).bind(permit.recordId, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, permit.recordId, now, now, hash, now, now, ...values),
  ];
  const { contractor_name: name, contractor_name_norm: norm } = permit.row;
  if (name !== null && norm !== null) {
    statements.push(db.prepare(CONTACT_INSERT).bind(permit.recordId, name, norm));
    statements.push(db.prepare(PEOPLE_INSERT).bind(permit.recordId, name, norm, isBusinessName(name) ? 'business' : 'unknown', now));
  }
  return statements;
}

async function writeChunk(context: IngestContext, permits: Permit[]): Promise<number> {
  const statements = await Promise.all(permits.map((permit) => permitStatements(context, permit)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

function monthEnd(monthStart: string): string {
  const [year, month] = monthStart.split('-').map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

function backfillStart(today: string): string {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - BACKFILL_MONTHS, 1)).toISOString().slice(0, 10);
}

// The first load reads each city month by month; later runs reread the recent window in every city.
export function firstWindow(firstLoad: boolean, today: string): Cursor {
  if (!firstLoad) return { backfill: false, city: 0, from: addDays(today, -RECENT_DAYS), to: today, row: 0 };
  const from = backfillStart(today);
  return { backfill: true, city: 0, from, to: monthEnd(from), row: 0 };
}

export function nextWindow(cursor: Cursor, today: string): Cursor | null {
  if (cursor.backfill && cursor.to < today) {
    const from = addDays(cursor.to, 1);
    return { ...cursor, from, to: monthEnd(from), row: 0 };
  }
  if (cursor.city + 1 >= CITIES.length) return null;
  const restart = cursor.backfill ? { from: backfillStart(today), to: monthEnd(backfillStart(today)) } : {};
  return { ...cursor, ...restart, city: cursor.city + 1, row: 0 };
}

// Nothing is marked removed: each export holds one issued-date window, not the full list.
export async function ingestLogisEpermits(context: IngestContext): Promise<IngestResult> {
  const fetch = withCookieJar(context.fetch);
  const today = centralDate(new Date(context.now));
  let cursor: Cursor = context.cursor === null ? firstWindow(context.firstLoad, today) : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  for (;;) {
    if (!hasBudget(context.budget)) return pause();
    const city = CITIES[cursor.city];
    const permits = (await readWindow(fetch, city, cursor.from, cursor.to)).map((record) => toPermit(city, record));
    for (let start = cursor.row; start < permits.length; start += CHUNK_ROWS) {
      if (!hasBudget(context.budget)) return pause();
      rowsChanged += await writeChunk(context, permits.slice(start, start + CHUNK_ROWS));
      cursor.row = start + CHUNK_ROWS;
    }
    const next = nextWindow(cursor, today);
    if (next === null) return { done: true, cursor: null, rowsChanged };
    cursor = next;
  }
}

export const logisEpermits: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestLogisEpermits };
