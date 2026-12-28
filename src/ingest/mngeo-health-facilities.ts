import { contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { BadRecord, readEach } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

const SOURCE_ID = 'mngeo-health-facilities';
const SERVICES = 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_mngeo';
export const LAYER_URLS = [
  `${SERVICES}/health_facility_hospitals/FeatureServer/0`,
  `${SERVICES}/health_facility_nursing_boarding/FeatureServer/0`,
];
const PAGE_ROWS = 2000;
// At most seven statements per facility; each batch is one D1 query.
const BATCH_FACILITIES = 40;
const FIELDS = ['objectid', 'hfid', 'name', 'address', 'city', 'zip', 'adminstrator', 'license_type', 'provider_type'];

export type Attributes = Record<string, string | number | null>;

const COLUMNS = [
  'category',
  'license_type',
  'name',
  'name_norm',
  'entity_form',
  'status',
  'address',
  'address_norm',
  'city_name',
  'zip',
  'business_ref',
] as const;
export type FacilityRow = Record<(typeof COLUMNS)[number], string | null>;

export interface Facility {
  id: string;
  row: FacilityRow;
  administrator: string | null;
}

interface QueryAnswer {
  features?: { attributes: Attributes }[];
  exceededTransferLimit?: boolean;
  error?: { message?: string };
}

// state_pin is looked up at write time and left out of the hash, so a parcel load never marks a facility changed.
const statePin = (addressNorm: string) =>
  `(SELECT CASE WHEN COUNT(*) = 1 THEN MAX(state_pin) END FROM parcels WHERE address_norm = ${addressNorm} AND removed_at IS NULL)`;
const UPSERT = recordUpsert(
  `INSERT INTO business_licenses (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
  changed_at, ${COLUMNS.join(', ')}, state_pin) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')},
    ${statePin('?')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN business_licenses.content_hash = excluded.content_hash THEN business_licenses.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')},
    state_pin = excluded.state_pin`,
  { unhashed: { state_pin: statePin(`?${8 + COLUMNS.length}`) } },
);

// Contacts and people rows are replaced only when the facility changed or returns, so first_seen_at holds.
const THIS_FACILITY = `FROM business_licenses WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
const STALE = `${THIS_FACILITY} AND (content_hash <> ?2 OR removed_at IS NOT NULL)`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'business_licenses' AND record_id IN (SELECT id ${STALE})`;
const CONTACTS_DELETE = `DELETE FROM license_contacts WHERE business_license_id IN (SELECT id ${STALE})`;
const CONTACT_INSERT = `INSERT INTO license_contacts (source_id, business_license_id, role, role_raw, name, name_norm, address)
  SELECT source_id, id, 'administrator', NULL, ?2, ?3, NULL ${THIS_FACILITY}
  AND NOT EXISTS (SELECT 1 FROM license_contacts c WHERE c.business_license_id = business_licenses.id)`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, ?5, 'business_licenses', id, NULL, source_id, source_as_of, ?6 ${THIS_FACILITY}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'business_licenses' AND p.record_id = business_licenses.id
    AND p.role = ?5)`;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

export function toFacility(attributes: Attributes): Facility {
  const hfid = attributes.hfid;
  if (typeof hfid !== 'number' || !Number.isInteger(hfid))
    throw new BadRecord(`${SOURCE_ID}: objectid ${attributes.objectid} has no whole-number hfid ("${hfid}")`);
  const providerType = text(attributes.provider_type);
  if (providerType === null) throw new BadRecord(`${SOURCE_ID}: hfid ${hfid} has no provider_type`);
  const name = text(attributes.name);
  const address = text(attributes.address);
  const city = text(attributes.city);
  return {
    id: `${hfid}:${providerType}`,
    row: {
      category: 'health_facility',
      license_type: providerType,
      name,
      name_norm: normalizeName(name),
      entity_form: text(attributes.license_type),
      // Every listed facility holds a current license; the layers have no status.
      status: 'active',
      address,
      // A PO box or a street with no house number would match a whole street.
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, city) : null,
      city_name: city,
      zip: text(attributes.zip),
      business_ref: String(hfid),
    },
    administrator: text(attributes.adminstrator),
  };
}

async function facilityStatements(context: IngestContext, facility: Facility): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const { id, row, administrator } = facility;
  const values = COLUMNS.map((column) => row[column]);
  const hash = await contentHash([...values, administrator]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    db.prepare(CONTACTS_DELETE).bind(id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, id, now, now, hash, now, now, ...values, row.address_norm),
  ];
  if (row.name !== null && row.name_norm !== null)
    statements.push(
      db.prepare(PEOPLE_INSERT).bind(id, row.name, row.name_norm, isBusinessName(row.name) ? 'business' : 'unknown', 'facility', now),
    );
  const adminNorm = normalizeName(administrator);
  if (administrator !== null && adminNorm !== null)
    statements.push(
      db.prepare(CONTACT_INSERT).bind(id, administrator, adminNorm),
      db.prepare(PEOPLE_INSERT).bind(id, administrator, adminNorm, 'person', 'facility_administrator', now),
    );
  return statements;
}

async function writeBatch(context: IngestContext, facilities: Facility[]): Promise<number> {
  const statements = await Promise.all(facilities.map((facility) => facilityStatements(context, facility)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

async function fetchLayer(context: IngestContext, layerUrl: string): Promise<Attributes[]> {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: FIELDS.join(','),
    orderByFields: 'objectid',
    resultRecordCount: String(PAGE_ROWS),
    returnGeometry: 'false',
    f: 'json',
  });
  const response = await context.fetch(`${layerUrl}/query?${params}`);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${layerUrl} answered HTTP ${response.status}`);
  const answer = (await response.json()) as QueryAnswer;
  if (answer.error !== undefined)
    throw new Error(`${SOURCE_ID}: ${layerUrl} query failed: ${answer.error.message ?? JSON.stringify(answer.error)}`);
  if (!Array.isArray(answer.features)) throw new Error(`${SOURCE_ID}: ${layerUrl} query answer has no features`);
  // An empty layer is a failed publish, not every facility closing; removing them all would be wrong.
  if (answer.features.length === 0) throw new Error(`${SOURCE_ID}: ${layerUrl} holds no facilities`);
  if (answer.exceededTransferLimit === true || answer.features.length >= PAGE_ROWS)
    throw new Error(`${SOURCE_ID}: ${layerUrl} holds more than ${PAGE_ROWS - 1} facilities; read it in pages`);
  return answer.features.map((feature) => feature.attributes);
}

// A facility skipped for a blank provider type still lists its hfid, so its rows are marked seen before removals.
async function markRemoved(context: IngestContext, passStartedAt: string, listedHfids: string[]): Promise<number> {
  const { db, now } = context;
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const results = await db.batch([
    db
      .prepare(`UPDATE business_licenses SET fetched_at = ?1 WHERE source_id = '${SOURCE_ID}'
        AND business_ref IN (SELECT value FROM json_each(?2))`)
      .bind(now, JSON.stringify(listedHfids)),
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'business_licenses' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM business_licenses WHERE ${gone})`)
      .bind(passStartedAt, now),
    db.prepare(`UPDATE business_licenses SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[2].meta.changes;
}

function unreadHfids(attributes: Attributes[]): string[] {
  return attributes.filter((row) => Number.isInteger(row.hfid) && text(row.provider_type) === null).map((row) => String(row.hfid));
}

// Both layers hold about 500 rows, so every run reads them whole. A run out of budget keeps its start in the cursor
// and the next run writes every facility again, so the facilities it did not see can then be marked removed.
export async function ingestMngeoHealthFacilities(context: IngestContext): Promise<IngestResult> {
  const startedAt: string = context.cursor === null ? context.now : JSON.parse(context.cursor).startedAt;
  const pause = (rowsChanged: number): IngestResult => ({ done: false, cursor: JSON.stringify({ startedAt }), rowsChanged });
  const facilities = new Map<string, Facility>();
  const unread: string[] = [];
  for (const url of LAYER_URLS) {
    if (!hasBudget(context.budget)) return pause(0);
    const layer = await fetchLayer(context, url);
    unread.push(...unreadHfids(layer));
    readEach(context, layer, (attributes) => {
      const facility = toFacility(attributes);
      const listed = facilities.get(facility.id);
      // The nursing layer lists some facilities twice, row for row the same but the objectid; that copy is dropped.
      if (listed !== undefined && JSON.stringify(listed) !== JSON.stringify(facility))
        throw new BadRecord(`${SOURCE_ID}: facility ${facility.id} is listed twice with different details`);
      facilities.set(facility.id, facility);
    });
  }
  const all = [...facilities.values()];
  let rowsChanged = 0;
  for (let start = 0; start < all.length; start += BATCH_FACILITIES) {
    if (!hasBudget(context.budget)) return pause(rowsChanged);
    rowsChanged += await writeBatch(context, all.slice(start, start + BATCH_FACILITIES));
  }
  if (!hasBudget(context.budget)) return pause(rowsChanged);
  rowsChanged += await markRemoved(context, startedAt, unread);
  return { done: true, cursor: null, rowsChanged };
}

export const mngeoHealthFacilities: IngestSource = { id: SOURCE_ID, intervalHours: 30 * 24, run: ingestMngeoHealthFacilities };
