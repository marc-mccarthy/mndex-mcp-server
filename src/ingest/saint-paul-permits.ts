import { centralDate, contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';

export const SOURCE_ID = 'saint-paul-permits';
export const API_URL = 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice/api/energov';
const DETAIL_PAGE = 'https://cityofstpaulmn-energovweb.tylerhost.net/apps/selfservice#/permit/';
const HEADERS = {
  tenantid: '1',
  tenantname: 'cityofstpaulmnprod',
  'tyler-tenanturl': 'cityofstpaulmnprod',
  'content-type': 'application/json',
};
const CITY = 'Saint Paul';
const COUNTY_FIPS = '27123';
// Permits issued before PAULIE went live come from saint-paul-permits-open-data.
export const FIRST_ISSUE_DATE = '2025-07-01';
export const PAGE_ROWS = 100;
// The search returns nothing past its 10,000th row, so a scan reads one week of dates at a time.
export const WINDOW_DAYS = 7;
const MAX_WINDOW_ROWS = 10_000;
export const RECENT_DAYS = 14;
export const FULL_PASS_DAYS = 30;
// Two detail calls per changed permit keeps a tick far under the 10,000 subrequests a Worker run may make; the
// tick's time budget, checked before each permit, usually stops it first.
export const MAX_DETAILS_PER_RUN = 400;
// About ten statements per permit keeps a batch near 500; each batch is one D1 query.
const WRITE_CHUNK = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

interface SearchAddress {
  AddressLine1?: string | null;
  AddressLine2?: string | null;
  PreDirection?: string | null;
  StreetTypeName?: string | null;
  PostDirection?: string | null;
  UnitOrSuite?: string | null;
}

export interface SearchResult {
  CaseId: string | null;
  CaseNumber: string | null;
  CaseType: string | null;
  CaseWorkclass: string | null;
  CaseStatus: string | null;
  IssueDate: string | null;
  ApplyDate: string | null;
  ExpireDate: string | null;
  FinalDate: string | null;
  Address: SearchAddress | null;
  MainParcel: string | null;
}

export interface Detail {
  Description?: string | null;
  Value?: number | null;
}

export interface Contact {
  ContactTypeName: string | null;
  GlobalEntityName: string | null;
  FirstName: string | null;
  LastName: string | null;
  GlobalEntityId: string | null;
}

const STATUS: Record<string, string> = {
  Applied: 'applied',
  Submitted: 'applied',
  'In Review': 'applied',
  Pending: 'applied',
  Issued: 'issued',
  Complete: 'finaled',
  Finaled: 'finaled',
  Closed: 'finaled',
  Expired: 'expired',
  Cancelled: 'cancelled',
  Void: 'cancelled',
  Withdrawn: 'cancelled',
};

// Columns the search row fills; a permit whose stored values differ is new or changed and gets its detail fetched again.
export const SEARCH_COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'work_type',
  'status',
  'status_raw',
  'applied_on',
  'issued_on',
  'finaled_on',
  'expires_on',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
  'detail_url',
] as const;
const DETAIL_COLUMNS = ['description', 'valuation_cents', 'valuation_kind', 'contractor_name', 'contractor_name_norm'] as const;
const COLUMNS = [...SEARCH_COLUMNS, ...DETAIL_COLUMNS];
export type SearchRow = Record<(typeof SEARCH_COLUMNS)[number], string | null>;
type Row = SearchRow & Record<(typeof DETAIL_COLUMNS)[number], string | number | null>;

type ContactRole = 'owner' | 'applicant' | 'contractor' | 'other';
type PeopleRole = 'permit_owner' | 'permit_applicant' | 'permit_contractor';

export interface PermitContact {
  role: ContactRole;
  roleRaw: string | null;
  peopleRole: PeopleRole | null;
  name: string;
  isCompany: boolean;
  entityRef: string | null;
}

export interface Permit {
  caseId: string;
  row: Row;
  contacts: PermitContact[];
}

type ScanField = 'IssueDate' | 'FinalDate';

export interface Scan {
  field: ScanField;
  from: string;
  to: string;
  page: number;
}

interface Pass {
  full: boolean;
  startedAt: string;
  scans: Scan[];
}

// Between passes the cursor keeps when the last full pass started; during one, the pass too.
interface Cursor {
  lastFullAt: string | null;
  pass?: Pass;
}

const UPSERT = `INSERT INTO permits (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN permits.content_hash = excluded.content_hash THEN permits.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}
  RETURNING changed_at`;

const THIS_PERMIT = `FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (SELECT id ${THIS_PERMIT})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (SELECT id ${THIS_PERMIT})`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm, entity_ref)
  SELECT source_id, id, ?2, ?3, ?4, ?5, ?6 ${THIS_PERMIT}`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'permits', id, ?6, source_id, source_as_of, ?7 ${THIS_PERMIT}`;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

// Search dates are Central wall-clock times without a zone, so their first ten characters are the local date.
function localDate(value: string | null, field: string, permitNumber: string): string | null {
  const trimmed = text(value);
  if (trimmed === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) throw new Error(`${SOURCE_ID}: ${permitNumber} has an unreadable ${field} "${trimmed}"`);
  return trimmed.slice(0, 10);
}

function street(address: SearchAddress | null): { full: string | null; withoutUnit: string | null } {
  if (address === null) return { full: null, withoutUnit: null };
  const parts = [address.AddressLine1, address.PreDirection, address.AddressLine2, address.StreetTypeName, address.PostDirection];
  const withoutUnit = text(
    parts
      .map(text)
      .filter((part) => part !== null)
      .join(' '),
  );
  const unit = text(address.UnitOrSuite);
  return { full: withoutUnit === null || unit === null ? withoutUnit : `${withoutUnit} ${unit}`, withoutUnit };
}

export function toSearchRow(result: SearchResult): SearchRow {
  const permitNumber = text(result.CaseNumber);
  if (permitNumber === null) throw new Error(`${SOURCE_ID}: case ${result.CaseId} has no CaseNumber`);
  const statusRaw = text(result.CaseStatus);
  const address = street(result.Address);
  const parcel = text(result.MainParcel);
  return {
    permit_number: permitNumber,
    agency_id: 'city-saint-paul',
    city_name: CITY,
    county_fips: COUNTY_FIPS,
    permit_type: text(result.CaseType),
    work_type: text(result.CaseWorkclass),
    status: statusRaw === null ? 'other' : (STATUS[statusRaw] ?? 'other'),
    status_raw: statusRaw,
    applied_on: localDate(result.ApplyDate, 'ApplyDate', permitNumber),
    issued_on: localDate(result.IssueDate, 'IssueDate', permitNumber),
    finaled_on: localDate(result.FinalDate, 'FinalDate', permitNumber),
    expires_on: localDate(result.ExpireDate, 'ExpireDate', permitNumber),
    address: address.full,
    // Without a house number a street name matches every parcel on it.
    address_norm: address.withoutUnit !== null && /^\d/.test(address.withoutUnit) ? normalizeAddress(address.withoutUnit, CITY) : null,
    county_pin: parcel,
    state_pin: parcel !== null && /^\d{12}$/.test(parcel) ? `${COUNTY_FIPS}-${parcel}` : null,
    detail_url: `${DETAIL_PAGE}${result.CaseId}`,
  };
}

// Only permits issued from PAULIE's start to today are stored; migrated history has impossible dates such as 5014.
export function isStored(row: SearchRow, today: string): boolean {
  return row.issued_on !== null && row.issued_on >= FIRST_ISSUE_DATE && row.issued_on <= today;
}

function contactRole(type: string | null): [ContactRole, PeopleRole | null] {
  if (type === null) return ['other', null];
  if (/owner/i.test(type)) return ['owner', 'permit_owner'];
  if (/^applicant$/i.test(type)) return ['applicant', 'permit_applicant'];
  if (/contractor/i.test(type)) return ['contractor', 'permit_contractor'];
  return ['other', null];
}

export function toContact(contact: Contact): PermitContact | null {
  const company = text(contact.GlobalEntityName);
  const person = text(
    [contact.FirstName, contact.LastName]
      .map(text)
      .filter((part) => part !== null)
      .join(' '),
  );
  const name = company ?? person;
  if (name === null) return null;
  const roleRaw = text(contact.ContactTypeName);
  const [role, peopleRole] = contactRole(roleRaw);
  return { role, roleRaw, peopleRole, name, isCompany: company !== null, entityRef: text(contact.GlobalEntityId) };
}

export function toPermit(caseId: string, searchRow: SearchRow, detail: Detail, contacts: Contact[]): Permit {
  const value = detail.Value ?? null;
  if (value !== null && (typeof value !== 'number' || !Number.isFinite(value)))
    throw new Error(`${SOURCE_ID}: ${searchRow.permit_number} has a non-numeric Value "${value}"`);
  const parsed = contacts.map(toContact).filter((contact) => contact !== null);
  const contractor = parsed.find((contact) => contact.role === 'contractor')?.name ?? null;
  return {
    caseId,
    row: {
      ...searchRow,
      description: text(detail.Description),
      // EnerGov shows 0 when no value was entered.
      valuation_cents: value === null || value === 0 ? null : Math.round(value * 100),
      valuation_kind: value === null || value === 0 ? null : 'estimated',
      contractor_name: contractor,
      contractor_name_norm: normalizeName(contractor),
    },
    contacts: parsed,
  };
}

async function postJson<T>(context: IngestContext, path: string, body: unknown, what: string): Promise<T> {
  const response = await context.fetch(`${API_URL}/${path}`, { method: 'POST', headers: HEADERS, body: JSON.stringify(body) });
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  const answer = (await response.json()) as { Success?: boolean; ErrorMessage?: string; Result?: T | null };
  if (answer.Success !== true || answer.Result === null || answer.Result === undefined)
    throw new Error(`${SOURCE_ID}: ${what} failed${answer.ErrorMessage ? `: ${answer.ErrorMessage}` : ''}`);
  return answer.Result;
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export function windowEnd(scan: Scan): string {
  const end = addDays(scan.from, WINDOW_DAYS - 1);
  return end < scan.to ? end : scan.to;
}

// SearchModule 2 applies the permit date filters (SearchModule 1 ignores them); sorting by number keeps pages stable.
export function searchBody(scan: Scan): unknown {
  const paging = { PageNumber: scan.page, PageSize: PAGE_ROWS, SortBy: 'PermitNumber.keyword', SortAscending: true };
  const criteria = {
    PermitTypeId: 'none',
    PermitStatusId: 'none',
    [`${scan.field}From`]: `${scan.from}T00:00:00`,
    [`${scan.field}To`]: `${windowEnd(scan)}T00:00:00`,
    ...paging,
  };
  const empty = ['Plan', 'Inspection', 'CodeCase', 'Request', 'BusinessLicense', 'ProfessionalLicense', 'License', 'Project'];
  return {
    Keyword: '',
    ExactMatch: true,
    SearchModule: 2,
    FilterModule: 2,
    SearchMainAddress: false,
    PermitCriteria: criteria,
    ...Object.fromEntries(empty.map((module) => [`${module}Criteria`, {}])),
    ...paging,
  };
}

async function searchPage(context: IngestContext, scan: Scan): Promise<SearchResult[]> {
  const result = await postJson<{ EntityResults?: SearchResult[] }>(context, 'search/search', searchBody(scan), 'search');
  if (!Array.isArray(result.EntityResults)) throw new Error(`${SOURCE_ID}: search answer has no EntityResults`);
  return result.EntityResults;
}

async function fetchPermit(context: IngestContext, caseId: string, searchRow: SearchRow): Promise<Permit> {
  const detail = await postJson<Detail>(context, 'permits/permitdetail', { EntityId: caseId, ModuleId: 1 }, `detail of ${caseId}`);
  const contacts = await postJson<Contact[]>(
    context,
    'entity/contacts/search/search',
    { EntityId: caseId, ModuleId: 1, PageNumber: 1, PageSize: 100, SortField: '', IsSortedInAscendingOrder: true },
    `contacts of ${caseId}`,
  );
  if (!Array.isArray(contacts)) throw new Error(`${SOURCE_ID}: contacts of ${caseId} is not a list`);
  return toPermit(caseId, searchRow, detail, contacts);
}

// Returns the case ids whose stored search columns differ from the page's, or that are not stored yet.
async function changedIds(context: IngestContext, rows: Map<string, SearchRow>): Promise<string[]> {
  const ids = [...rows.keys()];
  if (ids.length === 0) return [];
  const { results } = await context.db
    .prepare(
      `SELECT source_record_id, ${SEARCH_COLUMNS.join(', ')} FROM permits
       WHERE source_id = '${SOURCE_ID}' AND source_record_id IN (${ids.map(() => '?').join(', ')})`,
    )
    .bind(...ids)
    .all<SearchRow & { source_record_id: string }>();
  context.budget.queriesLeft -= 1;
  const stored = new Map(results.map((row) => [row.source_record_id, JSON.stringify(SEARCH_COLUMNS.map((column) => row[column]))]));
  return ids.filter((id) => stored.get(id) !== JSON.stringify(SEARCH_COLUMNS.map((column) => (rows.get(id) as SearchRow)[column])));
}

async function permitStatements(context: IngestContext, permit: Permit): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const hash = await contentHash([...values, permit.contacts]);
  const id = permit.caseId;
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id),
    db.prepare(CONTACTS_DELETE).bind(id),
    db.prepare(UPSERT).bind(SOURCE_ID, id, now, now, hash, now, now, ...values),
  ];
  for (const contact of permit.contacts) {
    const norm = normalizeName(contact.name);
    statements.push(db.prepare(CONTACT_INSERT).bind(id, contact.role, contact.roleRaw, contact.name, norm, contact.entityRef));
    if (norm !== null && contact.peopleRole !== null) {
      const kind = contact.isCompany || isBusinessName(contact.name) ? 'business' : 'unknown';
      const sharedKey = contact.entityRef === null ? null : `paulie:${contact.entityRef}`;
      statements.push(db.prepare(PEOPLE_INSERT).bind(id, contact.name, norm, kind, contact.peopleRole, sharedKey, now));
    }
  }
  return statements;
}

async function writePermits(context: IngestContext, permits: Permit[]): Promise<number> {
  let changed = 0;
  for (let start = 0; start < permits.length; start += WRITE_CHUNK) {
    const statements = await Promise.all(permits.slice(start, start + WRITE_CHUNK).map((permit) => permitStatements(context, permit)));
    const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
    context.budget.queriesLeft -= 1;
    changed += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }
  return changed;
}

interface PageResult {
  complete: boolean;
  fetched: number;
  changed: number;
}

// Stores a search page's new or changed permits. Out of time it stores what it fetched and reports the page
// incomplete; rereading the page later skips those, since their stored rows now match.
async function readPage(context: IngestContext, results: SearchResult[], today: string): Promise<PageResult> {
  const rows = new Map<string, SearchRow>();
  for (const result of results) {
    const caseId = text(result.CaseId);
    if (caseId === null) throw new Error(`${SOURCE_ID}: a search result has no CaseId`);
    const row = toSearchRow(result);
    if (isStored(row, today)) rows.set(caseId, row);
  }
  const permits: Permit[] = [];
  let complete = true;
  for (const id of await changedIds(context, rows)) {
    if (!hasBudget(context.budget)) {
      complete = false;
      break;
    }
    permits.push(await fetchPermit(context, id, rows.get(id) as SearchRow));
  }
  return { complete, fetched: permits.length, changed: await writePermits(context, permits) };
}

// Moves a scan past a page: the next page, else the next window, else null when the scan is finished.
export function advance(scan: Scan, rowsRead: number): Scan | null {
  if (rowsRead >= PAGE_ROWS) {
    if (scan.page * PAGE_ROWS >= MAX_WINDOW_ROWS)
      throw new Error(
        `${SOURCE_ID}: ${scan.field} ${scan.from} to ${windowEnd(scan)} has over ${MAX_WINDOW_ROWS} permits; shorten WINDOW_DAYS`,
      );
    return { ...scan, page: scan.page + 1 };
  }
  const from = addDays(windowEnd(scan), 1);
  return from > scan.to ? null : { ...scan, from, page: 1 };
}

function startPass(cursor: Cursor, now: string): Pass {
  const today = centralDate(new Date(now));
  const recent = centralDate(new Date(Date.parse(now) - RECENT_DAYS * DAY_MS));
  const full = cursor.lastFullAt === null || Date.parse(now) - Date.parse(cursor.lastFullAt) >= FULL_PASS_DAYS * DAY_MS;
  const issuedFrom = full || recent < FIRST_ISSUE_DATE ? FIRST_ISSUE_DATE : recent;
  return {
    full,
    startedAt: now,
    scans: [
      { field: 'IssueDate', from: issuedFrom, to: today, page: 1 },
      { field: 'FinalDate', from: recent, to: today, page: 1 },
    ],
  };
}

// Daily: permits issued or finaled in the last 14 days. Every 30 days, and on the first load: every permit issued
// since PAULIE went live. Only permits whose search row is new or changed get their detail and contacts fetched.
export async function ingestSaintPaulPermits(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { lastFullAt: null } : JSON.parse(context.cursor);
  if (cursor.pass === undefined) cursor.pass = startPass(cursor, context.now);
  const pass = cursor.pass;
  const today = centralDate(new Date(context.now));
  let rowsChanged = 0;
  let fetched = 0;
  while (pass.scans.length > 0) {
    if (!hasBudget(context.budget) || fetched >= MAX_DETAILS_PER_RUN) return { done: false, cursor: JSON.stringify(cursor), rowsChanged };
    const results = await searchPage(context, pass.scans[0]);
    const page = await readPage(context, results, today);
    fetched += page.fetched;
    rowsChanged += page.changed;
    if (!page.complete) return { done: false, cursor: JSON.stringify(cursor), rowsChanged };
    const next = advance(pass.scans[0], results.length);
    if (next === null) pass.scans.shift();
    else pass.scans[0] = next;
  }
  const done: Cursor = { lastFullAt: pass.full ? pass.startedAt : cursor.lastFullAt };
  return { done: true, cursor: JSON.stringify(done), rowsChanged };
}

export const saintPaulPermits: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestSaintPaulPermits };
