import { contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

const SOURCE_ID = 'mpca-wimn';
export const LAYER_URL = 'https://enterprise.gisdata.mn.gov/aghost/rest/services/us_mn_state_pca/env_my_neighborhood/FeatureServer/0';
const PAGE_ROWS = 2000;
// Four statements per site keeps a batch at 600; each batch is one D1 query.
const CHUNK_SITES = 150;
const FIELDS = [
  'objectid',
  'site_id',
  'name',
  'active_flag',
  'address_street',
  'address_city',
  'address_zip',
  'county',
  'site_url',
  'activity',
  'activity_list',
  'mpca_id_list',
  'program_code_list',
  'program_name_list',
  'industrial_classification',
  'ic_flag',
  'latitude',
  'longitude',
];

export type Attributes = Record<string, string | number | null>;

const COLUMNS = [
  'site_id',
  'name',
  'name_norm',
  'active',
  'address',
  'address_norm',
  'city_name',
  'county_name',
  'zip',
  'activity',
  'activities',
  'mpca_ids',
  'program_codes',
  'programs',
  'industry',
  'institutional_control',
  'lat',
  'lon',
  'detail_url',
] as const;
export type SiteRow = Record<(typeof COLUMNS)[number], string | number | null>;

interface Pass {
  startedAt: string;
  afterId: number;
}

interface QueryAnswer {
  features?: { attributes: Attributes }[];
  exceededTransferLimit?: boolean;
  count?: number;
  error?: { message?: string };
}

// state_pin is looked up at write time and left out of the hash, so a parcel load never marks a site changed.
const statePin = (addressNorm: string) =>
  `(SELECT CASE WHEN COUNT(*) = 1 THEN MAX(state_pin) END FROM parcels WHERE address_norm = ${addressNorm} AND removed_at IS NULL)`;
const UPSERT = recordUpsert(
  `INSERT INTO environmental_sites (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at,
  changed_at, ${COLUMNS.join(', ')}, state_pin) VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')},
    ${statePin('?')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN environmental_sites.content_hash = excluded.content_hash THEN environmental_sites.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')},
    state_pin = excluded.state_pin`,
  { unhashed: { state_pin: statePin(`?${8 + COLUMNS.length}`) } },
);

const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'environmental_sites' AND record_id IN
  (SELECT id FROM environmental_sites WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1
    AND (content_hash <> ?2 OR removed_at IS NOT NULL))`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?2, ?3, ?4, 'environmental_site', 'environmental_sites', id, NULL, source_id, source_as_of, ?5
  FROM environmental_sites WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1
  AND NOT EXISTS (SELECT 1 FROM people_index p WHERE p.record_table = 'environmental_sites' AND p.record_id = environmental_sites.id)`;

function text(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

// The `*_list` fields separate items with `; `.
function list(value: string | number | null | undefined): string | null {
  const items = (text(value) ?? '')
    .split(';')
    .map((item) => item.trim())
    .filter((item) => item !== '');
  return items.length === 0 ? null : JSON.stringify(items);
}

function flag(value: string | number | null, field: string, siteId: string): 0 | 1 {
  if (value === 'Y') return 1;
  if (value === 'N') return 0;
  throw new Error(`${SOURCE_ID}: site ${siteId} has an unknown ${field} "${value}"`);
}

function coordinate(value: string | number | null): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function toSite(attributes: Attributes): SiteRow {
  const rawId = attributes.site_id;
  if (typeof rawId !== 'number' || !Number.isInteger(rawId))
    throw new Error(`${SOURCE_ID}: objectid ${attributes.objectid} has no whole-number site_id ("${rawId}")`);
  const siteId = String(rawId);
  const name = text(attributes.name);
  const address = text(attributes.address_street);
  const city = text(attributes.address_city);
  return {
    site_id: siteId,
    name,
    name_norm: normalizeName(name),
    active: flag(attributes.active_flag, 'active_flag', siteId),
    address,
    // PO boxes, `Portable` and `See location description` have no house number and would match a whole street.
    address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, city) : null,
    city_name: city,
    county_name: text(attributes.county),
    zip: text(attributes.address_zip),
    activity: text(attributes.activity),
    activities: list(attributes.activity_list),
    mpca_ids: list(attributes.mpca_id_list),
    program_codes: list(attributes.program_code_list),
    programs: list(attributes.program_name_list),
    industry: text(attributes.industrial_classification),
    institutional_control: flag(attributes.ic_flag, 'ic_flag', siteId),
    lat: coordinate(attributes.latitude),
    lon: coordinate(attributes.longitude),
    detail_url: text(attributes.site_url),
  };
}

async function siteStatements(context: IngestContext, site: SiteRow): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const id = site.site_id as string;
  const values = COLUMNS.map((column) => site[column]);
  const hash = await contentHash(values);
  const statements = [
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    ...upsertStatements(db, UPSERT, SOURCE_ID, id, now, now, hash, now, now, ...values, site.address_norm),
  ];
  const name = site.name as string | null;
  if (name !== null && site.name_norm !== null)
    statements.push(db.prepare(PEOPLE_INSERT).bind(id, name, site.name_norm, isBusinessName(name) ? 'business' : 'unknown', now));
  return statements;
}

async function writeChunk(context: IngestContext, sites: SiteRow[]): Promise<number> {
  const statements = await Promise.all(sites.map((site) => siteStatements(context, site)));
  const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

async function query(context: IngestContext, params: Record<string, string>): Promise<QueryAnswer> {
  const url = `${LAYER_URL}/query?${new URLSearchParams({ ...params, f: 'json' })}`;
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: layer query answered HTTP ${response.status}`);
  const answer = (await response.json()) as QueryAnswer;
  if (answer.error !== undefined)
    throw new Error(`${SOURCE_ID}: layer query failed: ${answer.error.message ?? JSON.stringify(answer.error)}`);
  return answer;
}

async function fetchPage(context: IngestContext, afterId: number): Promise<{ features: Attributes[]; more: boolean }> {
  const answer = await query(context, {
    where: `objectid > ${afterId}`,
    outFields: FIELDS.join(','),
    orderByFields: 'objectid',
    resultRecordCount: String(PAGE_ROWS),
    returnGeometry: 'false',
  });
  if (!Array.isArray(answer.features)) throw new Error(`${SOURCE_ID}: layer query answer has no features`);
  const features = answer.features.map((feature) => feature.attributes);
  // A full page without the flag reads one more page, so a missing flag never ends the layer early.
  return { features, more: features.length > 0 && (answer.exceededTransferLimit === true || features.length >= PAGE_ROWS) };
}

async function layerCount(context: IngestContext): Promise<number> {
  const answer = await query(context, { where: '1=1', returnCountOnly: 'true' });
  if (typeof answer.count !== 'number') throw new Error(`${SOURCE_ID}: count answer has no count`);
  return answer.count;
}

async function sitesSeen(context: IngestContext, passStartedAt: string): Promise<number> {
  // COUNT(*) always returns one row.
  const seen = (await context.db
    .prepare(`SELECT COUNT(*) AS seen FROM environmental_sites WHERE source_id = '${SOURCE_ID}' AND fetched_at >= ?1`)
    .bind(passStartedAt)
    .first<number>('seen')) as number;
  context.budget.queriesLeft -= 1;
  return seen;
}

async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
  const { db, now } = context;
  const gone = `source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`;
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'environmental_sites' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM environmental_sites WHERE ${gone})`)
      .bind(passStartedAt, now),
    db.prepare(`UPDATE environmental_sites SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes;
}

// Weekly full pass by objectid across ticks (the layer has no edit date). Sites the pass did not see are marked
// removed only when the pass wrote at least as many sites as the layer now holds; a republish mid-pass renumbers
// objectids, so a short pass starts over instead of withdrawing sites it skipped.
export async function ingestMpcaWimn(context: IngestContext): Promise<IngestResult> {
  const pass: Pass = context.cursor === null ? { startedAt: context.now, afterId: 0 } : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(pass), rowsChanged });
  for (;;) {
    if (!hasBudget(context.budget)) return pause();
    const page = await fetchPage(context, pass.afterId);
    for (let start = 0; start < page.features.length; start += CHUNK_SITES) {
      if (!hasBudget(context.budget)) return pause();
      const chunk = page.features.slice(start, start + CHUNK_SITES);
      rowsChanged += await writeChunk(context, chunk.map(toSite));
      pass.afterId = chunk[chunk.length - 1].objectid as number;
    }
    if (!page.more) break;
  }
  if (!hasBudget(context.budget)) return pause();
  const count = await layerCount(context);
  if (count === 0) throw new Error(`${SOURCE_ID}: the layer holds no sites; refusing to treat them as removed`);
  const seen = await sitesSeen(context, pass.startedAt);
  // A null cursor starts the next pass on the next tick, whose later `now` separates it from this one's writes.
  if (seen < count) return { done: false, cursor: null, rowsChanged };
  if (!hasBudget(context.budget)) return pause();
  rowsChanged += await markRemoved(context, pass.startedAt);
  return { done: true, cursor: null, rowsChanged };
}

export const mpcaWimn: IngestSource = { id: SOURCE_ID, intervalHours: 7 * 24, run: ingestMpcaWimn };
