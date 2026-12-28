import { contentHash, isBusinessName, isoSeconds, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'saint-paul-permits-open-data';
export const LAYER_URL = 'https://services1.arcgis.com/9meaaHE3uiba0zr8/arcgis/rest/services/Approved_Building_Permits/FeatureServer/0';
const CITY = 'Saint Paul';
const COUNTY_FIPS = '27123';
export const PAGE_ROWS = 2000;
// Six statements per permit keeps a batch at 840; each batch is one D1 query.
const CHUNK_ROWS = 140;
const OUT_FIELDS = [
  'OBJECTID',
  'PERMITNUMBER',
  'FOLDER_TYPE',
  'SUB_TYPE',
  'WORK_TYPE',
  'STATUS',
  'ISSUEDATE',
  'EXPIRATIONDATE',
  'FINALDATE',
  'FOLDERDESCRIPTION',
  'EST_VALUE_OF_WORK',
  'STATE_VALUATION',
  'ADDRESS',
  'PIN',
  'CONTRACTORNAME',
  'CONTRACTORADDRESS',
] as const;
type Attributes = Record<(typeof OUT_FIELDS)[number], string | number | null>;

const STATUS: Record<string, string> = {
  'Active/Issued': 'issued',
  Issued: 'issued',
  Inspected: 'issued',
  'In Process': 'applied',
  Finaled: 'finaled',
  'Finaled - No Inspection': 'finaled',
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
  'expires_on',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
  'valuation_cents',
  'valuation_kind',
  'contractor_name',
  'contractor_name_norm',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface Permit {
  row: PermitRow;
  contractorAddress: string | null;
}

interface Pass {
  startedAt: string;
  asOf: string | null;
  afterId: number;
  seen: number;
}

// Between passes the cursor keeps the layer's edit date; during one, the pass too.
interface Cursor {
  editDate: number | null;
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
  SELECT source_id, id, 'contractor', 'CONTRACTORNAME', ?2, ?3, ?4 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM permit_contacts c WHERE c.permit_id = permits.id AND c.role = 'contractor')`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'permit_contractor', 'permits', id, NULL, source_id, source_as_of, ?5 ${THIS_PERMIT}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'permits' AND p.record_id = permits.id AND p.role = 'permit_contractor')`;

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

// The layer stores Central wall-clock times as if they were UTC (expiry dates sit at 00:00Z), so the UTC date is the local one.
function date(value: string | number | null, field: string, permitNumber: string): string | null {
  const ms = num(value, field, permitNumber);
  return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
}

function valuation(attributes: Attributes, permitNumber: string): [number | null, string | null] {
  const estimated = num(attributes.EST_VALUE_OF_WORK, 'EST_VALUE_OF_WORK', permitNumber);
  if (estimated !== null) return [Math.round(estimated * 100), 'estimated'];
  const state = num(attributes.STATE_VALUATION, 'STATE_VALUATION', permitNumber);
  return state === null ? [null, null] : [Math.round(state * 100), 'state'];
}

export function toPermit(attributes: Attributes): Permit {
  const permitNumber = text(attributes.PERMITNUMBER);
  if (permitNumber === null) throw new Error(`${SOURCE_ID}: a permit has no PERMITNUMBER`);
  const statusRaw = text(attributes.STATUS);
  const address = text(attributes.ADDRESS);
  const pin = text(attributes.PIN);
  const contractor = text(attributes.CONTRACTORNAME);
  const [valuationCents, valuationKind] = valuation(attributes, permitNumber);
  return {
    row: {
      permit_number: permitNumber,
      agency_id: 'city-saint-paul',
      city_name: CITY,
      county_fips: COUNTY_FIPS,
      permit_type: text(attributes.FOLDER_TYPE),
      sub_type: text(attributes.SUB_TYPE),
      work_type: text(attributes.WORK_TYPE),
      description: text(attributes.FOLDERDESCRIPTION),
      status: statusRaw === null ? 'other' : (STATUS[statusRaw] ?? 'other'),
      status_raw: statusRaw,
      issued_on: date(attributes.ISSUEDATE, 'ISSUEDATE', permitNumber),
      finaled_on: date(attributes.FINALDATE, 'FINALDATE', permitNumber),
      expires_on: date(attributes.EXPIRATIONDATE, 'EXPIRATIONDATE', permitNumber),
      address,
      // Without a house number a street name matches every parcel on it.
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, CITY) : null,
      county_pin: pin,
      state_pin: pin !== null && /^\d{12}$/.test(pin) ? `${COUNTY_FIPS}-${pin}` : null,
      valuation_cents: valuationCents,
      valuation_kind: valuationKind,
      contractor_name: contractor,
      contractor_name_norm: normalizeName(contractor),
    },
    contractorAddress: text(attributes.CONTRACTORADDRESS),
  };
}

async function permitStatements(context: IngestContext, permit: Permit, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => permit.row[column]);
  const id = permit.row.permit_number as string;
  const hash = await contentHash([...values, permit.contractorAddress]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    db.prepare(CONTACTS_DELETE).bind(id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, id, now, asOf, hash, now, now, ...values),
  ];
  const name = permit.row.contractor_name as string | null;
  if (name !== null) {
    const norm = permit.row.contractor_name_norm as string | null;
    statements.push(db.prepare(CONTACT_INSERT).bind(id, name, norm, permit.contractorAddress));
    if (norm !== null) statements.push(db.prepare(PEOPLE_INSERT).bind(id, name, norm, isBusinessName(name) ? 'business' : 'unknown', now));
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

async function fetchPage(context: IngestContext, pass: Pass): Promise<QueryAnswer> {
  const params = new URLSearchParams({
    where: `OBJECTID > ${pass.afterId}`,
    outFields: OUT_FIELDS.join(','),
    orderByFields: 'OBJECTID',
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

function objectId(attributes: Attributes): number {
  const id = attributes.OBJECTID;
  if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error(`${SOURCE_ID}: a permit has no integer OBJECTID`);
  return id;
}

// The layer has been frozen since 2025-07-01. Each quarterly run reloads every permit, paged by OBJECTID across ticks,
// only when the layer's data edit date has moved, then marks permits the pass did not see removed.
export async function ingestSaintPaulPermitsOpenData(context: IngestContext): Promise<IngestResult> {
  const cursor: Cursor = context.cursor === null ? { editDate: null } : JSON.parse(context.cursor);
  if (cursor.pass === undefined) {
    const editDate = await layerEditDate(context);
    if (editDate !== null && editDate === cursor.editDate) return { done: true, cursor: JSON.stringify(cursor), rowsChanged: 0 };
    cursor.editDate = editDate;
    cursor.pass = { startedAt: context.now, asOf: editDate === null ? null : isoSeconds(new Date(editDate)), afterId: 0, seen: 0 };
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
      const chunk = features.slice(start, start + CHUNK_ROWS).map((feature) => feature.attributes);
      const lastId = objectId(chunk[chunk.length - 1]);
      rowsChanged += await writeChunk(context, chunk.map(toPermit), pass.asOf);
      pass.afterId = lastId;
      pass.seen += chunk.length;
    }
    // A full page without the flag reads one more page, so a missing flag never ends the pass early.
    if (features.length === 0 || (page.exceededTransferLimit !== true && features.length < PAGE_ROWS)) break;
  }
  if (pass.seen === 0) throw new Error(`${SOURCE_ID}: the layer returned no permits; refusing to treat every permit as removed`);
  if (!hasBudget(context.budget)) return pause();
  rowsChanged += await markRemoved(context, pass.startedAt);
  return { done: true, cursor: JSON.stringify({ editDate: cursor.editDate }), rowsChanged };
}

export const saintPaulPermitsOpenData: IngestSource = { id: SOURCE_ID, intervalHours: 24 * 91, run: ingestSaintPaulPermitsOpenData };
