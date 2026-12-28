import { contentHash, normalizeAddress } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'hennepin-septic';
export const SERVICE_URL = 'https://gis.hennepin.us/arcgis/rest/services/Maps/NATURALRESOURCES/MapServer';
export const SITES_URL = `${SERVICE_URL}/31`;
export const PERMITS_URL = `${SERVICE_URL}/33`;
const COUNTY_FIPS = '27053';
export const PAGE_ROWS = 2000;
// Two statements per permit keeps a batch at 1,000; each batch is one D1 query.
const CHUNK_ROWS = 500;

type Value = string | number | null;
type SiteAttributes = Record<'SITE_ID' | 'PID' | 'ADDRESS' | 'CITY', Value>;
type PermitAttributes = Record<'PERMIT_ID' | 'PERMIT_NO' | 'SITE_ID' | 'PERMIT_TYPE', Value>;

export interface Site {
  pid: string | null;
  address: string | null;
  city: string | null;
}

const COLUMNS = [
  'permit_number',
  'agency_id',
  'city_name',
  'county_fips',
  'permit_type',
  'sub_type',
  'status',
  'address',
  'address_norm',
  'county_pin',
  'state_pin',
] as const;
export type PermitRow = Record<(typeof COLUMNS)[number], string | null>;

interface Pass {
  startedAt: string;
  afterId: number;
  seen: number;
}

interface QueryAnswer<T> {
  features?: { attributes: T }[];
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

function text(value: Value | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function integerId(value: Value, field: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) throw new Error(`${SOURCE_ID}: a row has no integer ${field}`);
  return value;
}

export function toSite(attributes: SiteAttributes): Site {
  return { pid: text(attributes.PID), address: text(attributes.ADDRESS), city: text(attributes.CITY) };
}

// The county issues these permits, so the site's city (typed by hand, as published) is only where the system is.
export function toPermit(attributes: PermitAttributes, site: Site | undefined): PermitRow {
  const permitNumber = text(attributes.PERMIT_NO);
  if (permitNumber === null) throw new Error(`${SOURCE_ID}: permit ${attributes.PERMIT_ID} has no PERMIT_NO`);
  const pid = site?.pid ?? null;
  const address = site?.address ?? null;
  const city = site?.city ?? null;
  return {
    permit_number: permitNumber,
    agency_id: 'county-hennepin',
    city_name: city,
    county_fips: COUNTY_FIPS,
    permit_type: 'Septic (SSTS)',
    sub_type: text(attributes.PERMIT_TYPE),
    // The layer publishes no permit status or dates.
    status: 'other',
    address,
    // Without a house number a street name matches every parcel on it.
    address_norm: address !== null && /^\d/.test(address) ? normalizeAddress(address, city) : null,
    county_pin: pid,
    state_pin: pid !== null && /^\d{13}$/.test(pid) ? `${COUNTY_FIPS}-${pid}` : null,
  };
}

async function getJson<T>(context: IngestContext, url: string, what: string): Promise<QueryAnswer<T>> {
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  const answer = (await response.json()) as QueryAnswer<T>;
  if (answer.error !== undefined) throw new Error(`${SOURCE_ID}: ${what} failed: ${answer.error.message ?? JSON.stringify(answer.error)}`);
  if (!Array.isArray(answer.features)) throw new Error(`${SOURCE_ID}: ${what} answer has no features`);
  return answer;
}

function pageUrl(layerUrl: string, idField: string, outFields: string, afterId: number): string {
  const params = new URLSearchParams({
    where: `${idField} > ${afterId}`,
    outFields,
    orderByFields: idField,
    resultRecordCount: String(PAGE_ROWS),
    returnGeometry: 'false',
    f: 'json',
  });
  return `${layerUrl}/query?${params}`;
}

// A full page without the flag reads one more page, so a missing flag never ends a read early.
function isLastPage<T>(answer: QueryAnswer<T>, rows: number): boolean {
  return rows === 0 || (answer.exceededTransferLimit !== true && rows < PAGE_ROWS);
}

// About 6,000 sites: three pages, read again each tick a pass runs in, since a cursor cannot hold them.
async function readSites(context: IngestContext): Promise<Map<number, Site>> {
  const sites = new Map<number, Site>();
  let afterId = 0;
  while (true) {
    const answer = await getJson<SiteAttributes>(
      context,
      pageUrl(SITES_URL, 'SITE_ID', 'SITE_ID,PID,ADDRESS,CITY', afterId),
      'sites query',
    );
    const features = answer.features as { attributes: SiteAttributes }[];
    for (const { attributes } of features) {
      afterId = integerId(attributes.SITE_ID, 'SITE_ID');
      sites.set(afterId, toSite(attributes));
    }
    if (isLastPage(answer, features.length)) return sites;
  }
}

async function writeChunk(context: IngestContext, permits: [number, PermitRow][], asOf: string): Promise<number> {
  const { db, now } = context;
  const statements = await Promise.all(
    permits.map(async ([id, row]) => {
      const values = COLUMNS.map((column) => row[column]);
      return upsertStatements(db, UPSERT, SOURCE_ID, String(id), now, asOf, await contentHash(values), now, now, ...values);
    }),
  );
  const results = await db.batch<{ changed_at: string }>(statements.flat());
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === now).length;
}

async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
  const result = await context.db
    .prepare(`UPDATE permits SET removed_at = ?2 WHERE source_id = '${SOURCE_ID}' AND removed_at IS NULL AND fetched_at < ?1`)
    .bind(passStartedAt, context.now)
    .run();
  context.budget.queriesLeft -= 1;
  return result.meta.changes;
}

// No edit date and no modified field: each weekly run reloads every permit by PERMIT_ID, then marks permits it did not see
// removed. The layer is read live, so a pass's start is its as-of time.
export async function ingestHennepinSeptic(context: IngestContext): Promise<IngestResult> {
  const pass: Pass = context.cursor === null ? { startedAt: context.now, afterId: 0, seen: 0 } : JSON.parse(context.cursor);
  let rowsChanged = 0;
  const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(pass), rowsChanged });
  if (!hasBudget(context.budget)) return pause();
  const sites = await readSites(context);
  while (true) {
    if (!hasBudget(context.budget)) return pause();
    const answer = await getJson<PermitAttributes>(
      context,
      pageUrl(PERMITS_URL, 'PERMIT_ID', 'PERMIT_ID,PERMIT_NO,SITE_ID,PERMIT_TYPE', pass.afterId),
      'permits query',
    );
    const features = answer.features as { attributes: PermitAttributes }[];
    for (let start = 0; start < features.length; start += CHUNK_ROWS) {
      if (!hasBudget(context.budget)) return pause();
      const chunk = features.slice(start, start + CHUNK_ROWS).map(({ attributes }): [number, PermitRow] => {
        const siteId = attributes.SITE_ID;
        return [
          integerId(attributes.PERMIT_ID, 'PERMIT_ID'),
          toPermit(attributes, typeof siteId === 'number' ? sites.get(siteId) : undefined),
        ];
      });
      rowsChanged += await writeChunk(context, chunk, pass.startedAt);
      pass.afterId = chunk[chunk.length - 1][0];
      pass.seen += chunk.length;
    }
    if (isLastPage(answer, features.length)) break;
  }
  if (pass.seen === 0) throw new Error(`${SOURCE_ID}: the layer returned no permits; refusing to treat every permit as removed`);
  if (!hasBudget(context.budget)) return pause();
  rowsChanged += await markRemoved(context, pass.startedAt);
  return { done: true, cursor: null, rowsChanged };
}

export const hennepinSeptic: IngestSource = { id: SOURCE_ID, intervalHours: 24 * 7, run: ingestHennepinSeptic };
