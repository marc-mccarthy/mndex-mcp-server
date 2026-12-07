import {
  type AccelaSearchSite,
  addressNorm,
  type GridRecord,
  gridRecords,
  runAccelaPasses,
  searchWindow,
  type WindowResult,
} from './accela-permits.js';
import { contentHash, isBusinessName, normalizeName } from './normalize.js';
import type { IngestContext, IngestResult, IngestSource } from './source.js';

export interface AccelaLicenseSite extends AccelaSearchSite {
  // What the grid's project name column holds: a trade name (Maplewood) or the licensee's own name (Roseville).
  projectName: 'dba' | 'name';
}

// At most five statements per license keeps a batch under 250; each batch is one D1 query.
const WRITE_CHUNK = 50;

// Pets, poultry and plan reviews are not business licenses.
const SKIPPED_TYPE = /^(?:Dog|Poultry)\b|\bPlan Review$/i;
// A rental record's DBA column holds the property's street, not a name.
const RENTAL_TYPE = /^(?:Short-Term )?Rental (?:Property|License|Registration)\b/i;
// A massage therapist's record names the therapist.
const PERSON_TYPE = /^Massage Therapist\b/i;

const STATUS: Record<string, string> = {
  Submitted: 'pending',
  'Accepted for Review': 'pending',
  'In Review': 'pending',
  Active: 'active',
  Issued: 'active',
  Expired: 'expired',
  Closed: 'inactive',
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

// state_pin is looked up at write time and left out of the hash, so a parcel load never marks a license changed.
const UPSERT = `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
  changed_at, ${COLUMNS.join(', ')}, state_pin) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')},
    (SELECT CASE WHEN COUNT(*) = 1 THEN MAX(state_pin) END FROM parcels WHERE address_norm = ? AND removed_at IS NULL))
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN business_licenses.content_hash = excluded.content_hash THEN business_licenses.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')},
    state_pin = excluded.state_pin
  RETURNING changed_at`;

const THIS_LICENSE = 'FROM business_licenses WHERE source_id = ?1 AND source_record_id = ?2';
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'business_licenses' AND record_id IN (SELECT id ${THIS_LICENSE})`;
const CONTACTS_DELETE = `DELETE FROM license_contacts WHERE business_license_id IN (SELECT id ${THIS_LICENSE})`;
const HOLDER_INSERT = `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm)
  SELECT source_id, id, 'holder', ?3, ?4, ?5 ${THIS_LICENSE}`;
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

async function licenseStatements(site: AccelaSearchSite, context: IngestContext, row: LicenseRow): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => row[column]);
  const id = row.license_number as string;
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(site.id, id),
    db.prepare(CONTACTS_DELETE).bind(site.id, id),
    db.prepare(UPSERT).bind(site.id, id, now, now, await contentHash(values), now, now, ...values, row.address_norm),
  ];
  const isPerson = row.license_type !== null && PERSON_TYPE.test(row.license_type);
  if (row.name !== null && isPerson)
    statements.push(db.prepare(HOLDER_INSERT).bind(site.id, id, row.license_type, row.name, row.name_norm));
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

async function writeLicenses(site: AccelaSearchSite, context: IngestContext, rows: LicenseRow[]): Promise<number> {
  let changed = 0;
  for (let start = 0; start < rows.length; start += WRITE_CHUNK) {
    const chunk = rows.slice(start, start + WRITE_CHUNK);
    const statements = await Promise.all(chunk.map((row) => licenseStatements(site, context, row)));
    const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
    context.budget.queriesLeft -= 1;
    changed += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }
  return changed;
}

function readWindow(site: AccelaLicenseSite, context: IngestContext, from: string, to: string): Promise<WindowResult> {
  return searchWindow(site, context, from, to, async (html, result) => {
    result.changed += await writeLicenses(site, context, await changedRows(site, context, licenseRows(site, html)));
  });
}

// The grid carries every stored field, so no detail page is fetched; only new or changed rows are written.
export function ingestAccelaLicenses(site: AccelaLicenseSite, context: IngestContext): Promise<IngestResult> {
  return runAccelaPasses(site, context, (from, to) => readWindow(site, context, from, to));
}

export function accelaLicensesSource(site: AccelaLicenseSite): IngestSource {
  return { id: site.id, intervalHours: 24, run: (context) => ingestAccelaLicenses(site, context) };
}
