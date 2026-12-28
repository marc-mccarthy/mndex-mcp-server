import { centralDate, contentHash, isBusinessName, isoSeconds, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

const SOURCE_ID = 'minneapolis-licenses';
const SERVICES = 'https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services';
const CITY = 'Minneapolis';
const COUNTY_FIPS = '27053';
const PAGE_ROWS = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Eight statements per rental license keeps a batch at 560; each batch is one D1 query.
const CHUNK_LICENSES = 70;

const LIQUOR_FIELDS = [
  'OBJECTID',
  'apn',
  'licenseNumber',
  'licenseType',
  'licenseStatus',
  'liquorType',
  'issueDate',
  'expirationDate',
  'licenseName',
  'address',
  'endorsements',
  'ward',
  'neighborhood',
  'lastUpdateDate',
];
// Owner and applicant phone and email are published but never requested or stored (DECISION 2026-12-07).
const RENTAL_FIELDS = [
  'OBJECTID',
  'apn',
  'rentalID',
  'licenseNumber',
  'category',
  'milestone',
  'tier',
  'status',
  'issueDate',
  'expirationDate',
  'address',
  ...['owner', 'applicant'].flatMap((who) => ['Name', 'Address1', 'Address2', 'City', 'State', 'Zip'].map((part) => `${who}${part}`)),
  'licensedUnits',
  'ward',
  'neighborhoodDesc',
  'communityDesc',
  'policePrecinct',
  'shortTermRental',
];

type Kind = 'liquor' | 'rental';
interface Layer {
  kind: Kind;
  url: string;
  fields: string[];
}

export const LAYERS: Layer[] = [
  { kind: 'liquor', url: `${SERVICES}/On_Sale_Liquor/FeatureServer/0`, fields: LIQUOR_FIELDS },
  { kind: 'liquor', url: `${SERVICES}/Off_Sale_Liquor/FeatureServer/0`, fields: LIQUOR_FIELDS },
  { kind: 'rental', url: `${SERVICES}/Active_Rental_Licenses/FeatureServer/0`, fields: RENTAL_FIELDS },
];

export type Attributes = Record<string, string | number | null>;

const COLUMNS = [
  'license_number',
  'agency_id',
  'city_name',
  'county_fips',
  'category',
  'license_type',
  'license_subtype',
  'name',
  'name_norm',
  'status',
  'status_raw',
  'issued_on',
  'expires_on',
  'source_changed_on',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
  'units',
  'details',
] as const;
type LicenseRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface Contact {
  role: 'owner' | 'applicant';
  name: string;
  name_norm: string | null;
  address: string | null;
}

export interface License {
  id: string;
  row: LicenseRow;
  contacts: Contact[];
}

interface Pass {
  startedAt: string;
  editDates: (number | null)[];
  layer: number;
  afterId: number;
  seen: number[];
}

// Between passes the cursor keeps each layer's edit date from the last finished pass; during one, the pass too.
interface Cursor {
  editDates: (number | null)[] | null;
  pass?: Pass;
}

interface QueryAnswer {
  features?: { attributes: Attributes }[];
  exceededTransferLimit?: boolean;
  error?: { message?: string };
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

const STALE = `SELECT id FROM business_licenses WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1
  AND (content_hash <> ?2 OR removed_at IS NOT NULL)`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'business_licenses' AND record_id IN (${STALE})`;
const CONTACTS_DELETE = `DELETE FROM license_contacts WHERE business_license_id IN (${STALE})`;
const THIS_LICENSE = `FROM business_licenses WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const CONTACT_INSERT = `INSERT INTO license_contacts (source_id, business_license_id, role, name, name_norm, address)
  SELECT source_id, id, ?2, ?3, ?4, ?5 ${THIS_LICENSE}
  AND NOT EXISTS (SELECT 1 FROM license_contacts c WHERE c.business_license_id = business_licenses.id AND c.role = ?2)`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'business_licenses', id, NULL, source_id, source_as_of, ?6 ${THIS_LICENSE}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'business_licenses' AND p.record_id = business_licenses.id
    AND p.role = ?5)`;

const LIQUOR_STATUS: Record<string, string> = { Approved: 'active', Pending: 'pending', Inactive: 'inactive' };
const RENTAL_STATUS: Record<string, string> = { Active: 'active', 'In Process': 'pending', Hold: 'other' };
const CONTACT_ROLES = { owner: 'license_owner', applicant: 'license_applicant' } as const;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

// Epoch ms. Older rows stamp a date at UTC midnight, newer ones a Central time, so midnight UTC keeps its UTC date.
function epochDate(value: string | number | null, field: string, number: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`${SOURCE_ID}: ${number} has a non-numeric ${field} "${value}"`);
  const date = new Date(value);
  return value % DAY_MS === 0 ? date.toISOString().slice(0, 10) : centralDate(date);
}

// `YYYY-MM-DD hh:mm:ss` text: the date part.
function textDate(value: string | number | null, field: string, number: string): string | null {
  const raw = text(value);
  if (raw === null) return null;
  const match = /^(\d{4}-\d{2}-\d{2})(?: \d{2}:\d{2}:\d{2})?$/.exec(raw);
  if (match === null) throw new Error(`${SOURCE_ID}: ${number} has an unreadable ${field} "${raw}"`);
  return match[1];
}

function units(value: string | number | null, number: string): number | null {
  const raw = text(value);
  if (raw === null) return null;
  if (!/^\d+$/.test(raw)) throw new Error(`${SOURCE_ID}: ${number} has a non-numeric licensedUnits "${raw}"`);
  return Number(raw);
}

function details(entries: Record<string, string | null>): string | null {
  const kept = Object.entries(entries).filter(([, value]) => value !== null);
  return kept.length === 0 ? null : JSON.stringify(Object.fromEntries(kept));
}

function licenseNumberOf(attributes: Attributes): string {
  const number = text(attributes.licenseNumber);
  if (number === null) throw new Error(`${SOURCE_ID}: OBJECTID ${attributes.OBJECTID} has no licenseNumber`);
  return number;
}

function place(attributes: Attributes) {
  const address = text(attributes.address);
  const apn = text(attributes.apn);
  return {
    agency_id: 'city-minneapolis',
    city_name: CITY,
    county_fips: COUNTY_FIPS,
    address,
    // Without a house number a street name matches every parcel on it.
    address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, CITY) : null,
    county_pin: apn,
    state_pin: apn !== null && /^\d{13}$/.test(apn) ? `${COUNTY_FIPS}-${apn}` : null,
  };
}

export function toLiquorLicense(attributes: Attributes): License {
  const number = licenseNumberOf(attributes);
  const name = text(attributes.licenseName);
  const statusRaw = text(attributes.licenseStatus);
  return {
    id: `liquor:${number}`,
    row: {
      license_number: number,
      ...place(attributes),
      category: 'liquor',
      license_type: text(attributes.licenseType),
      license_subtype: text(attributes.liquorType),
      name,
      name_norm: normalizeName(name),
      status: (statusRaw !== null && LIQUOR_STATUS[statusRaw]) || 'other',
      status_raw: statusRaw,
      issued_on: epochDate(attributes.issueDate, 'issueDate', number),
      expires_on: epochDate(attributes.expirationDate, 'expirationDate', number),
      source_changed_on: epochDate(attributes.lastUpdateDate, 'lastUpdateDate', number),
      units: null,
      details: details({
        endorsements: text(attributes.endorsements),
        ward: text(attributes.ward),
        neighborhood: text(attributes.neighborhood),
      }),
    },
    contacts: [],
  };
}

function contact(attributes: Attributes, role: Contact['role']): Contact | null {
  const name = text(attributes[`${role}Name`]);
  if (name === null) return null;
  const [line1, line2, city, state, zip] = ['Address1', 'Address2', 'City', 'State', 'Zip'].map((part) =>
    text(attributes[`${role}${part}`]),
  );
  const stateZip = [state, zip].filter((part) => part !== null).join(' ');
  const address = [line1, line2, city, stateZip === '' ? null : stateZip].filter((part) => part !== null).join(', ');
  return { role, name, name_norm: normalizeName(name), address: address === '' ? null : address };
}

export function toRentalLicense(attributes: Attributes): License {
  const number = licenseNumberOf(attributes);
  const statusRaw = text(attributes.status);
  return {
    id: `rental:${number}`,
    row: {
      license_number: number,
      ...place(attributes),
      category: 'rental',
      license_type: 'Rental',
      license_subtype: text(attributes.category),
      name: null,
      name_norm: null,
      status: (statusRaw !== null && RENTAL_STATUS[statusRaw]) || 'other',
      status_raw: statusRaw,
      issued_on: textDate(attributes.issueDate, 'issueDate', number),
      expires_on: textDate(attributes.expirationDate, 'expirationDate', number),
      source_changed_on: null,
      units: units(attributes.licensedUnits, number),
      details: details({
        rental_id: text(attributes.rentalID),
        category: text(attributes.category),
        tier: text(attributes.tier),
        milestone: text(attributes.milestone),
        short_term_rental: text(attributes.shortTermRental),
        ward: text(attributes.ward),
        neighborhood: text(attributes.neighborhoodDesc),
        community: text(attributes.communityDesc),
        police_precinct: text(attributes.policePrecinct),
      }),
    },
    contacts: [contact(attributes, 'owner'), contact(attributes, 'applicant')].filter((entry) => entry !== null),
  };
}

function personStatement(context: IngestContext, id: string, name: string, norm: string | null, role: string) {
  if (norm === null) return [];
  const kind = isBusinessName(name) ? 'business' : 'unknown';
  return [context.db.prepare(PEOPLE_INSERT).bind(id, name, norm, kind, role, context.now)];
}

async function licenseStatements(context: IngestContext, license: License, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => license.row[column]);
  const hash = await contentHash([...values, license.contacts]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(license.id, hash),
    db.prepare(CONTACTS_DELETE).bind(license.id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, license.id, now, asOf, hash, now, now, ...values),
  ];
  const name = license.row.name as string | null;
  if (name !== null)
    statements.push(...personStatement(context, license.id, name, license.row.name_norm as string | null, 'business_licensee'));
  for (const entry of license.contacts) {
    statements.push(db.prepare(CONTACT_INSERT).bind(license.id, entry.role, entry.name, entry.name_norm, entry.address));
    statements.push(...personStatement(context, license.id, entry.name, entry.name_norm, CONTACT_ROLES[entry.role]));
  }
  return statements;
}

async function writeChunk(context: IngestContext, licenses: License[], asOf: string | null): Promise<number> {
  const statements = await Promise.all(licenses.map((license) => licenseStatements(context, license, asOf)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

async function getJson<T extends { error?: { message?: string } }>(context: IngestContext, url: string, what: string): Promise<T> {
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  const answer = (await response.json()) as T;
  if (answer.error !== undefined) throw new Error(`${SOURCE_ID}: ${what} failed: ${answer.error.message ?? JSON.stringify(answer.error)}`);
  return answer;
}

async function editDates(context: IngestContext): Promise<(number | null)[]> {
  const dates: (number | null)[] = [];
  for (const layer of LAYERS) {
    const info = await getJson<{ editingInfo?: { dataLastEditDate?: number }; error?: { message?: string } }>(
      context,
      `${layer.url}?f=json`,
      `${layer.url} info`,
    );
    dates.push(info.editingInfo?.dataLastEditDate ?? null);
  }
  return dates;
}

// A layer with no edit date is always read, so only known, equal dates skip a pass.
const sameDates = (a: (number | null)[] | null, b: (number | null)[]) =>
  a !== null && a.length === b.length && b.every((date, index) => date !== null && date === a[index]);
const republished = (a: (number | null)[], b: (number | null)[]) => b.some((date, index) => date !== a[index]);

async function fetchPage(context: IngestContext, layer: Layer, afterId: number): Promise<{ features: Attributes[]; more: boolean }> {
  const params = new URLSearchParams({
    where: `OBJECTID > ${afterId}`,
    outFields: layer.fields.join(','),
    orderByFields: 'OBJECTID',
    resultRecordCount: String(PAGE_ROWS),
    returnGeometry: 'false',
    f: 'json',
  });
  const answer = await getJson<QueryAnswer>(context, `${layer.url}/query?${params}`, `${layer.url} query`);
  if (!Array.isArray(answer.features)) throw new Error(`${SOURCE_ID}: ${layer.url} query answer has no features`);
  const features = answer.features.map((feature) => feature.attributes);
  // A full page without the flag reads one more page, so a missing flag never ends the layer early.
  return { features, more: features.length > 0 && (answer.exceededTransferLimit === true || features.length >= PAGE_ROWS) };
}

async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
  const { db, now } = context;
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'business_licenses' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM business_licenses WHERE ${gone})`)
      .bind(passStartedAt, now),
    db.prepare(`UPDATE business_licenses SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes;
}

const newPass = (startedAt: string, dates: (number | null)[]): Pass => ({
  startedAt,
  editDates: dates,
  layer: 0,
  afterId: 0,
  seen: LAYERS.map(() => 0),
});

// Daily check of each layer's edit date; when any layer was republished (rental weekly, liquor monthly), a full pass
// reads all three by OBJECTID across ticks, then marks licenses the pass did not see as removed. A layer republished
// during the pass restarts it, since its OBJECTIDs are not stable.
export async function ingestMinneapolisLicenses(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { editDates: null } : JSON.parse(context.cursor);
  if (cursor.pass === undefined) {
    const dates = await editDates(context);
    if (sameDates(cursor.editDates, dates)) return { done: true, cursor: JSON.stringify(cursor), rowsChanged: 0 };
    cursor.pass = newPass(context.now, dates);
  }
  const pass = cursor.pass;
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  while (pass.layer < LAYERS.length) {
    if (!hasBudget(context.budget)) return pause();
    const layer = LAYERS[pass.layer];
    const date = pass.editDates[pass.layer];
    const asOf = date === null ? null : isoSeconds(new Date(date));
    const page = await fetchPage(context, layer, pass.afterId);
    const toLicense = layer.kind === 'liquor' ? toLiquorLicense : toRentalLicense;
    for (let start = 0; start < page.features.length; start += CHUNK_LICENSES) {
      if (!hasBudget(context.budget)) return pause();
      const chunk = page.features.slice(start, start + CHUNK_LICENSES);
      rowsChanged += await writeChunk(context, chunk.map(toLicense), asOf);
      pass.afterId = chunk[chunk.length - 1].OBJECTID as number;
      pass.seen[pass.layer] += chunk.length;
    }
    if (!page.more) {
      pass.layer += 1;
      pass.afterId = 0;
    }
  }
  const empty = LAYERS.findIndex((_, index) => pass.seen[index] === 0);
  if (empty !== -1) throw new Error(`${SOURCE_ID}: ${LAYERS[empty].url} returned no licenses; refusing to treat them as removed`);
  const dates = await editDates(context);
  if (republished(pass.editDates, dates)) {
    cursor.pass = newPass(context.now, dates);
    return pause();
  }
  if (!hasBudget(context.budget)) return pause();
  rowsChanged += await markRemoved(context, pass.startedAt);
  return { done: true, cursor: JSON.stringify({ editDates: pass.editDates }), rowsChanged };
}

export const minneapolisLicenses: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestMinneapolisLicenses };
