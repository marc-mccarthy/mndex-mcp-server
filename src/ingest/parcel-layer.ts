import { contentHash, isBusinessName, normalizeAddress, normalizeName } from './normalize.js';
import { BadRecord, readEach } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const PAGE_ROWS = 1000;
// Six statements per parcel keeps a batch at 960; each batch is one D1 query.
const CHUNK_ROWS = 160;

const STREET_PARTS = [
  'ANUMBERPRE',
  'ANUMBER',
  'ANUMBERSUF',
  'ST_PRE_MOD',
  'ST_PRE_DIR',
  'ST_PRE_TYP',
  'ST_PRE_SEP',
  'ST_NAME',
  'ST_POS_TYP',
  'ST_POS_DIR',
  'ST_POS_MOD',
] as const;
const UNIT_PARTS = ['SUB_TYPE1', 'SUB_ID1', 'SUB_TYPE2', 'SUB_ID2'] as const;
const OWNER_LINES = ['OWN_ADD_L1', 'OWN_ADD_L2', 'OWN_ADD_L3', 'OWN_ADD_L4'] as const;
const TAX_LINES = ['TAX_ADD_L1', 'TAX_ADD_L2', 'TAX_ADD_L3', 'TAX_ADD_L4'] as const;
export const OUT_FIELDS = [
  'OBJECTID',
  'STATE_PIN',
  'COUNTY_PIN',
  'CO_CODE',
  'CO_NAME',
  'CTU_NAME',
  ...STREET_PARTS,
  ...UNIT_PARTS,
  'ZIP',
  'OWNER_NAME',
  'OWNER_MORE',
  ...OWNER_LINES,
  'TAX_NAME',
  ...TAX_LINES,
  'EMV_LAND',
  'EMV_BLDG',
  'EMV_TOTAL',
  'TOTAL_TAX',
  'TAX_YEAR',
  'HOMESTEAD',
  'USECLASS1',
  'DWELL_TYPE',
  'YEAR_BUILT',
  'FIN_SQ_FT',
  'NUM_UNITS',
  'ACRES_DEED',
  'ACRES_POLY',
  'SALE_DATE',
  'SALE_VALUE',
  'ABB_LEGAL',
  'PLAT_NAME',
  'LOT',
  'BLOCK',
  'SCHOOL_DST',
  'EXP_DATE',
] as const;
export type Field = (typeof OUT_FIELDS)[number];
type Attributes = Record<Field, string | number | null>;

interface Point {
  x: number;
  y: number;
}

interface ParsedFeature {
  objectId: number;
  row: ParcelRow;
  asOf: string | null;
}

type PageEntry = ParsedFeature | { objectId: number; seenPin: string };

export interface Feature {
  attributes: Attributes;
  geometry?: Point | null;
  centroid?: Point | null;
}

interface QueryAnswer {
  features?: Feature[];
  exceededTransferLimit?: boolean;
  error?: { code?: number; message?: string };
}

// One ArcGIS layer in the GAC parcel standard.
export interface ParcelLayer {
  id: string;
  layerUrl: string;
  // The layer spells its fields in lower case; attributes are read back in upper case either way.
  lowerCaseFields: boolean;
  // A where clause the layer is always read through, or null for every row.
  filter: string | null;
  // A polygon layer gives a centroid; a points layer gives the point as geometry.
  point: 'geometry' | 'centroid';
  // Fields the layer fills with 0 when the county did not publish them.
  zeroIsUnknown: readonly Field[];
}

export interface ParcelRow {
  state_pin: string;
  county_pin: string;
  county_fips: string;
  county_name: string | null;
  city_name: string | null;
  address: string | null;
  address_norm: string | null;
  zip: string | null;
  owner_name: string | null;
  owner_more: string | null;
  owner_address: string | null;
  taxpayer_name: string | null;
  taxpayer_address: string | null;
  emv_land_cents: number | null;
  emv_bldg_cents: number | null;
  emv_total_cents: number | null;
  total_tax_cents: number | null;
  tax_year: number | null;
  homestead: string | null;
  use_class: string | null;
  dwell_type: string | null;
  year_built: number | null;
  fin_sq_ft: number | null;
  num_units: number | null;
  acres: number | null;
  sale_date: string | null;
  sale_value_cents: number | null;
  legal: string | null;
  plat_name: string | null;
  lot: string | null;
  block: string | null;
  school_dst: string | null;
  lat: number | null;
  lon: number | null;
}
const COLUMNS: (keyof ParcelRow)[] = [
  'state_pin',
  'county_pin',
  'county_fips',
  'county_name',
  'city_name',
  'address',
  'address_norm',
  'zip',
  'owner_name',
  'owner_more',
  'owner_address',
  'taxpayer_name',
  'taxpayer_address',
  'emv_land_cents',
  'emv_bldg_cents',
  'emv_total_cents',
  'total_tax_cents',
  'tax_year',
  'homestead',
  'use_class',
  'dwell_type',
  'year_built',
  'fin_sq_ft',
  'num_units',
  'acres',
  'sale_date',
  'sale_value_cents',
  'legal',
  'plat_name',
  'lot',
  'block',
  'school_dst',
  'lat',
  'lon',
];

// The saved cursor is the fingerprint alone between passes, and all three fields during one.
interface Pass {
  fingerprint: string;
  passStartedAt: string;
  lastObjectId: number;
}

function text(value: string | number | null): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

function joined(attributes: Attributes, fields: readonly Field[], separator: string): string | null {
  const parts = fields.map((field) => text(attributes[field])).filter((part) => part !== null);
  return parts.length === 0 ? null : parts.join(separator);
}

function upperCaseKeys(attributes: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key.toUpperCase(), value]));
}

export function parcelLayerSource(layer: ParcelLayer, intervalHours: number) {
  const { id } = layer;
  const field = (name: string) => (layer.lowerCaseFields ? name.toLowerCase() : name);

  function num(value: string | number | null, name: Field | 'date', pin: string): number | null {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new BadRecord(`${id}: ${pin} has a non-numeric ${name} "${value}"`);
    if (value === 0 && layer.zeroIsUnknown.includes(name as Field)) return null;
    return value;
  }

  function cents(value: string | number | null, name: Field, pin: string): number | null {
    const number = num(value, name, pin);
    return number === null ? null : Math.round(number * 100);
  }

  function epochDate(value: string | number | null, pin: string): string | null {
    const ms = num(value, 'date', pin);
    return ms === null ? null : new Date(ms).toISOString().slice(0, 10);
  }

  function toParcelRow(feature: Feature, today: string): ParcelRow {
    const a = feature.attributes;
    const pin = text(a.STATE_PIN);
    const countyPin = text(a.COUNTY_PIN);
    const fips = text(a.CO_CODE);
    if (pin === null || countyPin === null || fips === null)
      throw new BadRecord(`${id}: OBJECTID ${a.OBJECTID} has no STATE_PIN, COUNTY_PIN or CO_CODE`);
    const street = joined(a, STREET_PARTS, ' ');
    const unit = joined(a, UNIT_PARTS, ' ');
    const city = text(a.CTU_NAME);
    const saleDate = epochDate(a.SALE_DATE, pin);
    const acresDeed = num(a.ACRES_DEED, 'ACRES_DEED', pin);
    const point = feature.geometry ?? feature.centroid ?? null;
    return {
      state_pin: pin,
      county_pin: countyPin,
      county_fips: fips,
      county_name: text(a.CO_NAME),
      city_name: city,
      address: street === null ? null : [street, unit].filter((part) => part !== null).join(' '),
      // Without a house number a street name matches every parcel on it.
      address_norm: text(a.ANUMBER) === null || a.ANUMBER === 0 ? null : normalizeAddress(street, city),
      zip: text(a.ZIP),
      owner_name: text(a.OWNER_NAME),
      owner_more: text(a.OWNER_MORE),
      owner_address: joined(a, OWNER_LINES, ', '),
      taxpayer_name: text(a.TAX_NAME),
      taxpayer_address: joined(a, TAX_LINES, ', '),
      emv_land_cents: cents(a.EMV_LAND, 'EMV_LAND', pin),
      emv_bldg_cents: cents(a.EMV_BLDG, 'EMV_BLDG', pin),
      emv_total_cents: cents(a.EMV_TOTAL, 'EMV_TOTAL', pin),
      total_tax_cents: cents(a.TOTAL_TAX, 'TOTAL_TAX', pin),
      tax_year: num(a.TAX_YEAR, 'TAX_YEAR', pin),
      homestead: text(a.HOMESTEAD),
      use_class: text(a.USECLASS1),
      dwell_type: text(a.DWELL_TYPE),
      year_built: num(a.YEAR_BUILT, 'YEAR_BUILT', pin),
      fin_sq_ft: num(a.FIN_SQ_FT, 'FIN_SQ_FT', pin),
      num_units: num(a.NUM_UNITS, 'NUM_UNITS', pin),
      acres: acresDeed !== null && acresDeed > 0 ? acresDeed : num(a.ACRES_POLY, 'ACRES_POLY', pin),
      // Anoka publishes sales in 3010 and Ramsey in 2034; a sale after today is a typo, not a fact.
      sale_date: saleDate !== null && saleDate <= today ? saleDate : null,
      sale_value_cents: cents(a.SALE_VALUE, 'SALE_VALUE', pin),
      legal: text(a.ABB_LEGAL),
      plat_name: text(a.PLAT_NAME),
      lot: text(a.LOT),
      block: text(a.BLOCK),
      school_dst: text(a.SCHOOL_DST),
      lat: point?.y ?? null,
      lon: point?.x ?? null,
    };
  }

  const UPSERT =
    recordUpsert(`INSERT INTO parcels (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at,
    ${COLUMNS.join(', ')}) VALUES (${Array(7 + COLUMNS.length)
      .fill('?')
      .join(', ')})
    ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
      removed_at = NULL,
      changed_at = CASE WHEN parcels.content_hash = excluded.content_hash THEN parcels.changed_at ELSE excluded.changed_at END,
      content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

  const SALE_UPSERT = `INSERT INTO parcel_sales (state_pin, sale_date, sale_value_cents, source_id, source_as_of) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (state_pin, sale_date) DO UPDATE SET sale_value_cents = excluded.sale_value_cents, source_id = excluded.source_id,
      source_as_of = excluded.source_as_of
    WHERE excluded.sale_value_cents IS NOT NULL AND excluded.sale_value_cents IS NOT parcel_sales.sale_value_cents`;

  const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'parcels' AND record_id IN
    (SELECT id FROM parcels WHERE state_pin = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL))`;
  const PEOPLE_INSERT = `INSERT INTO people_index
    (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
    SELECT ?1, ?2, ?3, ?4, 'parcels', id, state_pin, source_id, source_as_of, ?5 FROM parcels
    WHERE state_pin = ?6 AND NOT EXISTS
      (SELECT 1 FROM people_index p WHERE p.record_table = 'parcels' AND p.record_id = parcels.id AND p.role = ?4)`;

  async function rowStatements(context: IngestContext, row: ParcelRow, asOf: string | null): Promise<D1PreparedStatement[]> {
    const { db, now } = context;
    const values = COLUMNS.map((column) => row[column]);
    const hash = await contentHash(values);
    const statements = [
      db.prepare(PEOPLE_DELETE).bind(row.state_pin, hash),
      ...upsertStatements(db, UPSERT, id, row.state_pin, now, asOf, hash, now, now, ...values),
    ];
    if (row.sale_date !== null) {
      statements.push(db.prepare(SALE_UPSERT).bind(row.state_pin, row.sale_date, row.sale_value_cents, id, asOf));
    }
    const names: [string | null, string][] = [
      [row.owner_name, 'parcel_owner'],
      [row.taxpayer_name, 'parcel_taxpayer'],
    ];
    for (const [name, role] of names) {
      const norm = normalizeName(name);
      if (name !== null && norm !== null) {
        const kind = isBusinessName(name) ? 'business' : 'unknown';
        statements.push(db.prepare(PEOPLE_INSERT).bind(name, norm, kind, role, now, row.state_pin));
      }
    }
    return statements;
  }

  function parseFeature(feature: Feature, today: string): ParsedFeature {
    const row = toParcelRow(feature, today);
    return { objectId: Number(feature.attributes.OBJECTID), row, asOf: epochDate(feature.attributes.EXP_DATE, row.state_pin) };
  }

  // A skipped parcel that still has its PIN is still published, so it is marked seen; otherwise markRemoved would remove it.
  function pageEntries(context: IngestContext, features: Feature[]): PageEntry[] {
    const parsed = readEach(context, features, (feature) => parseFeature(feature, context.now.slice(0, 10)));
    const byObjectId = new Map(parsed.map((entry) => [entry.objectId, entry]));
    return features.flatMap((feature): PageEntry[] => {
      const objectId = Number(feature.attributes.OBJECTID);
      const entry = byObjectId.get(objectId);
      if (entry !== undefined) return [entry];
      const pin = text(feature.attributes.STATE_PIN);
      return pin === null ? [] : [{ objectId, seenPin: pin }];
    });
  }

  function entryStatements(context: IngestContext, entry: PageEntry): Promise<D1PreparedStatement[]> | D1PreparedStatement[] {
    if ('row' in entry) return rowStatements(context, entry.row, entry.asOf);
    return [
      context.db
        .prepare(`UPDATE parcels SET fetched_at = ?1 WHERE source_id = '${id}' AND source_record_id = ?2`)
        .bind(context.now, entry.seenPin),
    ];
  }

  async function writeChunk(context: IngestContext, entries: PageEntry[]): Promise<number> {
    const statements = await Promise.all(entries.map((entry) => entryStatements(context, entry)));
    const results = await context.db.batch<{ changed_at?: string }>(statements.flat());
    context.budget.queriesLeft -= 1;
    return results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }

  async function query(context: IngestContext, params: Record<string, string>): Promise<QueryAnswer> {
    const url = `${layer.layerUrl}/query?${new URLSearchParams({ ...params, f: 'json' })}`;
    const response = await context.fetch(url);
    if (!response.ok) throw new Error(`${id}: query answered HTTP ${response.status}`);
    const answer: QueryAnswer = await response.json();
    if (answer.error !== undefined) throw new Error(`${id}: query failed: ${answer.error.message ?? JSON.stringify(answer.error)}`);
    if (!Array.isArray(answer.features)) throw new Error(`${id}: query answer has no features`);
    if (layer.lowerCaseFields) for (const feature of answer.features) feature.attributes = upperCaseKeys(feature.attributes) as Attributes;
    return answer;
  }

  // Each county's row count, newest export date and top OBJECTID; any republished county changes it.
  async function fingerprint(context: IngestContext): Promise<string> {
    const statistic = (type: string, name: string, out: string) => ({
      statisticType: type,
      onStatisticField: field(name),
      outStatisticFieldName: out,
    });
    const answer = await query(context, {
      where: layer.filter ?? '1=1',
      groupByFieldsForStatistics: field('CO_CODE'),
      outStatistics: JSON.stringify([
        statistic('count', 'OBJECTID', 'n'),
        statistic('max', 'EXP_DATE', 'exp'),
        statistic('max', 'OBJECTID', 'maxid'),
      ]),
    });
    const counties = (answer.features as Feature[]).map((feature) => feature.attributes as unknown as Record<string, unknown>);
    return JSON.stringify(counties.sort((a, b) => String(a.CO_CODE).localeCompare(String(b.CO_CODE))));
  }

  function fetchPage(context: IngestContext, afterObjectId: number): Promise<QueryAnswer> {
    const after = `${field('OBJECTID')} > ${afterObjectId}`;
    return query(context, {
      where: layer.filter === null ? after : `(${layer.filter}) AND ${after}`,
      orderByFields: field('OBJECTID'),
      resultRecordCount: String(PAGE_ROWS),
      outFields: OUT_FIELDS.map(field).join(','),
      outSR: '4326',
      ...(layer.point === 'geometry' ? { returnGeometry: 'true' } : { returnGeometry: 'false', returnCentroid: 'true' }),
    });
  }

  async function markRemoved(context: IngestContext, passStartedAt: string): Promise<number> {
    const { db, now } = context;
    const gone = `source_id = '${id}' AND removed_at IS NULL AND fetched_at < ?1`;
    const results = await db.batch([
      db
        .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'parcels' AND removed_at IS NULL
          AND record_id IN (SELECT id FROM parcels WHERE ${gone})`)
        .bind(passStartedAt, now),
      db.prepare(`UPDATE parcels SET removed_at = ?2 WHERE ${gone}`).bind(passStartedAt, now),
    ]);
    context.budget.queriesLeft -= 1;
    return results[1].meta.changes;
  }

  // A check each interval: when the layer's fingerprint moved, read every parcel by OBJECTID over as many ticks as it
  // needs, then mark parcels the pass did not see as removed.
  async function run(context: IngestContext): Promise<IngestResult> {
    const saved: Partial<Pass> = context.cursor === null ? {} : JSON.parse(context.cursor);
    let cursor: Pass;
    if (saved.passStartedAt === undefined) {
      const current = await fingerprint(context);
      if (current === saved.fingerprint) return { done: true, cursor: JSON.stringify({ fingerprint: current }), rowsChanged: 0 };
      cursor = { fingerprint: current, passStartedAt: context.now, lastObjectId: 0 };
    } else {
      cursor = saved as Pass;
    }
    let rowsChanged = 0;
    const pause = (): IngestResult => ({ done: false, cursor: JSON.stringify(cursor), rowsChanged });
    while (true) {
      if (!hasBudget(context.budget)) return pause();
      const page = await fetchPage(context, cursor.lastObjectId);
      const features = page.features as Feature[];
      const entries = pageEntries(context, features);
      for (let start = 0; start < entries.length; start += CHUNK_ROWS) {
        if (!hasBudget(context.budget)) return pause();
        const chunk = entries.slice(start, start + CHUNK_ROWS);
        rowsChanged += await writeChunk(context, chunk);
        cursor.lastObjectId = chunk[chunk.length - 1].objectId;
      }
      if (features.length > 0) cursor.lastObjectId = Number(features[features.length - 1].attributes.OBJECTID);
      // A full page without the flag reads one more page, so a missing flag never ends the pass early.
      if (features.length === 0 || (page.exceededTransferLimit !== true && features.length < PAGE_ROWS)) break;
    }
    if (cursor.lastObjectId === 0) throw new Error(`${id}: the layer returned no parcels; refusing to treat every parcel as removed`);
    if (!hasBudget(context.budget)) return pause();
    rowsChanged += await markRemoved(context, cursor.passStartedAt);
    return { done: true, cursor: JSON.stringify({ fingerprint: cursor.fingerprint }), rowsChanged };
  }

  const source: IngestSource = { id, intervalHours, run };
  return { source, run, toParcelRow };
}
