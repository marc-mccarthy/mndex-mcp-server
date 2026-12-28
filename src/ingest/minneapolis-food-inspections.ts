import { centralDate, contentHash, isBusinessName, isoSeconds, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

const SOURCE_ID = 'minneapolis-food-inspections';
export const LAYER_URL = 'https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Food_Inspections/FeatureServer/0';
const CITY = 'Minneapolis';
const COUNTY_FIPS = '27053';
const PAGE_ROWS = 2000;
// Six statements per inspection keeps a batch at 600; each batch is one D1 query.
const CHUNK_INSPECTIONS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 60;
const FULL_PASS_DAYS = 30;
const HEADER_ROW = -1;
const OUT_FIELDS = [
  'HealthFacilityIDNumber',
  'BusinessName',
  'FullAddress',
  'InspectionType',
  'InspectionResult',
  'DateOfInspection',
  'InspectionIDNumber',
  'InspectionScore',
  'ViolationIDNumber',
  'FoodCodeItem',
  'FoodCodeText',
  'InspectorComments',
  'ViolationPriority',
  'ViolationStatus',
  'ViolationPoints',
  'APN',
] as const;
type Attributes = Record<(typeof OUT_FIELDS)[number], string | number | null>;

const COLUMNS = [
  'facility_name',
  'facility_name_norm',
  'facility_license_ref',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
  'inspection_type',
  'inspected_on',
  'result',
  'score',
  'violation_count',
] as const;
type InspectionRow = Record<(typeof COLUMNS)[number], string | number | null>;

export interface Violation {
  code_item: string | null;
  code_text: string | null;
  priority: string | null;
  points: number | null;
  status: string | null;
  comments: string | null;
}

export interface Inspection {
  id: number;
  row: InspectionRow;
  violations: Violation[];
}

interface Pass {
  full: boolean;
  startedAt: string;
  since: string;
  asOf: string | null;
  afterId: number;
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
  recordUpsert(`INSERT INTO inspections (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
  ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN inspections.content_hash = excluded.content_hash THEN inspections.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

const STALE = `SELECT id FROM inspections WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL)`;
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'inspections' AND record_id IN (${STALE})`;
const VIOLATIONS_DELETE = `DELETE FROM inspection_violations WHERE inspection_id IN (${STALE})`;
const THIS_INSPECTION = `FROM inspections WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1`;
// All of an inspection's violations go in one statement, so "none stored yet" holds for each of them.
const VIOLATIONS_INSERT = `INSERT INTO inspection_violations (source_id, inspection_id, code_item, code_text, priority, points, status, comments)
  SELECT inspections.source_id, inspections.id, json_extract(v.value, '$.code_item'), json_extract(v.value, '$.code_text'),
    json_extract(v.value, '$.priority'), json_extract(v.value, '$.points'), json_extract(v.value, '$.status'),
    json_extract(v.value, '$.comments')
  FROM inspections, json_each(?2) AS v WHERE inspections.source_id = '${SOURCE_ID}' AND inspections.source_record_id = ?1
  AND NOT EXISTS (SELECT 1 FROM inspection_violations x WHERE x.inspection_id = inspections.id) ORDER BY v.key`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'facility', 'inspections', id, ?5, source_id, source_as_of, ?6 ${THIS_INSPECTION}
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'inspections' AND p.record_id = inspections.id)`;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function num(value: string | number | null, field: string, inspectionId: number | string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value))
    throw new Error(`${SOURCE_ID}: inspection ${inspectionId} has a non-numeric ${field} "${value}"`);
  return value;
}

function inspectionIdOf(attributes: Attributes): number {
  const id = attributes.InspectionIDNumber;
  if (typeof id !== 'number' || !Number.isInteger(id)) throw new Error(`${SOURCE_ID}: a row has no whole InspectionIDNumber "${id}"`);
  return id;
}

function toViolation(attributes: Attributes, inspectionId: number): Violation {
  return {
    code_item: text(attributes.FoodCodeItem),
    code_text: text(attributes.FoodCodeText),
    priority: text(attributes.ViolationPriority),
    points: num(attributes.ViolationPoints, 'ViolationPoints', inspectionId),
    status: text(attributes.ViolationStatus),
    comments: text(attributes.InspectorComments),
  };
}

// One inspection from all its rows: the header row (ViolationIDNumber -1) carries the score, every other row a violation.
export function toInspection(rows: Attributes[]): Inspection {
  const id = inspectionIdOf(rows[0]);
  const header = rows.find((attributes) => attributes.ViolationIDNumber === HEADER_ROW) ?? rows[0];
  const violations = rows
    .filter((attributes) => attributes.ViolationIDNumber !== HEADER_ROW)
    .map((attributes) => toViolation(attributes, id));
  const name = text(header.BusinessName);
  const address = text(header.FullAddress);
  const apn = text(header.APN);
  const inspectedMs = num(header.DateOfInspection, 'DateOfInspection', id);
  return {
    id,
    row: {
      facility_name: name,
      facility_name_norm: normalizeName(name),
      facility_license_ref: text(header.HealthFacilityIDNumber),
      address,
      // Without a house number a street name matches every parcel on it.
      address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, CITY) : null,
      county_pin: apn,
      state_pin: apn !== null && /^\d{13}$/.test(apn) ? `${COUNTY_FIPS}-${apn}` : null,
      inspection_type: text(header.InspectionType),
      inspected_on: inspectedMs === null ? null : centralDate(new Date(inspectedMs)),
      result: text(header.InspectionResult),
      score: num(header.InspectionScore, 'InspectionScore', id),
      violation_count: violations.length,
    },
    violations,
  };
}

// Groups a page's rows (sorted by InspectionIDNumber) into inspections. When more rows follow, the last inspection may
// continue on the next page, so it is left for that page.
export function pageInspections(features: Attributes[], more: boolean): Inspection[] {
  const groups: Attributes[][] = [];
  for (const attributes of features) {
    const last = groups[groups.length - 1];
    if (last !== undefined && inspectionIdOf(last[0]) === inspectionIdOf(attributes)) last.push(attributes);
    else groups.push([attributes]);
  }
  if (more) {
    if (groups.length === 1) throw new Error(`${SOURCE_ID}: inspection ${inspectionIdOf(features[0])} has more rows than a page`);
    groups.pop();
  }
  return groups.map(toInspection);
}

async function inspectionStatements(context: IngestContext, inspection: Inspection, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const values = COLUMNS.map((column) => inspection.row[column]);
  const id = String(inspection.id);
  const hash = await contentHash([...values, inspection.violations]);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    db.prepare(VIOLATIONS_DELETE).bind(id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, id, now, asOf, hash, now, now, ...values),
  ];
  if (inspection.violations.length > 0) statements.push(db.prepare(VIOLATIONS_INSERT).bind(id, JSON.stringify(inspection.violations)));
  const name = inspection.row.facility_name as string | null;
  const norm = inspection.row.facility_name_norm as string | null;
  if (name !== null && norm !== null) {
    const kind = isBusinessName(name) ? 'business' : 'unknown';
    statements.push(db.prepare(PEOPLE_INSERT).bind(id, name, norm, kind, inspection.row.facility_license_ref, now));
  }
  return statements;
}

async function writeChunk(context: IngestContext, inspections: Inspection[], asOf: string | null): Promise<number> {
  const statements = await Promise.all(inspections.map((inspection) => inspectionStatements(context, inspection, asOf)));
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

function passFilter(pass: Pass): string {
  const after = `InspectionIDNumber > ${pass.afterId}`;
  return pass.full ? after : `DateOfInspection >= TIMESTAMP '${pass.since} 00:00:00' AND ${after}`;
}

async function fetchPage(context: IngestContext, pass: Pass): Promise<{ features: Attributes[]; more: boolean }> {
  const params = new URLSearchParams({
    where: passFilter(pass),
    outFields: OUT_FIELDS.join(','),
    orderByFields: 'InspectionIDNumber,ViolationIDNumber',
    resultRecordCount: String(PAGE_ROWS),
    returnGeometry: 'false',
    f: 'json',
  });
  const answer = await getJson<QueryAnswer>(context, `${LAYER_URL}/query?${params}`, 'query');
  if (!Array.isArray(answer.features)) throw new Error(`${SOURCE_ID}: query answer has no features`);
  const features = answer.features.map((feature) => feature.attributes);
  // A full page without the flag reads one more page, so a missing flag never ends the pass early.
  return { features, more: features.length > 0 && (answer.exceededTransferLimit === true || features.length >= PAGE_ROWS) };
}

async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
  const { db, now } = context;
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'inspections' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM inspections WHERE ${gone})`)
      .bind(passStartedAt, now),
    db.prepare(`UPDATE inspections SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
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
  return { pass: { full, startedAt: context.now, since, asOf, afterId: 0, seen: 0 }, editDate };
}

// Daily check of the weekly republish: inspections from the last 60 days. Every 30 days: every inspection, then
// inspections the full pass did not see (the oldest year each January) are marked removed. Both page by
// InspectionIDNumber across ticks.
export async function ingestMinneapolisFoodInspections(context: IngestContext): Promise<IngestResult> {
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
    const inspections = pageInspections(page.features, page.more);
    for (let start = 0; start < inspections.length; start += CHUNK_INSPECTIONS) {
      if (!hasBudget(context.budget)) return pause();
      const chunk = inspections.slice(start, start + CHUNK_INSPECTIONS);
      rowsChanged += await writeChunk(context, chunk, pass.asOf);
      pass.afterId = chunk[chunk.length - 1].id;
      pass.seen += chunk.length;
    }
    if (!page.more) break;
  }
  if (pass.full) {
    if (pass.seen === 0) throw new Error(`${SOURCE_ID}: the layer returned no inspections; refusing to treat every inspection as removed`);
    if (!hasBudget(context.budget)) return pause();
    rowsChanged += await markRemoved(context, pass.startedAt);
  }
  const done: Cursor = { editDate: cursor.editDate, lastFullAt: pass.full ? pass.startedAt : cursor.lastFullAt };
  return { done: true, cursor: JSON.stringify(done), rowsChanged };
}

export const minneapolisFoodInspections: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestMinneapolisFoodInspections };
