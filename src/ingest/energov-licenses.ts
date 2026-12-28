import { type Contact, type SearchAddress, street, toContact } from './energov-permits.js';
import { contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { category as typeCategory } from './saint-paul-licenses.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

// One Tyler EnerGov Self Service license search whose license contacts are public.
export interface EnergovLicenseSite {
  id: string;
  selfServiceUrl: string;
  tenant: string;
  agencyId: string;
  city: string;
  countyFips: string;
  // A MainParcel of exactly this many digits is the county PIN that state_pin is built from.
  pinDigits: number;
  // The prefix of the site's EnerGov permit contacts, so one contact's people_index rows share a key across both.
  sharedKeyPrefix: string;
  intervalHours: number;
}

export const PAGE_ROWS = 100;
// The search returns nothing past its 10,000th row.
export const MAX_ROWS = 10_000;
// One contacts call per new or changed license keeps a run far under 10,000 subrequests.
export const MAX_CONTACT_CALLS_PER_RUN = 400;
// A pass that misses rows the search still lists starts over this many times before it fails.
export const MAX_RESTARTS = 2;
// About eleven statements per license keeps a batch near 550; each batch is one D1 query.
const WRITE_CHUNK = 50;
const TOUCH_CHUNK = 50;
const BUSINESS_MODULE = 8;
// Dog licenses: a household's pet, not a business.
const DOG_MODULE = 9;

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

type ContactRole = 'owner' | 'applicant' | 'other';

export interface LicenseContact {
  role: ContactRole;
  roleRaw: string | null;
  name: string;
  isCompany: boolean;
  entityRef: string | null;
}

interface License {
  caseId: string;
  row: LicenseRow;
  contacts: LicenseContact[];
}

interface Pass {
  // Null until a restarted pass's first run, so rows the failed pass touched in its last tick do not count as seen.
  startedAt: string | null;
  page: number;
  // Dog licenses read on finished pages; the search counts them in TotalFound.
  skipped: number;
  restarts: number;
}

interface SearchAnswer {
  EntityResults?: SearchResult[];
  TotalFound?: number;
}

const STATUS: Record<string, string> = {
  Issued: 'active',
  Active: 'active',
  'Submitted - Online': 'pending',
  Submitted: 'pending',
  'In Review': 'pending',
  'Fees Due': 'pending',
  // Cottage Grove's 2007 rental licenses still read Fees Paid, as do licenses not yet issued: it says neither.
  'Fees Paid': 'other',
  Expired: 'expired',
  Void: 'cancelled',
  Withdrawn: 'cancelled',
};

const PREFIX_CATEGORY: Record<string, string> = { RENT: 'rental', LIQ: 'liquor', LIQUOR: 'liquor', FOOD: 'food' };

const UPSERT =
  recordUpsert(`INSERT INTO business_licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
  changed_at, ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN business_licenses.content_hash = excluded.content_hash THEN business_licenses.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

const THIS_LICENSE = 'FROM business_licenses WHERE source_id = ?1 AND source_record_id = ?2';
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'business_licenses' AND record_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACTS_DELETE = `DELETE FROM license_contacts WHERE business_license_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACT_INSERT = `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm)
  SELECT source_id, id, ?3, ?4, ?5, ?6 ${THIS_LICENSE}`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?3, ?4, ?5, ?6, 'business_licenses', id, ?7, source_id, source_as_of, ?8 ${THIS_LICENSE}`;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

// Search dates are Central wall-clock times without a zone, so their first ten characters are the local date.
function localDate(site: EnergovLicenseSite, value: string | null, field: string, number: string): string | null {
  const trimmed = text(value);
  if (trimmed === null) return null;
  if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) throw new Error(`${site.id}: ${number} has an unreadable ${field} "${trimmed}"`);
  return trimmed.slice(0, 10);
}

export function category(type: string | null, number: string): string {
  if (type !== null) return typeCategory(type);
  return PREFIX_CATEGORY[number.split('-')[0].toUpperCase()] ?? 'other';
}

function details(entries: Record<string, string | number | null>): string | null {
  const kept = Object.entries(entries).filter(([, value]) => value !== null);
  return kept.length === 0 ? null : JSON.stringify(Object.fromEntries(kept));
}

export function toRow(site: EnergovLicenseSite, result: SearchResult): LicenseRow {
  const number = text(result.CaseNumber);
  if (number === null) throw new Error(`${site.id}: case ${result.CaseId} has no CaseNumber`);
  const statusRaw = text(result.CaseStatus);
  const address = street(result.Address);
  const parcel = text(result.MainParcel);
  const name = text(result.CompanyName);
  const dba = text(result.DBA);
  const type = text(result.CaseType);
  const date = (value: string | null, field: string) => localDate(site, value, field, number);
  const expires = date(result.ExpireDate, 'ExpireDate');
  return {
    license_number: number,
    agency_id: site.agencyId,
    city_name: site.city,
    county_fips: site.countyFips,
    category: category(type, number),
    license_type: type,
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
    // A pending license carries the placeholder 2999-01-01.
    expires_on: expires?.startsWith('2999-') ? null : expires,
    address: address.full,
    // Without a house number a street name matches every parcel on it.
    address_norm: address.withoutUnit !== null && /^\d/.test(address.withoutUnit) ? normalizeAddress(address.withoutUnit, site.city) : null,
    zip: text(result.Address?.PostalCode ?? null),
    county_pin: parcel,
    state_pin: parcel !== null && new RegExp(`^\\d{${site.pinDigits}}$`).test(parcel) ? `${site.countyFips}-${parcel}` : null,
    tax_id: text(result.TaxID),
    business_ref: text(result.BusinessId),
    details: details({
      license_year: result.LicenseYear ?? null,
      business_status: text(result.BusinessStatus),
      business_opened_on: date(result.OpenedDate, 'OpenedDate'),
      business_closed_on: date(result.ClosedDate, 'ClosedDate'),
    }),
    detail_url: `${site.selfServiceUrl}#/businessLicense/${result.CaseId}`,
  };
}

function contactRole(type: string | null): ContactRole {
  if (type !== null && /^owner$/i.test(type)) return 'owner';
  if (type !== null && /^applicant$/i.test(type)) return 'applicant';
  return 'other';
}

// One entry per role and name: the same person listed twice under one role names them once.
export function toContacts(contacts: Contact[]): LicenseContact[] {
  const kept = new Map<string, LicenseContact>();
  for (const contact of contacts) {
    const parsed = toContact(contact);
    if (parsed === null) continue;
    const role = contactRole(parsed.roleRaw);
    const key = JSON.stringify([role, parsed.roleRaw, normalizeName(parsed.name)]);
    if (!kept.has(key))
      kept.set(key, { role, roleRaw: parsed.roleRaw, name: parsed.name, isCompany: parsed.isCompany, entityRef: parsed.entityRef });
  }
  return [...kept.values()];
}

// `empty` is the answer for StatusCode 204, which EnerGov sends with Success false when a record has no contacts.
async function postJson<T>(
  site: EnergovLicenseSite,
  context: IngestContext,
  path: string,
  body: unknown,
  what: string,
  empty?: T,
): Promise<T> {
  const headers = { tenantid: '1', tenantname: site.tenant, 'tyler-tenanturl': site.tenant, 'content-type': 'application/json' };
  const response = await context.fetch(`${site.selfServiceUrl}/api/energov/${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${site.id}: ${what} answered HTTP ${response.status}`);
  const answer = (await response.json()) as { Success?: boolean; ErrorMessage?: string; Result?: T | null; StatusCode?: number };
  if (empty !== undefined && answer.StatusCode === 204) return empty;
  if (answer.Success !== true || answer.Result === null || answer.Result === undefined)
    throw new Error(`${site.id}: ${what} failed${answer.ErrorMessage ? `: ${answer.ErrorMessage}` : ''}`);
  return answer.Result;
}

// SearchModule 1 lists every license with no filter; sorting by number keeps pages stable.
export function searchBody(page: number): unknown {
  const paging = { PageNumber: page, PageSize: PAGE_ROWS, SortBy: 'LicenseNumber.keyword', SortAscending: true };
  const criteria = {
    ...Object.fromEntries(
      ['LicenseTypeId', 'LicenseClassId', 'LicenseStatusId', 'BusinessStatusId', 'CompanyTypeId', 'BusinessTypeId'].map((key) => [
        key,
        'none',
      ]),
    ),
    ...paging,
  };
  const empty = ['Plan', 'Permit', 'Inspection', 'CodeCase', 'Request', 'BusinessLicense', 'ProfessionalLicense', 'Project'];
  return {
    Keyword: '',
    ExactMatch: true,
    SearchModule: 1,
    FilterModule: 10,
    SearchMainAddress: false,
    LicenseCriteria: criteria,
    ...Object.fromEntries(empty.map((module) => [`${module}Criteria`, {}])),
    ...paging,
  };
}

async function searchPage(site: EnergovLicenseSite, context: IngestContext, page: number): Promise<Required<SearchAnswer>> {
  const answer = await postJson<SearchAnswer>(site, context, 'search/search', searchBody(page), `search page ${page}`);
  if (!Array.isArray(answer.EntityResults)) throw new Error(`${site.id}: search answer has no EntityResults`);
  if (typeof answer.TotalFound !== 'number') throw new Error(`${site.id}: search answer has no TotalFound`);
  return { EntityResults: answer.EntityResults, TotalFound: answer.TotalFound };
}

async function fetchContacts(site: EnergovLicenseSite, context: IngestContext, caseId: string): Promise<LicenseContact[]> {
  const contacts = await postJson<Contact[]>(
    site,
    context,
    'entity/contacts/search/search',
    { EntityId: caseId, ModuleId: BUSINESS_MODULE, PageNumber: 1, PageSize: 100, SortField: '', IsSortedInAscendingOrder: true },
    `contacts of ${caseId}`,
    [],
  );
  if (!Array.isArray(contacts)) throw new Error(`${site.id}: contacts of ${caseId} is not a list`);
  return toContacts(contacts);
}

interface Stored {
  source_record_id: string;
  removed_at: string | null;
}

// Returns the case ids whose stored search columns differ from the page's, that are removed, or not stored yet.
async function changedIds(site: EnergovLicenseSite, context: IngestContext, rows: Map<string, LicenseRow>): Promise<Set<string>> {
  const ids = [...rows.keys()];
  if (ids.length === 0) return new Set();
  // The source id is written into the SQL so a full page of ids stays within D1's 100 bound parameters.
  const { results } = await context.db
    .prepare(
      `SELECT source_record_id, removed_at, ${COLUMNS.join(', ')} FROM business_licenses
       WHERE source_id = '${site.id}' AND source_record_id IN (${ids.map(() => '?').join(', ')})`,
    )
    .bind(...ids)
    .all<LicenseRow & Stored>();
  context.budget.queriesLeft -= 1;
  const key = (row: LicenseRow) => JSON.stringify(COLUMNS.map((column) => row[column]));
  const stored = new Map(results.filter((row) => row.removed_at === null).map((row) => [row.source_record_id, key(row)]));
  return new Set(ids.filter((id) => stored.get(id) !== key(rows.get(id) as LicenseRow)));
}

const kindOf = (name: string) => (isBusinessName(name) ? 'business' : 'unknown');

async function licenseStatements(site: EnergovLicenseSite, context: IngestContext, license: License): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const { row, contacts, caseId } = license;
  const values = COLUMNS.map((column) => row[column]);
  const hash = await contentHash([...values, contacts]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(site.id, caseId),
    db.prepare(CONTACTS_DELETE).bind(site.id, caseId),
    ...upsertStatements(db, UPSERT, site.id, caseId, now, now, hash, now, now, ...values),
  ];
  const person = (name: string, norm: string | null, kind: string, role: string, sharedKey: string | null) => {
    if (norm !== null) statements.push(db.prepare(PEOPLE_INSERT).bind(site.id, caseId, name, norm, kind, role, sharedKey, now));
  };
  const businessKey = row.business_ref === null ? null : `${site.sharedKeyPrefix}-business:${row.business_ref}`;
  if (row.name !== null) person(row.name, row.name_norm, kindOf(row.name), 'business_licensee', businessKey);
  if (row.dba_name !== null && row.dba_name_norm !== row.name_norm)
    person(row.dba_name, row.dba_name_norm, kindOf(row.dba_name), 'business_dba', businessKey);
  for (const contact of contacts) {
    const norm = normalizeName(contact.name);
    statements.push(db.prepare(CONTACT_INSERT).bind(site.id, caseId, contact.role, contact.roleRaw, contact.name, norm));
    if (contact.role === 'other') continue;
    const kind = contact.isCompany ? 'business' : kindOf(contact.name);
    const sharedKey = contact.entityRef === null ? null : `${site.sharedKeyPrefix}:${contact.entityRef}`;
    person(contact.name, norm, kind, contact.role === 'owner' ? 'license_owner' : 'license_applicant', sharedKey);
  }
  return statements;
}

async function writeLicenses(site: EnergovLicenseSite, context: IngestContext, licenses: License[]): Promise<number> {
  let changed = 0;
  for (let start = 0; start < licenses.length; start += WRITE_CHUNK) {
    const chunk = licenses.slice(start, start + WRITE_CHUNK);
    const statements = await Promise.all(chunk.map((license) => licenseStatements(site, context, license)));
    const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
    context.budget.queriesLeft -= 1;
    changed += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }
  return changed;
}

// Unchanged licenses are only marked seen, so the pass does not count them as removed.
async function touch(site: EnergovLicenseSite, context: IngestContext, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const statements: D1PreparedStatement[] = [];
  for (let start = 0; start < ids.length; start += TOUCH_CHUNK) {
    const chunk = ids.slice(start, start + TOUCH_CHUNK);
    statements.push(
      context.db
        .prepare(
          `UPDATE business_licenses SET fetched_at = ?1, source_as_of = ?1
           WHERE source_id = '${site.id}' AND source_record_id IN (${chunk.map((_, index) => `?${index + 2}`).join(', ')})`,
        )
        .bind(context.now, ...chunk),
    );
  }
  await context.db.batch(statements);
  context.budget.queriesLeft -= 1;
}

interface PageResult {
  complete: boolean;
  calls: number;
  changed: number;
  skipped: number;
}

// Stores a page's new or changed licenses with their contacts. Out of time or contact calls it stores what it has and
// reports the page incomplete; rereading the page later skips those, since their stored rows now match.
async function readPage(site: EnergovLicenseSite, context: IngestContext, results: SearchResult[], callsLeft: number): Promise<PageResult> {
  const rows = new Map<string, LicenseRow>();
  let skipped = 0;
  for (const result of results) {
    const caseId = text(result.CaseId);
    if (caseId === null) throw new Error(`${site.id}: a search result has no CaseId`);
    if (result.ModuleName === DOG_MODULE) {
      skipped += 1;
      continue;
    }
    if (result.ModuleName !== BUSINESS_MODULE)
      throw new Error(`${site.id}: ${result.CaseNumber} has an unknown ModuleName ${result.ModuleName}`);
    rows.set(caseId, toRow(site, result));
  }
  const changed = await changedIds(site, context, rows);
  await touch(
    site,
    context,
    [...rows.keys()].filter((id) => !changed.has(id)),
  );
  const licenses: License[] = [];
  let complete = true;
  for (const caseId of changed) {
    if (!hasBudget(context.budget) || licenses.length >= callsLeft) {
      complete = false;
      break;
    }
    licenses.push({ caseId, row: rows.get(caseId) as LicenseRow, contacts: await fetchContacts(site, context, caseId) });
  }
  return { complete, calls: licenses.length, changed: await writeLicenses(site, context, licenses), skipped };
}

const newPass = (startedAt: string | null, restarts: number): Pass => ({ startedAt, page: 1, skipped: 0, restarts });

// Marks the licenses this pass did not see removed, once it saw every row the search lists. A license numbered before
// the current page and added mid-pass shifts a row past the pass; then the pass starts over instead.
async function finishPass(
  site: EnergovLicenseSite,
  context: IngestContext,
  pass: Pass & { startedAt: string },
  total: number,
): Promise<number | null> {
  const { db, now } = context;
  const seen = (await db
    .prepare('SELECT COUNT(*) AS n FROM business_licenses WHERE source_id = ?1 AND fetched_at >= ?2')
    .bind(site.id, pass.startedAt)
    .first<{ n: number }>()) as { n: number };
  context.budget.queriesLeft -= 1;
  if (seen.n + pass.skipped < total) {
    if (pass.restarts < MAX_RESTARTS) return null;
    throw new Error(
      `${site.id}: ${pass.restarts + 1} passes in a row saw fewer licenses than the search lists (last: ${seen.n} stored and ${pass.skipped} skipped of ${total}); refusing to mark the rest removed`,
    );
  }
  const gone = 'source_id = ?1 AND removed_at IS NULL AND fetched_at < ?2';
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?3 WHERE record_table = 'business_licenses' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM business_licenses WHERE ${gone})`)
      .bind(site.id, pass.startedAt, now),
    db.prepare(`UPDATE business_licenses SET removed_at = ?3 WHERE ${gone}`).bind(site.id, pass.startedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes;
}

// Each run reads the whole license search, oldest page first, resuming from its cursor; licenses no longer listed are
// marked removed at the end. Only new or changed licenses get their contacts fetched.
export async function ingestEnergovLicenses(site: EnergovLicenseSite, context: IngestContext): Promise<IngestResult> {
  const parsed: Pass = context.cursor === null ? newPass(context.now, 0) : JSON.parse(context.cursor);
  const pass = { ...parsed, startedAt: parsed.startedAt ?? context.now };
  let rowsChanged = 0;
  let calls = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(pass), rowsChanged });
  for (;;) {
    if (!hasBudget(context.budget) || calls >= MAX_CONTACT_CALLS_PER_RUN) return pause();
    const answer = await searchPage(site, context, pass.page);
    if (answer.TotalFound > MAX_ROWS)
      throw new Error(`${site.id}: the search lists ${answer.TotalFound} licenses, past its ${MAX_ROWS}-row paging limit`);
    const page = await readPage(site, context, answer.EntityResults, MAX_CONTACT_CALLS_PER_RUN - calls);
    calls += page.calls;
    rowsChanged += page.changed;
    if (!page.complete) return pause();
    pass.skipped += page.skipped;
    if (answer.EntityResults.length === PAGE_ROWS && pass.page * PAGE_ROWS < answer.TotalFound) {
      pass.page += 1;
      continue;
    }
    const removed = await finishPass(site, context, pass, answer.TotalFound);
    if (removed === null) return { done: false, cursor: JSON.stringify(newPass(null, pass.restarts + 1)), rowsChanged };
    return { done: true, cursor: null, rowsChanged: rowsChanged + removed };
  }
}

export function energovLicensesSource(site: EnergovLicenseSite): IngestSource {
  return { id: site.id, intervalHours: site.intervalHours, run: (context) => ingestEnergovLicenses(site, context) };
}
