import {
  type AccelaSearchSite,
  addressNorm,
  type GridRecord,
  gridRecords,
  readPage,
  runAccelaPasses,
  searchWindow,
  type WindowResult,
} from './accela-permits.js';
import { contentHash, isBusinessName, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export interface LicenseContact {
  role: 'owner' | 'other';
  roleRaw: string;
  name: string;
  address: string | null;
}

// What a site's record detail page adds to the grid row.
export interface LicenseDetail {
  units: number | null;
  details: Record<string, string> | null;
  contacts: LicenseContact[];
}

export interface AccelaLicenseSite extends AccelaSearchSite {
  // What the grid's project name column holds: a trade name (Maplewood) or the licensee's own name (Roseville).
  projectName: 'dba' | 'name';
  // Reads a record's detail page; a site without it stores the grid only.
  readDetail?: (html: string, url: string) => LicenseDetail;
}

interface License {
  row: LicenseRow;
  detail: LicenseDetail | null;
}

// A batch holds at most this many statements (unless one license needs more); each batch is one D1 query.
const BATCH_STATEMENTS = 250;

// Pets, poultry and plan reviews are not business licenses.
const SKIPPED_TYPE = /^(?:Dog|Poultry)\b|\bPlan Review$/i;
// A rental record's DBA column holds the property's street, not a name.
const RENTAL_TYPE = /^(?:Short-Term |R )?Rental (?:Property|License|Registration|Housing)\b/i;
// A massage therapist's record names the therapist.
const PERSON_TYPE = /^Massage Therapist\b/i;

const STATUS: Record<string, string> = {
  Submitted: 'pending',
  'Accepted for Review': 'pending',
  'In Review': 'pending',
  Active: 'active',
  Issued: 'active',
  Expired: 'expired',
  'Expired-First Warning': 'expired',
  'Expired-Final Warning': 'expired',
  Closed: 'inactive',
  Terminated: 'inactive',
  Withdrawn: 'cancelled',
  Void: 'cancelled',
  Denied: 'cancelled',
};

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
  'status',
  'status_raw',
  'applied_on',
  'expires_on',
  'address',
  'address_norm',
  'zip',
  'detail_url',
] as const;
export type LicenseRow = Record<(typeof COLUMNS)[number], string | null>;
// Filled from the detail page; compared rows skip them, so only a grid change fetches the detail again.
const DETAIL_COLUMNS = ['units', 'details'] as const;
const WRITTEN = [...COLUMNS, ...DETAIL_COLUMNS];

// state_pin is looked up at write time and left out of the hash, so a parcel load never marks a license changed.
const statePin = (addressNorm: string) =>
  `(SELECT CASE WHEN COUNT(*) = 1 THEN MAX(state_pin) END FROM parcels WHERE address_norm = ${addressNorm} AND removed_at IS NULL)`;
const UPSERT = recordUpsert(
  `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
  changed_at, ${WRITTEN.join(', ')}, state_pin) VALUES (${Array(7 + WRITTEN.length)
    .fill('?')
    .join(', ')},
    ${statePin('?')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN business_licenses.content_hash = excluded.content_hash THEN business_licenses.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${WRITTEN.map((column) => `${column} = excluded.${column}`).join(', ')},
    state_pin = excluded.state_pin`,
  { unhashed: { state_pin: statePin(`?${8 + WRITTEN.length}`) } },
);

const THIS_LICENSE = 'FROM business_licenses WHERE source_id = ?1 AND source_record_id = ?2';
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'business_licenses' AND record_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACTS_DELETE = `DELETE FROM license_contacts WHERE business_license_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACT_INSERT = `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm, address)
  SELECT source_id, id, ?3, ?4, ?5, ?6, ?7 ${THIS_LICENSE}`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?3, ?4, ?5, ?6, 'business_licenses', id, NULL, source_id, source_as_of, ?7 ${THIS_LICENSE}`;

export function category(type: string | null): string {
  if (type === null) return 'other';
  if (/\bContractor\b/i.test(type)) return 'trade_card';
  if (/liquor|3\.2 beer/i.test(type)) return 'liquor';
  if (RENTAL_TYPE.test(type)) return 'rental';
  if (/\bfood\b/i.test(type)) return 'food';
  if (/tobacco/i.test(type)) return 'tobacco';
  return 'other';
}

// "Mayer Mechanical, Inc. dba: AEM Mechanical Services" names the company and its trade name; otherwise the column is
// what the site puts there, or the therapist's own name.
export function names(
  type: string | null,
  project: string | null,
  projectName: AccelaLicenseSite['projectName'] = 'dba',
): { name: string | null; dba: string | null } {
  if (project === null || (type !== null && RENTAL_TYPE.test(type))) return { name: null, dba: null };
  if (type !== null && PERSON_TYPE.test(type)) return { name: project, dba: null };
  const split = /^(.+?),?\s+dba:?\s+(.+)$/i.exec(project);
  if (split !== null) return { name: split[1], dba: split[2] };
  return projectName === 'name' ? { name: project, dba: null } : { name: null, dba: project };
}

export function toRow(site: AccelaLicenseSite, record: GridRecord): LicenseRow {
  const { name, dba } = names(record.type, record.projectName, site.projectName);
  return {
    license_number: record.number,
    agency_id: site.agencyId,
    city_name: site.city,
    county_fips: site.countyFips,
    category: category(record.type),
    license_type: record.type,
    license_subtype: record.subtype,
    name,
    name_norm: normalizeName(name),
    dba_name: dba,
    dba_name_norm: normalizeName(dba),
    status: record.statusRaw === null ? 'other' : (STATUS[record.statusRaw] ?? 'other'),
    status_raw: record.statusRaw,
    applied_on: record.opened,
    expires_on: record.expires,
    address: record.address,
    address_norm: addressNorm(record.address, site.city),
    zip: /,[^,]*\b[A-Z]{2}\s+(\d{5})(?:-\d{4})?\b[^,]*$/.exec(record.address ?? '')?.[1] ?? null,
    detail_url: record.href,
  };
}

export function licenseRows(site: AccelaLicenseSite, html: string): LicenseRow[] {
  return gridRecords(site, html)
    .filter((record) => record.type === null || !SKIPPED_TYPE.test(record.type))
    .map((record) => toRow(site, record));
}

// Returns the rows whose stored columns differ from the page's, or that are not stored yet.
async function changedRows(site: AccelaSearchSite, context: IngestContext, rows: LicenseRow[]): Promise<LicenseRow[]> {
  if (rows.length === 0) return [];
  const { results } = await context.db
    .prepare(
      `SELECT ${COLUMNS.join(', ')} FROM business_licenses
       WHERE source_id = '${site.id}' AND source_record_id IN (${rows.map(() => '?').join(', ')})`,
    )
    .bind(...rows.map((row) => row.license_number))
    .all<LicenseRow>();
  context.budget.queriesLeft -= 1;
  const key = (row: LicenseRow) => JSON.stringify(COLUMNS.map((column) => row[column]));
  const stored = new Map(results.map((row) => [row.license_number, key(row)]));
  return rows.filter((row) => stored.get(row.license_number) !== key(row));
}

const kindOf = (name: string) => (isBusinessName(name) ? 'business' : 'unknown');

function contactStatements(site: AccelaSearchSite, context: IngestContext, id: string, contact: LicenseContact): D1PreparedStatement[] {
  const { db, now } = context;
  const norm = normalizeName(contact.name);
  const statements = [db.prepare(CONTACT_INSERT).bind(site.id, id, contact.role, contact.roleRaw, contact.name, norm, contact.address)];
  // Managers stay out of people_index, as the schema maps only the owner there.
  if (contact.role === 'owner' && norm !== null)
    statements.push(db.prepare(PEOPLE_INSERT).bind(site.id, id, contact.name, norm, kindOf(contact.name), 'license_owner', now));
  return statements;
}

async function licenseStatements(site: AccelaSearchSite, context: IngestContext, license: License): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const { row, detail } = license;
  const values = [
    ...COLUMNS.map((column) => row[column]),
    detail?.units ?? null,
    detail === null || detail.details === null ? null : JSON.stringify(detail.details),
  ];
  const id = row.license_number as string;
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(site.id, id),
    db.prepare(CONTACTS_DELETE).bind(site.id, id),
    ...upsertStatements(
      db,
      UPSERT,
      site.id,
      id,
      now,
      now,
      await contentHash([...values, detail?.contacts ?? null]),
      now,
      now,
      ...values,
      row.address_norm,
    ),
  ];
  const isPerson = row.license_type !== null && PERSON_TYPE.test(row.license_type);
  if (row.name !== null && isPerson)
    statements.push(db.prepare(CONTACT_INSERT).bind(site.id, id, 'holder', row.license_type, row.name, row.name_norm, null));
  for (const contact of detail?.contacts ?? []) statements.push(...contactStatements(site, context, id, contact));
  if (row.name !== null && row.name_norm !== null)
    statements.push(
      db
        .prepare(PEOPLE_INSERT)
        .bind(site.id, id, row.name, row.name_norm, isPerson ? 'person' : kindOf(row.name), 'business_licensee', now),
    );
  if (row.dba_name !== null && row.dba_name_norm !== null && row.dba_name_norm !== row.name_norm)
    statements.push(
      db.prepare(PEOPLE_INSERT).bind(site.id, id, row.dba_name, row.dba_name_norm, kindOf(row.dba_name), 'business_dba', now),
    );
  return statements;
}

async function writeLicenses(site: AccelaSearchSite, context: IngestContext, licenses: License[]): Promise<number> {
  let changed = 0;
  let batch: D1PreparedStatement[] = [];
  const send = async () => {
    const results = await context.db.batch<{ changed_at?: string }>(batch);
    context.budget.queriesLeft -= 1;
    changed += results.filter((result) => result.results[0]?.changed_at === context.now).length;
    batch = [];
  };
  for (const license of licenses) {
    const statements = await licenseStatements(site, context, license);
    if (batch.length > 0 && batch.length + statements.length > BATCH_STATEMENTS) await send();
    batch.push(...statements);
  }
  if (batch.length > 0) await send();
  return changed;
}

// Stores each page's new or changed licenses, with their detail page where the site reads one, up to the run's
// detail limit; the next run skips the licenses now stored.
function readWindow(site: AccelaLicenseSite, context: IngestContext, from: string, to: string, detailsLeft: number): Promise<WindowResult> {
  return searchWindow(site, context, from, to, async (html, result, fetch) => {
    const licenses: License[] = [];
    for (const row of await changedRows(site, context, licenseRows(site, html))) {
      if (site.readDetail === undefined) {
        licenses.push({ row, detail: null });
        continue;
      }
      if (!hasBudget(context.budget) || result.fetched >= detailsLeft) {
        result.complete = false;
        break;
      }
      const url = row.detail_url as string;
      licenses.push({ row, detail: site.readDetail(await readPage(site, await fetch(url), url), url) });
      result.fetched += 1;
    }
    result.changed += await writeLicenses(site, context, licenses);
  });
}

// Only new or changed grid rows are written, and only they get their detail page fetched.
export function ingestAccelaLicenses(site: AccelaLicenseSite, context: IngestContext): Promise<IngestResult> {
  return runAccelaPasses(site, context, (from, to, detailsLeft) => readWindow(site, context, from, to, detailsLeft));
}

export function accelaLicensesSource(site: AccelaLicenseSite): IngestSource {
  return { id: site.id, intervalHours: 24, run: (context) => ingestAccelaLicenses(site, context) };
}
