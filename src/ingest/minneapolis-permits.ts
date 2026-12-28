import { centralDate, contentHash, isBusinessName, isoSeconds, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'minneapolis-permits';
export const LAYER_URL = 'https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/CCS_Permits/FeatureServer/0';
const CITY = 'Minneapolis';
const COUNTY_FIPS = '27053';
export const PAGE_ROWS = 1000;
// Eight statements per permit keeps a batch at 800; each batch is one D1 query.
const CHUNK_ROWS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
export const RECENT_DAYS = 14;
export const FULL_PASS_DAYS = 30;
export const ACTIVE_STATUSES = ['Issued', 'Open', 'In Process', 'Stop Work'] as const;
const OUT_FIELDS = [
  'permitNumber',
  'permitType',
  'workType',
  'occupancyType',
  'status',
  'issueDate',
  'completeDate',
  'permit_Value',
  'totalFees',
  'comments',
  'Display',
  'APN',
  'applicantName',
  'applicantAddress1',
  'applicantCity',
  'fullName',
] as const;
type Attributes = Record<(typeof OUT_FIELDS)[number], string | number | null>;

const STATUS: Record<string, string> = {
  Closed: 'finaled',
  Issued: 'issued',
  Open: 'issued',
  'Stop Work': 'issued',
  'In Process': 'applied',
  Expired: 'expired',
  Cancelled: 'cancelled',
  Void: 'cancelled',
  Withdrawn: 'cancelled',
};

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
  'status_raw',
  'issued_on',
  'finaled_on',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
  'valuation_cents',
  'fees_cents',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface Permit {
  row: PermitRow;
  applicant: { name: string; address: string | null } | null;
  owner: string | null;
}

interface Pass {
  full: boolean;
  startedAt: string;
  since: string;
  asOf: string | null;
  afterNumber: string;
  seen: number;
}

// Between passes the cursor keeps the layer's edit date and when the last full pass started; during one, the pass too.
interface Cursor {
  editDate: number | null;
  lastFullAt: string | null;
  pass?: Pass;
}

interface QueryAnswer {
  features?: { attributes: Attributes }[];
  exceededTransferLimit?: boolean;
  error?: { message?: string };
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

const STALE = `SELECT id FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL)`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'permits' AND record_id IN (${STALE})`;
const CONTACTS_DELETE = `DELETE FROM permit_contacts WHERE permit_id IN (${STALE})`;
const THIS_PERMIT = `FROM permits WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const CONTACT_INSERT = `INSERT INTO permit_contacts (source_id, permit_id, role, role_raw, name, name_norm, address)
  SELECT source_id, id, ?2, ?3, ?4, ?5, ?6 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = ?2)`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'permits', id, NULL, source_id, source_as_of, ?6 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = ?5)`;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function num(value: string | number | null, field: string, permitNumber: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`${SOURCE_ID}: ${permitNumber} has a non-numeric ${field} "${value}"`);
  return value;
}

function cents(value: string | number | null, field: string, permitNumber: string): number | null {
  const number = num(value, field, permitNumber);
  return number === null ? null : Math.round(number * 100);
}

function date(value: string | number | null, field: string, permitNumber: string): string | null {
  const ms = num(value, field, permitNumber);
  return ms === null ? null : centralDate(new Date(ms));
}

export function toPermit(attributes: Attributes): Permit {
  const permitNumber = text(attributes.permitNumber);
  if (permitNumber === null) throw new Error(`${SOURCE_ID}: a permit has no permitNumber`);
  const statusRaw = text(attributes.status);
  const address = text(attributes.Display);
  const apn = text(attributes.APN);
  const applicantName = text(attributes.applicantName);
  const owner = text(attributes.fullName);
  // The applicant is usually the contractor; one whose name is the owner's pulled the permit on their own property.
  const contractor = applicantName !== null && normalizeName(applicantName) !== normalizeName(owner) ? applicantName : null;
  const applicantAddress = [text(attributes.applicantAddress1), text(attributes.applicantCity)].filter((part) => part !== null).join(', ');
  return {
    row: {
      permit_number: permitNumber,
      agency_id: 'city-minneapolis',
      city_name: CITY,
      county_fips: COUNTY_FIPS,
      permit_type: text(attributes.permitType),
      sub_type: text(attributes.occupancyType),
      work_type: text(attributes.workType),
      description: text(attributes.comments),
      status: statusRaw === null ? 'other' : (STATUS[statusRaw] ?? 'other'),
      status_raw: statusRaw,
      issued_on: date(attributes.issueDate, 'issueDate', permitNumber),
      finaled_on: date(attributes.completeDate, 'completeDate', permitNumber),
      address,
      // Without a house number a street name matches every parcel on it.
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, CITY) : null,
      county_pin: apn,
      state_pin: apn !== null && /^\d{13}$/.test(apn) ? `${COUNTY_FIPS}-${apn}` : null,
      valuation_cents: cents(attributes.permit_Value, 'permit_Value', permitNumber),
      fees_cents: cents(attributes.totalFees, 'totalFees', permitNumber),
      contractor_name: contractor,
      contractor_name_norm: normalizeName(contractor),
    },
    applicant: applicantName === null ? null : { name: applicantName, address: applicantAddress === '' ? null : applicantAddress },
    owner,
  };
}

async function permitStatements(context: IngestContext, permit: Permit, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const id = permit.row.permit_number as string;
  const hash = await contentHash([...values, permit.applicant?.name ?? null, permit.applicant?.address ?? null, permit.owner]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    db.prepare(CONTACTS_DELETE).bind(id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, id, now, asOf, hash, now, now, ...values),
  ];
  const contacts: [string, string | null, 'applicant' | 'owner', string, string][] = [];
  if (permit.applicant !== null)
    contacts.push([permit.applicant.name, permit.applicant.address, 'applicant', 'applicantName', 'permit_applicant']);
  if (permit.owner !== null) contacts.push([permit.owner, null, 'owner', 'fullName', 'permit_owner']);
  for (const [name, address, role, roleRaw, peopleRole] of contacts) {
    const norm = normalizeName(name);
    statements.push(db.prepare(CONTACT_INSERT).bind(id, role, roleRaw, name, norm, address));
    if (norm !== null) {
      const kind = isBusinessName(name) ? 'business' : 'unknown';
      statements.push(db.prepare(PEOPLE_INSERT).bind(id, name, norm, kind, peopleRole, now));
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

async function getJson<T extends { error?: { message?: string } }>(context: IngestContext, url: string, what: string): Promise<T> {
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  const answer = (await response.json()) as T;
  if (answer.error !== undefined) throw new Error(`${SOURCE_ID}: ${what} failed: ${answer.error.message ?? JSON.stringify(answer.error)}`);
  return answer;
}

async function layerEditDate(context: IngestContext): Promise<number | null> {
  const info = await getJson<{ editingInfo?: { dataLastEditDate?: number }; error?: { message?: string } }>(
    context,
    `${LAYER_URL}?f=json`,
    'layer info',
  );
  return info.editingInfo?.dataLastEditDate ?? null;
}

export function passFilter(pass: Pass): string {
  const after = `permitNumber > '${pass.afterNumber.replace(/'/g, "''")}'`;
  if (pass.full) return after;
  const since = `TIMESTAMP '${pass.since} 00:00:00'`;
  const active = ACTIVE_STATUSES.map((status) => `'${status}'`).join(',');
  return `(issueDate >= ${since} OR completeDate >= ${since} OR status IN (${active})) AND ${after}`;
}

async function fetchPage(context: IngestContext, pass: Pass): Promise<QueryAnswer> {
  const params = new URLSearchParams({
    where: passFilter(pass),
    outFields: OUT_FIELDS.join(','),
    orderByFields: 'permitNumber',
    resultRecordCount: String(PAGE_ROWS),
    returnGeometry: 'false',
    f: 'json',
  });
  const answer = await getJson<QueryAnswer>(context, `${LAYER_URL}/query?${params}`, 'query');
  if (!Array.isArray(answer.features)) throw new Error(`${SOURCE_ID}: query answer has no features`);
  return answer;
}

async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
  const { db, now } = context;
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'permits' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM permits WHERE ${gone})`)
      .bind(passStartedAt, now),
    db.prepare(`UPDATE permits SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes;
}

function fullPassDue(cursor: Cursor, now: string): boolean {
  return cursor.lastFullAt === null || Date.parse(now) - Date.parse(cursor.lastFullAt) >= FULL_PASS_DAYS * DAY_MS;
}

// Starts a pass, or returns null when no full pass is due and the layer has not been republished since the last one.
async function startPass(context: IngestContext, cursor: Cursor): Promise<{ pass: Pass; editDate: number | null } | null> {
  const editDate = await layerEditDate(context);
  const full = fullPassDue(cursor, context.now);
  if (!full && editDate !== null && editDate === cursor.editDate) return null;
  const since = centralDate(new Date(Date.parse(context.now) - RECENT_DAYS * DAY_MS));
  const asOf = editDate === null ? null : isoSeconds(new Date(editDate));
  return { pass: { full, startedAt: context.now, since, asOf, afterNumber: '', seen: 0 }, editDate };
}

// Daily: permits issued or completed in the last 14 days plus every active one. Every 30 days: every permit, then
// permits the full pass did not see are marked removed. Both page by permitNumber across ticks.
export async function ingestMinneapolisPermits(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { editDate: null, lastFullAt: null } : JSON.parse(context.cursor);
  if (cursor.pass === undefined) {
    const started = await startPass(context, cursor);
    if (started === null) return { done: true, cursor: JSON.stringify(cursor), rowsChanged: 0 };
    cursor.pass = started.pass;
    cursor.editDate = started.editDate;
  }
  const pass = cursor.pass;
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
  while (true) {
    if (!hasBudget(context.budget)) return pause();
    const page = await fetchPage(context, pass);
    const features = page.features as { attributes: Attributes }[];
    for (let start = 0; start < features.length; start += CHUNK_ROWS) {
      if (!hasBudget(context.budget)) return pause();
      const permits = features.slice(start, start + CHUNK_ROWS).map((feature) => toPermit(feature.attributes));
      rowsChanged += await writeChunk(context, permits, pass.asOf);
      pass.afterNumber = permits[permits.length - 1].row.permit_number as string;
      pass.seen += permits.length;
    }
    // A full page without the flag reads one more page, so a missing flag never ends the pass early.
    if (features.length === 0 || (page.exceededTransferLimit !== true && features.length < PAGE_ROWS)) break;
  }
  if (pass.full) {
    if (pass.seen === 0) throw new Error(`${SOURCE_ID}: the layer returned no permits; refusing to treat every permit as removed`);
    if (!hasBudget(context.budget)) return pause();
    rowsChanged += await markRemoved(context, pass.startedAt);
  }
  const done: Cursor = { editDate: cursor.editDate, lastFullAt: pass.full ? pass.startedAt : cursor.lastFullAt };
  return { done: true, cursor: JSON.stringify(done), rowsChanged };
}

export const minneapolisPermits: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestMinneapolisPermits };
