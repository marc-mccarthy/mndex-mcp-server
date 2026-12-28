import { apiUrl, type SearchAddress, street } from './energov-permits.js';
import { centralDate, contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { SITE } from './saint-paul-permits.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

const SOURCE_ID = 'saint-paul-licenses';
const COUNTY_FIPS = '27123';
export const PAGE_ROWS = 100;
// The search returns nothing past its 10,000th row, so a window that reaches it is split in two.
export const MAX_WINDOW_ROWS = 10_000;
export const RECENT_DAYS = 45;
export const FULL_PASS_DAYS = 30;
export const FIRST_DATE = '1900-01-01';
// One card detail call per new or changed competency card keeps a run far under 10,000 subrequests.
export const MAX_DETAILS_PER_RUN = 400;
// About eight statements per license keeps a batch near 400; each batch is one D1 query.
const WRITE_CHUNK = 50;
// Fifty ids plus the time stay under D1's 100 bound parameters.
const TOUCH_CHUNK = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const BUSINESS_MODULE = 8;
const CARD_MODULE = 9;

export interface SearchResult {
  CaseId: string | null;
  CaseNumber: string | null;
  CaseType: string | null;
  CaseWorkclass: string | null;
  CaseStatus: string | null;
  IssueDate: string | null;
  ApplyDate: string | null;
  ExpireDate: string | null;
  Address: (SearchAddress & { PostalCode?: string | null }) | null;
  ModuleName: number | null;
  MainParcel: string | null;
  DBA: string | null;
  LicenseYear: number | null;
  CompanyName: string | null;
  CompanyTypeName: string | null;
  TaxID: string | null;
  OpenedDate: string | null;
  ClosedDate: string | null;
  BusinessId: string | null;
  BusinessStatus: string | null;
}

export interface CardDetail {
  LicenseHolder?: string | null;
  FirstName?: string | null;
  MiddleName?: string | null;
  LastName?: string | null;
}

// Columns the search row fills; a license whose stored values differ is new or changed.
export const COLUMNS = [
  'license_number',
  'agency_id',
  'city_name',
  'county_fips',
  'category',
  'license_type',
  'license_subtype',
  'name',
  'name_norm',
  'dba_name',
  'dba_name_norm',
  'entity_form',
  'status',
  'status_raw',
  'applied_on',
  'issued_on',
  'expires_on',
  'address',
  'address_norm',
  'zip',
  'county_pin',
  'state_pin',
  'tax_id',
  'business_ref',
  'details',
  'detail_url',
] as const;
export type LicenseRow = Record<(typeof COLUMNS)[number], string | null>;

export interface Holder {
  name: string;
  isPerson: boolean;
}

export interface License {
  caseId: string;
  row: LicenseRow;
  holder: Holder | null;
}

export interface Window {
  from: string;
  to: string;
  page: number;
}

interface Pass {
  full: boolean;
  startedAt: string;
  windows: Window[];
}

// Between passes the cursor keeps when the last full pass started; during one, the pass too.
interface Cursor {
  lastFullAt: string | null;
  pass?: Pass;
}

interface SearchAnswer {
  EntityResults?: SearchResult[];
  TotalFound?: number;
  LicensesFound?: number;
}

const UPSERT =
  recordUpsert(`INSERT INTO business_licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
  changed_at, ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN business_licenses.content_hash = excluded.content_hash THEN business_licenses.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

const THIS_LICENSE = `FROM business_licenses WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'business_licenses' AND record_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACTS_DELETE = `DELETE FROM license_contacts WHERE business_license_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACT_INSERT = `INSERT INTO license_contacts (source_id, business_license_id, role, name, name_norm)
  SELECT source_id, id, 'holder', ?2, ?3 ${THIS_LICENSE}`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'business_licenses', id, ?6, source_id, source_as_of, ?7 ${THIS_LICENSE}`;

const STATUS: Record<string, string> = { Active: 'active', Issued: 'active', Expired: 'expired', Withdrawn: 'cancelled' };

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

// Search dates are Central wall-clock times without a zone, so their first ten characters are the local date.
function localDate(value: string | null, field: string, number: string): string | null {
  const trimmed = text(value);
  if (trimmed === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) throw new Error(`${SOURCE_ID}: ${number} has an unreadable ${field} "${trimmed}"`);
  return trimmed.slice(0, 10);
}

export function category(type: string | null): string {
  if (type === null) return 'other';
  if (/competency card/i.test(type)) return 'trade_card';
  if (/liquor/i.test(type)) return 'liquor';
  if (/food/i.test(type)) return 'food';
  if (/tobacco/i.test(type)) return 'tobacco';
  if (/rental/i.test(type)) return 'rental';
  return 'other';
}

function details(entries: Record<string, string | number | null>): string | null {
  const kept = Object.entries(entries).filter(([, value]) => value !== null);
  return kept.length === 0 ? null : JSON.stringify(Object.fromEntries(kept));
}

export function toRow(result: SearchResult): LicenseRow {
  const number = text(result.CaseNumber);
  if (number === null) throw new Error(`${SOURCE_ID}: case ${result.CaseId} has no CaseNumber`);
  const statusRaw = text(result.CaseStatus);
  const address = street(result.Address);
  const parcel = text(result.MainParcel);
  const name = text(result.CompanyName);
  const dba = text(result.DBA);
  const date = (value: string | null, field: string) => localDate(value, field, number);
  const isBusiness = result.ModuleName === BUSINESS_MODULE;
  return {
    license_number: number,
    agency_id: SITE.agencyId,
    city_name: SITE.city,
    county_fips: COUNTY_FIPS,
    category: category(text(result.CaseType)),
    license_type: text(result.CaseType),
    license_subtype: text(result.CaseWorkclass),
    name,
    name_norm: normalizeName(name),
    dba_name: dba,
    dba_name_norm: normalizeName(dba),
    entity_form: text(result.CompanyTypeName),
    status: statusRaw === null ? 'other' : (STATUS[statusRaw] ?? 'other'),
    status_raw: statusRaw,
    applied_on: date(result.ApplyDate, 'ApplyDate'),
    issued_on: date(result.IssueDate, 'IssueDate'),
    expires_on: date(result.ExpireDate, 'ExpireDate'),
    address: address.full,
    // Without a house number a street name matches every parcel on it. A card's address is its company's, often in
    // another city written short (MPLS), so only a business license's Saint Paul premises is normalized.
    address_norm:
      isBusiness && address.withoutUnit !== null && /^\d/.test(address.withoutUnit)
        ? normalizeAddress(address.withoutUnit, SITE.city)
        : null,
    zip: text(result.Address?.PostalCode ?? null),
    county_pin: parcel,
    state_pin: parcel !== null && /^\d{12}$/.test(parcel) ? `${COUNTY_FIPS}-${parcel}` : null,
    tax_id: text(result.TaxID),
    business_ref: text(result.BusinessId),
    details: details({
      license_year: result.LicenseYear ?? null,
      business_status: text(result.BusinessStatus),
      business_opened_on: date(result.OpenedDate, 'OpenedDate'),
      business_closed_on: date(result.ClosedDate, 'ClosedDate'),
    }),
    // Only the business license page route is confirmed; competency cards get no link.
    detail_url: isBusiness ? `${SITE.selfServiceUrl}#/businessLicense/${result.CaseId}` : null,
  };
}

export function toHolder(detail: CardDetail): Holder | null {
  const parts = [detail.FirstName, detail.MiddleName, detail.LastName].map(text).filter((part) => part !== null);
  const name = text(detail.LicenseHolder) ?? text(parts.join(' '));
  return name === null ? null : { name, isPerson: parts.length > 0 };
}

function headers(): Record<string, string> {
  return { tenantid: '1', tenantname: SITE.tenant, 'tyler-tenanturl': SITE.tenant, 'content-type': 'application/json' };
}

async function answerOf<T>(response: Response, what: string): Promise<T> {
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  const answer = (await response.json()) as { Success?: boolean; ErrorMessage?: string; Result?: T | null };
  if (answer.Success !== true || answer.Result === null || answer.Result === undefined)
    throw new Error(`${SOURCE_ID}: ${what} failed${answer.ErrorMessage ? `: ${answer.ErrorMessage}` : ''}`);
  return answer.Result;
}

// SearchModule 10 applies the license date filters; sorting by number keeps pages stable.
export function searchBody(window: Window | null, pageSize = PAGE_ROWS): unknown {
  const paging = { PageNumber: window?.page ?? 1, PageSize: pageSize, SortBy: 'LicenseNumber.keyword', SortAscending: true };
  const criteria = {
    ...Object.fromEntries(
      ['LicenseTypeId', 'LicenseClassId', 'LicenseStatusId', 'BusinessStatusId', 'CompanyTypeId', 'BusinessTypeId'].map((key) => [
        key,
        'none',
      ]),
    ),
    ApplicationDateFrom: window === null ? null : `${window.from}T00:00:00`,
    ApplicationDateTo: window === null ? null : `${window.to}T00:00:00`,
    ...paging,
  };
  const empty = ['Plan', 'Permit', 'Inspection', 'CodeCase', 'Request', 'BusinessLicense', 'ProfessionalLicense', 'Project'];
  return {
    Keyword: '',
    ExactMatch: true,
    SearchModule: window === null ? 1 : 10,
    FilterModule: 10,
    SearchMainAddress: false,
    LicenseCriteria: criteria,
    ...Object.fromEntries(empty.map((module) => [`${module}Criteria`, {}])),
    ...paging,
  };
}

async function search(context: IngestContext, body: unknown, what: string): Promise<SearchAnswer> {
  const response = await context.fetch(`${apiUrl(SITE)}/search/search`, { method: 'POST', headers: headers(), body: JSON.stringify(body) });
  return answerOf<SearchAnswer>(response, what);
}

async function fetchHolder(context: IngestContext, caseId: string): Promise<Holder | null> {
  const response = await context.fetch(`${apiUrl(SITE)}/licenses/professional/${caseId}`, { headers: headers() });
  return toHolder(await answerOf<CardDetail>(response, `card ${caseId}`));
}

function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);

export function split(window: Window, total: number): [Window, Window] {
  if (window.from >= window.to)
    throw new Error(`${SOURCE_ID}: ${total} licenses applied for on ${window.from} reaches the ${MAX_WINDOW_ROWS}-row search limit`);
  const mid = addDays(window.from, Math.floor(daysBetween(window.from, window.to) / 2));
  return [
    { from: window.from, to: mid, page: 1 },
    { from: addDays(mid, 1), to: window.to, page: 1 },
  ];
}

// The next page, or null when the window is finished.
export function nextPage(window: Window, rowsRead: number): Window | null {
  if (rowsRead < PAGE_ROWS) return null;
  if (window.page * PAGE_ROWS >= MAX_WINDOW_ROWS)
    throw new Error(`${SOURCE_ID}: ${window.from} to ${window.to} grew past ${MAX_WINDOW_ROWS} licenses during the scan`);
  return { ...window, page: window.page + 1 };
}

interface Stored {
  source_record_id: string;
  removed_at: string | null;
}

// Returns the case ids whose stored search columns differ from the page's, that are removed, or not stored yet.
async function changedIds(context: IngestContext, rows: Map<string, LicenseRow>): Promise<Set<string>> {
  const ids = [...rows.keys()];
  if (ids.length === 0) return new Set();
  const { results } = await context.db
    .prepare(
      `SELECT source_record_id, removed_at, ${COLUMNS.join(', ')} FROM business_licenses
       WHERE source_id = '${SOURCE_ID}' AND source_record_id IN (${ids.map(() => '?').join(', ')})`,
    )
    .bind(...ids)
    .all<LicenseRow & Stored>();
  context.budget.queriesLeft -= 1;
  const key = (row: LicenseRow) => JSON.stringify(COLUMNS.map((column) => row[column]));
  const stored = new Map(results.filter((row) => row.removed_at === null).map((row) => [row.source_record_id, key(row)]));
  return new Set(ids.filter((id) => stored.get(id) !== key(rows.get(id) as LicenseRow)));
}

function person(context: IngestContext, id: string, name: string, kind: string, role: string, sharedKey: string | null) {
  const norm = normalizeName(name);
  if (norm === null) return [];
  return [context.db.prepare(PEOPLE_INSERT).bind(id, name, norm, kind, role, sharedKey, context.now)];
}

async function licenseStatements(context: IngestContext, license: License): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const { row, holder, caseId } = license;
  const values = COLUMNS.map((column) => row[column]);
  const hash = await contentHash([...values, holder]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(caseId),
    db.prepare(CONTACTS_DELETE).bind(caseId),
    ...upsertStatements(db, UPSERT, SOURCE_ID, caseId, now, now, hash, now, now, ...values),
  ];
  const sharedKey = row.business_ref === null ? null : `stp-business:${row.business_ref}`;
  const kind = (name: string) => (isBusinessName(name) ? 'business' : 'unknown');
  if (row.name !== null) statements.push(...person(context, caseId, row.name, kind(row.name), 'business_licensee', sharedKey));
  if (row.dba_name !== null && row.dba_name_norm !== row.name_norm)
    statements.push(...person(context, caseId, row.dba_name, kind(row.dba_name), 'business_dba', sharedKey));
  if (holder !== null) {
    statements.push(db.prepare(CONTACT_INSERT).bind(caseId, holder.name, normalizeName(holder.name)));
    statements.push(...person(context, caseId, holder.name, holder.isPerson ? 'person' : kind(holder.name), 'card_holder', null));
  }
  return statements;
}

async function writeLicenses(context: IngestContext, licenses: License[]): Promise<number> {
  let changed = 0;
  for (let start = 0; start < licenses.length; start += WRITE_CHUNK) {
    const chunk = licenses.slice(start, start + WRITE_CHUNK);
    const statements = await Promise.all(chunk.map((license) => licenseStatements(context, license)));
    const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
    context.budget.queriesLeft -= 1;
    changed += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }
  return changed;
}

// Unchanged licenses are only marked seen, so the full pass does not count them as removed.
async function touch(context: IngestContext, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const statements: D1PreparedStatement[] = [];
  for (let start = 0; start < ids.length; start += TOUCH_CHUNK) {
    const chunk = ids.slice(start, start + TOUCH_CHUNK);
    statements.push(
      context.db
        .prepare(
          `UPDATE business_licenses SET fetched_at = ?1, source_as_of = ?1
           WHERE source_id = '${SOURCE_ID}' AND source_record_id IN (${chunk.map((_, index) => `?${index + 2}`).join(', ')})`,
        )
        .bind(context.now, ...chunk),
    );
  }
  await context.db.batch(statements);
  context.budget.queriesLeft -= 1;
}

interface PageResult {
  complete: boolean;
  fetched: number;
  changed: number;
}

// Stores a page's new or changed licenses, fetching each changed card's holder. Out of time or detail calls it stores
// what it has and reports the page incomplete; rereading the page later skips those, since their stored rows now match.
async function readPage(context: IngestContext, results: SearchResult[], detailsLeft: number): Promise<PageResult> {
  const rows = new Map<string, LicenseRow>();
  const modules = new Map<string, number | null>();
  for (const result of results) {
    const caseId = text(result.CaseId);
    if (caseId === null) throw new Error(`${SOURCE_ID}: a search result has no CaseId`);
    rows.set(caseId, toRow(result));
    modules.set(caseId, result.ModuleName);
  }
  const changed = await changedIds(context, rows);
  await touch(
    context,
    [...rows.keys()].filter((id) => !changed.has(id)),
  );
  const licenses: License[] = [];
  let fetched = 0;
  let complete = true;
  for (const caseId of changed) {
    const isCard = modules.get(caseId) === CARD_MODULE;
    if (isCard && (!hasBudget(context.budget) || fetched >= detailsLeft)) {
      complete = false;
      continue;
    }
    const holder = isCard ? await fetchHolder(context, caseId) : null;
    if (isCard) fetched += 1;
    licenses.push({ caseId, row: rows.get(caseId) as LicenseRow, holder });
  }
  return { complete, fetched, changed: await writeLicenses(context, licenses) };
}

function startPass(cursor: Cursor, now: string): Pass {
  const tomorrow = addDays(centralDate(new Date(now)), 1);
  const full = cursor.lastFullAt === null || Date.parse(now) - Date.parse(cursor.lastFullAt) >= FULL_PASS_DAYS * DAY_MS;
  const from = full ? FIRST_DATE : addDays(tomorrow, -RECENT_DAYS - 1);
  return { full, startedAt: now, windows: [{ from, to: tomorrow, page: 1 }] };
}

// Every license the search lists must have been seen before the rest are marked removed; a license with no
// application date would be missing from every window.
async function finishFullPass(context: IngestContext, startedAt: string): Promise<number> {
  const { db, now } = context;
  const answer = await search(context, searchBody(null, 1), 'license count');
  const total = answer.LicensesFound;
  if (typeof total !== 'number' || total <= 0) throw new Error(`${SOURCE_ID}: license count answer has no LicensesFound`);
  const seen = (await db
    .prepare(`SELECT COUNT(*) AS n FROM business_licenses WHERE source_id = '${SOURCE_ID}' AND fetched_at >= ?1`)
    .bind(startedAt)
    .first<{ n: number }>()) as { n: number };
  context.budget.queriesLeft -= 1;
  const count = seen.n;
  if (count < total)
    throw new Error(
      `${SOURCE_ID}: the full pass saw ${count} of ${total} licenses (some may have no application date); refusing to mark the rest removed`,
    );
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'business_licenses' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM business_licenses WHERE ${gone})`)
      .bind(startedAt, now),
    db.prepare(`UPDATE business_licenses SET removed_at = ?2 WHERE ${gone}`).bind(startedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes;
}

// Daily: licenses applied for or renewed in the last 45 days. Every 30 days, and on the first load: every license,
// oldest application first, so one renewed mid-pass moves to a window not yet read; then the ones not seen are removed.
export async function ingestSaintPaulLicenses(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { lastFullAt: null } : JSON.parse(context.cursor);
  if (cursor.pass === undefined) cursor.pass = startPass(cursor, context.now);
  const pass = cursor.pass;
  let rowsChanged = 0;
  let fetched = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  while (pass.windows.length > 0) {
    if (!hasBudget(context.budget) || fetched >= MAX_DETAILS_PER_RUN) return pause();
    const window = pass.windows[0];
    const answer = await search(context, searchBody(window), `search ${window.from} to ${window.to}`);
    if (!Array.isArray(answer.EntityResults)) throw new Error(`${SOURCE_ID}: search answer has no EntityResults`);
    if (typeof answer.TotalFound !== 'number') throw new Error(`${SOURCE_ID}: search answer has no TotalFound`);
    // A window of exactly the limit is split too, since its last page cannot be told from one that kept growing.
    if (window.page === 1 && answer.TotalFound >= MAX_WINDOW_ROWS) {
      pass.windows.splice(0, 1, ...split(window, answer.TotalFound));
      continue;
    }
    const page = await readPage(context, answer.EntityResults, MAX_DETAILS_PER_RUN - fetched);
    fetched += page.fetched;
    rowsChanged += page.changed;
    if (!page.complete) return pause();
    const next = nextPage(window, answer.EntityResults.length);
    if (next === null) pass.windows.shift();
    else pass.windows[0] = next;
  }
  if (pass.full) rowsChanged += await finishFullPass(context, pass.startedAt);
  const done: Cursor = { lastFullAt: pass.full ? pass.startedAt : cursor.lastFullAt };
  return { done: true, cursor: JSON.stringify(done), rowsChanged };
}

export const saintPaulLicenses: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestSaintPaulLicenses };
