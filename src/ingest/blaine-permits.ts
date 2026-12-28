import { withCookieJar } from './cookie-jar.js';
import { parseCsv } from './csv.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, centralDate, contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'blaine-permits';
export const BASE = 'https://blaine.ims16.com/ims';
const CITY = 'Blaine';
// The first load reads this many days back; the schema's size estimate counts one year of Blaine.
const BACKFILL_DAYS = 365;
// Later runs reread this many days, so milestone changes on recent permits show up.
const RECENT_DAYS = 30;
// Six statements per permit keeps a batch at 900; each batch is one D1 query.
const CHUNK_ROWS = 150;
const NO_RESULTS = 'No Results Found';
const COUNTY_FIPS: Record<string, string> = { ANOKA: '27003', RAMSEY: '27123' };

const HEADERS = {
  id: 'RecordNumber',
  type: 'Type',
  subType: 'SubType',
  milestone: 'Milestone',
  address: 'Address',
  county: 'County',
  applicant: 'Applicant',
  description: 'Description',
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
  'description',
  'status',
  'status_raw',
  'issued_on',
  'address',
  'address_norm',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | null>;

export interface Permit {
  recordId: string;
  row: PermitRow;
}

// The next issued day to read; a run ends after today.
export interface Cursor {
  day: string;
}

// The export's County is mostly blank; the one county of the parcels at the address fills it, left out of the hash so a
// parcel load never marks a permit changed.
const param = (column: (typeof COLUMNS)[number]) => `?${8 + COLUMNS.indexOf(column)}`;
const COUNTY = `coalesce(${param('county_fips')}, (SELECT CASE WHEN COUNT(DISTINCT county_fips) = 1 THEN MAX(county_fips) END
  FROM parcels WHERE address_norm = ${param('address_norm')} AND removed_at IS NULL))`;
const UPSERT = recordUpsert(
  `INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ${COLUMNS.map((column) => (column === 'county_fips' ? COUNTY : param(column))).join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN permits.content_hash = excluded.content_hash THEN permits.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`,
  { unhashed: { county_fips: COUNTY } },
);

const STALE = `SELECT id FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND content_hash <> ?2`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (${STALE})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (${STALE})`;
const THIS_PERMIT = `FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm)
  SELECT source_id, id, 'applicant', 'Applicant', ?2, ?3 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = 'applicant')`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'permit_applicant', 'permits', id, NULL, source_id, source_as_of, ?5 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = 'permit_applicant')`;

export function verificationToken(html: string, page: string): string {
  for (const input of html.matchAll(/<input\b([^>]*)>/g)) {
    if (!/\bname="__RequestVerificationToken"/.test(input[1])) continue;
    const value = /\bvalue="([^"]*)"/.exec(input[1])?.[1];
    if (value) return value;
  }
  throw new Error(`${SOURCE_ID}: the ${page} page has no __RequestVerificationToken`);
}

const DETAILS_PAGE = /<form action="\/ims\/Base\/Details\?EncrID=/;

// Page 1 links each permit shown; a search with more pages says "Page 1 of N". A search with one permit opens that
// permit's page instead, which names its own link several times; its form posts back to that permit.
export function resultShape(html: string, day: string): { shown: number; pages: number } {
  if (DETAILS_PAGE.test(html)) return { shown: 1, pages: 1 };
  const shown = html.match(/Base\/Details\?EncrID=/g)?.length ?? 0;
  if (shown === 0) throw new Error(`${SOURCE_ID}: the search for ${day} returned neither results nor "${NO_RESULTS}"`);
  return { shown, pages: Number(/Page 1 of (\d+)/.exec(html)?.[1] ?? 1) };
}

// Each row of page 1 links its record number after an icon: `<i class="fas fa-building "></i>&nbsp;B26-04884</a>`.
// A one-permit search opens the permit's own page instead, whose links are not results.
export function shownNumbers(html: string): string[] {
  if (DETAILS_PAGE.test(html)) return [];
  return [...html.matchAll(/EncrID=\d+><i class="[^"]*"><\/i>&nbsp;([^<]+)<\/a>/g)].map((match) => match[1].trim());
}

function countMatches(count: number, shape: { shown: number; pages: number }): boolean {
  if (shape.pages === 1) return count === shape.shown;
  return count > (shape.pages - 1) * shape.shown && count <= shape.pages * shape.shown;
}

function text(value: string): string | null {
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

export function exportRecords(rows: string[][]): ExportRecord[] {
  const header = (rows[0] ?? []).map((cell) => cell.trim());
  const columns = Object.entries(HEADERS).map(([field, name]) => {
    const index = header.indexOf(name);
    if (index === -1) throw new Error(`${SOURCE_ID}: the export has no "${name}" column`);
    return [field, index] as const;
  });
  return rows
    .slice(1)
    .map((row) => Object.fromEntries(columns.map(([field, index]) => [field, row[index] ?? ''])) as ExportRecord)
    .filter((record) => text(record.id) !== null);
}

function status(milestone: string | null): string {
  // "Issued - 180 Day Extension" and "Finaled - Pending Escrow" qualify the milestone before the dash.
  const value = milestone?.toLowerCase().split(' - ')[0];
  if (value === 'issued' || value === 'finaled' || value === 'cancelled' || value === 'expired') return value;
  return 'other';
}

// The export has no issue date, so each permit takes the day its search covered.
export function toPermit(record: ExportRecord, issuedOn: string): Permit {
  const permitNumber = text(record.id) as string;
  const milestone = text(record.milestone);
  const address = text(record.address);
  const applicant = text(record.applicant);
  return {
    recordId: permitNumber,
    row: {
      permit_number: permitNumber,
      agency_id: agencyId(`City of ${CITY}`),
      city_name: CITY,
      county_fips: COUNTY_FIPS[text(record.county)?.toUpperCase() ?? ''] ?? null,
      permit_type: text(record.type),
      sub_type: text(record.subType),
      description: text(record.description),
      status: status(milestone),
      status_raw: milestone,
      issued_on: issuedOn,
      address,
      // Without a house number a street name matches every parcel on it.
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, CITY) : null,
      contractor_name: applicant,
      contractor_name_norm: normalizeName(applicant),
    },
  };
}

async function post(fetch: SourceFetch, url: string, form: Record<string, string>): Promise<Response> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(form).toString(),
  });
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response;
}

// The guest sign-in sets the session cookies; its token works for every search in the session.
export async function signIn(fetch: SourceFetch): Promise<string> {
  const url = `${BASE}/Account/Anonymous?returnUrl=%2Fims`;
  const page = await fetch(url);
  if (!page.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${page.status}`);
  return verificationToken(await page.text(), 'guest sign-in');
}

// Search one issued day, then export it; the export reads the search stored in the session.
export async function readDay(fetch: SourceFetch, token: string, day: string): Promise<ExportRecord[]> {
  const results = await (
    await post(fetch, `${BASE}/Find3?cat=Permits`, {
      __RequestVerificationToken: token,
      'find3SearchCriteria[0].find3Definition.cat': 'Permits',
      'find3SearchCriteria[0].find3Definition.PromptType': '1',
      'find3SearchCriteria[0].find3Definition.StoredProcedureName': 'dbo.iMSFind3PermitsIssuedDate',
      'find3SearchCriteria[0].DateRange': 'Custom',
      'find3SearchCriteria[0].DateStart': day,
      'find3SearchCriteria[0].DateEnd': day,
    })
  ).text();
  if (results.includes(NO_RESULTS)) return [];
  const shape = resultShape(results, day);
  const file = await post(fetch, `${BASE}/Find3/Find3Export?cat=Permits`, {
    __RequestVerificationToken: verificationToken(results, 'results'),
    cat: 'Permits',
    sortOrder: 'baseno_desc',
    AddrSearchEncrID: '',
  });
  if (!(file.headers.get('Content-Type') ?? '').includes('text/csv') || file.body === null)
    throw new Error(`${SOURCE_ID}: the export for ${day} is not a CSV file`);
  const rows: string[][] = [];
  for await (const row of parseCsv(file.body)) rows.push(row);
  const records = exportRecords(rows);
  if (!countMatches(records.length, shape))
    throw new Error(
      `${SOURCE_ID}: the export for ${day} has ${records.length} permits, the search showed ${shape.shown} on page 1 of ${shape.pages}`,
    );
  // On a day with several pages the count check allows a range, so an export from another day could pass it.
  const exported = new Set(records.map((record) => text(record.id)));
  const missing = shownNumbers(results).find((number) => !exported.has(number));
  if (missing !== undefined) throw new Error(`${SOURCE_ID}: the export for ${day} lacks ${missing}, which page 1 of the search shows`);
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

export function addDays(iso: string, days: number): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function firstDay(firstLoad: boolean, today: string): string {
  return addDays(today, -(firstLoad ? BACKFILL_DAYS : RECENT_DAYS));
}

// Nothing is marked removed: each export holds one issued day, not the full list. A day cut short by the budget
// is read again on resume; its upserts change nothing the second time.
export async function ingestBlainePermits(context: IngestContext): Promise<IngestResult> {
  const fetch = withCookieJar(context.fetch);
  const today = centralDate(new Date(context.now));
  const cursor: Cursor = context.cursor === null ? { day: firstDay(context.firstLoad, today) } : JSON.parse(context.cursor);
  let token: string | null = null;
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  while (cursor.day <= today) {
    if (!hasBudget(context.budget)) return pause();
    token ??= await signIn(fetch);
    const permits = (await readDay(fetch, token, cursor.day)).map((record) => toPermit(record, cursor.day));
    for (let start = 0; start < permits.length; start += CHUNK_ROWS) {
      if (!hasBudget(context.budget)) return pause();
      rowsChanged += await writeChunk(context, permits.slice(start, start + CHUNK_ROWS));
    }
    cursor.day = addDays(cursor.day, 1);
    context.checkpoint?.(JSON.stringify(cursor));
  }
  return { done: true, cursor: null, rowsChanged };
}

export const blainePermits: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestBlainePermits };
