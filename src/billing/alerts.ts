import { licenseKey } from '../tools/licenses.js';
import { likePattern, placeSql } from '../tools/result.js';
import { type SourceRef, sourceRef } from '../tools/sources.js';

export const WATCH_KINDS = ['license_number', 'contractor_name', 'parcel_pin', 'bid_search', 'permit_search'] as const;
export type WatchKind = (typeof WATCH_KINDS)[number];

export interface WatchItem {
  id: number;
  kind: WatchKind;
  value: string;
  county: string | null;
  city: string | null;
}

export interface Alert {
  record: string;
  change: string;
  at: string;
  source: SourceRef;
  [field: string]: unknown;
}

export const CHANGES_PER_ITEM = 100;

// Every query binds ?1 window start (exclusive) and ?2 window end (inclusive); ?3 the watched value; searches add
// ?4 county FIPS, ?5 city and ?6 the value as a LIKE pattern.
const LICENSE_EVENTS = (match: string) => `SELECT 'license' AS record, e.event AS change, e.observed_at AS at, l.source_id,
  NULL AS link, coalesce(l.source_as_of, l.fetched_at) AS as_of, json_object('license_number', l.license_number, 'name', l.name,
  'dba_name', l.dba_name, 'license_type', l.license_type, 'status', l.status, 'expires_on', l.expires_on,
  'old_value', e.old_value, 'new_value', e.new_value) AS data
  FROM license_events e JOIN licenses l ON l.license_number = e.license_number
  WHERE e.observed_at > ?1 AND e.observed_at <= ?2 AND ${match}`;

const PERMITS = (match: string) => `SELECT 'permit' AS record, CASE WHEN first_seen_at > ?1 THEN 'new' ELSE 'changed' END AS change,
  changed_at AS at, source_id, detail_url AS link, coalesce(source_as_of, fetched_at) AS as_of, json_object('permit_number',
  permit_number, 'city_name', city_name, 'county_fips', county_fips, 'permit_type', permit_type, 'work_type', work_type,
  'description', description, 'status', status, 'issued_on', issued_on, 'address', address, 'state_pin', state_pin,
  'valuation_dollars', valuation_cents / 100.0, 'contractor_name', contractor_name,
  'contractor_license_number', contractor_license_number) AS data
  FROM permits WHERE removed_at IS NULL AND changed_at > ?1 AND changed_at <= ?2 AND ${match}`;

const PARCELS = (match: string) => `SELECT 'parcel' AS record, CASE WHEN first_seen_at > ?1 THEN 'new' ELSE 'changed' END AS change,
  changed_at AS at, source_id, NULL AS link, coalesce(source_as_of, fetched_at) AS as_of, json_object('state_pin', state_pin,
  'address', address, 'city_name', city_name, 'owner_name', owner_name, 'taxpayer_name', taxpayer_name,
  'emv_total_dollars', emv_total_cents / 100.0, 'sale_date', sale_date, 'sale_value_dollars', sale_value_cents / 100.0) AS data
  FROM parcels WHERE removed_at IS NULL AND changed_at > ?1 AND changed_at <= ?2 AND ${match}`;

const NEW_BIDS = (match: string) => `SELECT 'bid' AS record, 'new' AS change, first_seen_at AS at, source_id, detail_url AS link,
  coalesce(source_as_of, fetched_at) AS as_of, json_object('title', title, 'agency_id', agency_id,
  'solicitation_type', solicitation_type, 'status', status, 'due_at', due_at, 'city_name', city_name,
  'county_fips', county_fips) AS data
  FROM opportunities WHERE removed_at IS NULL AND first_seen_at > ?1 AND first_seen_at <= ?2 AND ${match}`;

const AWARDS = (match: string) => `SELECT 'contract_award' AS record, CASE WHEN first_seen_at > ?1 THEN 'new' ELSE 'changed' END AS change,
  changed_at AS at, source_id, NULL AS link, coalesce(source_as_of, fetched_at) AS as_of, json_object('title', title,
  'agency_id', agency_id, 'awardee_name', awardee_name, 'award_dollars', award_cents / 100.0, 'awarded_on', awarded_on) AS data
  FROM contract_awards WHERE removed_at IS NULL AND changed_at > ?1 AND changed_at <= ?2 AND ${match}`;

const PLACE = `(?4 IS NULL OR county_fips = ?4) AND (?5 IS NULL OR ${placeSql('city_name')} = ${placeSql('?5')})`;

// The watched name (?3) as a column's whole name or its first words, as startsWithWords matches it in the tools.
const NAMED = (column: string) => `(${column} = ?3 OR (${column} >= ?3 || ' ' AND ${column} < ?3 || '!'))`;

const QUERIES: Record<WatchKind, string[]> = {
  license_number: [
    LICENSE_EVENTS('e.license_number = ?3'),
    PERMITS('(contractor_license_number = ?3 OR id IN (SELECT permit_id FROM permit_contacts WHERE license_number = ?3))'),
  ],
  contractor_name: [
    LICENSE_EVENTS(`(${NAMED('l.name_norm')} OR ${NAMED('l.dba_name_norm')})`),
    PERMITS(NAMED('contractor_name_norm')),
    AWARDS(NAMED('awardee_name_norm')),
  ],
  parcel_pin: [PARCELS('state_pin = ?3'), PERMITS('state_pin = ?3')],
  bid_search: [NEW_BIDS(`(?3 = '' OR title LIKE ?6 ESCAPE '\\' OR description LIKE ?6 ESCAPE '\\') AND ${PLACE}`)],
  permit_search: [
    PERMITS(
      `first_seen_at > ?1 AND (?3 = '' OR permit_type LIKE ?6 ESCAPE '\\' OR sub_type LIKE ?6 ESCAPE '\\'
       OR work_type LIKE ?6 ESCAPE '\\' OR description LIKE ?6 ESCAPE '\\') AND ${PLACE}`,
    ),
  ],
};

const isSearch = (kind: WatchKind) => kind === 'bid_search' || kind === 'permit_search';

export function alertStatement(db: D1Database, item: WatchItem, from: string, to: string): D1PreparedStatement {
  const sql = `SELECT * FROM (${QUERIES[item.kind].join(' UNION ALL ')}) ORDER BY at DESC, record, change LIMIT ${CHANGES_PER_ITEM + 1}`;
  // Items added before watch_add upper-cased license numbers can hold a lower-case one.
  const value = item.kind === 'license_number' ? licenseKey(item.value) : item.value;
  const params = isSearch(item.kind) ? [from, to, value, item.county, item.city, likePattern(value)] : [from, to, value];
  return db.prepare(sql).bind(...params);
}

interface AlertRow {
  record: string;
  change: string;
  at: string;
  source_id: string;
  link: string | null;
  as_of: string;
  data: string;
}

export function describeItem(item: WatchItem) {
  return { id: item.id, kind: item.kind, value: item.value, county_fips: item.county, city: item.city };
}

export function toItemAlerts(item: WatchItem & { since: string }, rows: AlertRow[]) {
  const changes: Alert[] = rows.slice(0, CHANGES_PER_ITEM).map((row) => ({
    record: row.record,
    change: row.change,
    at: row.at,
    ...JSON.parse(row.data),
    source: sourceRef(row.source_id, row.link, row.as_of),
  }));
  return { watch: describeItem(item), since: item.since, changes, more: rows.length > CHANGES_PER_ITEM };
}

// Alerts for each item from its own start (since) to the end of the last finished ingest tick, newest first.
export async function collectAlerts(db: D1Database, items: (WatchItem & { since: string })[], to: string) {
  if (items.length === 0) return [];
  const results = await db.batch<AlertRow>(items.map((item) => alertStatement(db, item, item.since, to)));
  return items.map((item, index) => toItemAlerts(item, results[index].results));
}

// Ingest stamps every row with its tick's start time, so rows up to the last finished tick's start are all committed.
export async function alertsWatermark(db: D1Database): Promise<string | null> {
  return db.prepare('SELECT finished_tick_at FROM ingest_ticks WHERE id = 1').first<string>('finished_tick_at');
}

export function recordFinishedTick(db: D1Database, tickAt: string) {
  return db
    .prepare(
      `INSERT INTO ingest_ticks (id, finished_tick_at) VALUES (1, ?1)
       ON CONFLICT (id) DO UPDATE SET finished_tick_at = max(finished_tick_at, excluded.finished_tick_at)`,
    )
    .bind(tickAt)
    .run();
}
