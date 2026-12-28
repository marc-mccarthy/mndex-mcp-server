import { countyFipsForAgency } from './counties.js';
import { agencyId, centralDate, contentHash, httpDateToIso, isBusinessName, normalizeName } from './normalize.js';
import { countRead, skip } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'connex';
export const API_URL = 'https://connex.rtvision.com/api/contract/';
const PAGE_URL = 'https://connex.rtvision.com/contract/';
const ONEOFFICE_HOST = /^[a-z0-9-]+\.app\.rtvision\.com$/;
// One page holds every row: the awarded list was 5,595 rows (4.6 MB) on 2026-12-06.
const LIST_LIMIT = 20_000;
export type List = 'out-for-bid' | 'upcoming' | 'awarded';
const STATUS: Record<List, 'open' | 'unknown' | 'awarded'> = { 'out-for-bid': 'open', upcoming: 'unknown', awarded: 'awarded' };
// Up to three requests a contract, so a tick stays near 1,200 of the 10,000 subrequests an invocation may make.
export const CONTRACTS_PER_RUN = 400;
const CONTRACTS_PER_BATCH = 10;
// OneOffice may name the contractor some time after the award date.
const AWARDEE_RECHECK_DAYS = 90;
const STATE_PROJECT = /\b(?:S\.?\s?A\.?\s?P|S\.?\s?P)\.?\s*(\d{2,4}-\d{2,3}(?:-\d{2,3})?)\b/i;
const BRACKETED_ADDRESS = /\s*\[[^\]]*\]\s*$/;
const CITY_AGENCY = /^City of\s+(.+?)(?:,\s*MN)?$/i;
// The county of each city agency with Connex awards in docs/sources/connex.md; each city lies in that one county.
const CITY_AGENCY_COUNTY: Record<string, string> = {
  'city-bloomington': '27053',
  'city-brainerd': '27035',
  'city-brooklyn-park': '27053',
  'city-burnsville': '27037',
  'city-coon-rapids': '27003',
  'city-duluth': '27137',
  'city-eagan': '27037',
  'city-faribault': '27131',
  'city-golden-valley': '27053',
  'city-grand-rapids': '27061',
  'city-lakeville': '27037',
  'city-maple-grove': '27053',
  'city-marshall': '27083',
  'city-minneapolis': '27053',
  'city-new-ulm': '27015',
  'city-robbinsdale': '27053',
  'city-rochester': '27109',
  'city-roseville': '27123',
  'city-shoreview': '27123',
  'city-st-louis-park': '27053',
  'city-st-paul': '27123',
};

// A contract or agency city as entered, "City of St. Louis Park" or "Example Township", without the "City of".
const cityName = (name: string | null | undefined) => (name ? (CITY_AGENCY.exec(name)?.[1] ?? name) : null);

export interface ListRow {
  id: number;
  name: string | null;
  agency: string | null;
  state: string | null;
  number: string | null;
  bidOpening?: string | null;
  award?: string | null;
}

export interface Listed {
  row: ListRow;
  list: List;
}

export interface Detail {
  id: number;
  appUid: number | null;
  appSite: { fqdn: string | null } | null;
  agency: { name: string | null } | null;
  name: string | null;
  projects: string | null;
  bidOpening: string | null;
  award: string | null;
  description: string | null;
  abbreviatedText?: string | null;
  city: string | null;
  type: { name: string | null } | null;
  workTypes: { workType: { name: string | null } | null }[] | null;
  fullAdUrl: string | null;
  releaseToPublic: string | null;
  ownerName: string | null;
  engineerName: string | null;
  contractorId: number | null;
}

export interface Awardee {
  name: string;
  ref: string | null;
}

interface StoredRow {
  id: string;
  fetched_at: string;
  title: string;
  agency_number: string | null;
  status_raw: string | null;
  due_at: string | null;
  removed_at: string | null;
  awarded_on: string | null;
  awardee_name: string | null;
}

const OPPORTUNITY_COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'category',
  'agency_number',
  'state_project_number',
  'status',
  'status_raw',
  'posted_at',
  'due_at',
  'city_name',
  'county_fips',
  'contact',
  'detail_url',
  'documents',
] as const;
export type OpportunityRow = Record<(typeof OPPORTUNITY_COLUMNS)[number], string | null>;

const AWARD_COLUMNS = [
  'agency_id',
  'title',
  'contract_number',
  'state_project_number',
  'opportunity_source_record_id',
  'awardee_name',
  'awardee_name_norm',
  'awardee_ref',
  'awarded_on',
  'bid_opened_on',
] as const;
export type AwardRow = Record<(typeof AWARD_COLUMNS)[number], string | null>;

const upsertSql = (table: string, columns: readonly string[]) =>
  recordUpsert(`INSERT INTO ${table} (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at, ${columns.join(', ')})
  VALUES (${Array(7 + columns.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN ${table}.content_hash = excluded.content_hash THEN ${table}.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`);
const OPPORTUNITY_UPSERT = upsertSql('opportunities', OPPORTUNITY_COLUMNS);
const AWARD_UPSERT = upsertSql('contract_awards', AWARD_COLUMNS);

const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'contract_awards' AND record_id IN
  (SELECT id FROM contract_awards WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND (content_hash <> ?2 OR removed_at IS NOT NULL))`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id, source_as_of, first_seen_at)
  SELECT ?1, ?2, ?3, 'awardee', 'contract_awards', id, ?4, source_id, source_as_of, ?5 FROM contract_awards
  WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?6 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'contract_awards' AND p.record_id = contract_awards.id AND p.role = 'awardee')`;

const STORED = `SELECT o.source_record_id AS id, o.fetched_at, o.title, o.agency_number, o.status_raw, o.due_at, o.removed_at,
    a.awarded_on, a.awardee_name
  FROM opportunities o LEFT JOIN contract_awards a ON a.source_id = o.source_id AND a.source_record_id = o.source_record_id
  WHERE o.source_id = '${SOURCE_ID}'`;
const notListed = (table: string) =>
  `${table}.source_id = '${SOURCE_ID}' AND ${table}.removed_at IS NULL
  AND ${table}.source_record_id NOT IN (SELECT value FROM json_each(?1))`;

function cleanText(value: string | null | undefined): string | null {
  const text = value?.replace(/\s+/g, ' ').trim() ?? '';
  return text === '' ? null : text;
}

function joinText(values: (string | null | undefined)[]): string | null {
  const parts = values.map((value) => value?.trim() ?? '').filter((value) => value !== '');
  return parts.length === 0 ? null : parts.join('\n\n');
}

export function stateProjectNumber(text: string): string | null {
  return STATE_PROJECT.exec(text)?.[1] ?? null;
}

async function getData<T>(context: IngestContext, url: string, what: string): Promise<T | null> {
  const response = await context.fetch(url);
  if (response.status === 404) {
    await response.body?.cancel();
    return null;
  }
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  const body = (await response.json()) as { data?: T | null };
  return body.data ?? null;
}

async function fetchList(context: IngestContext, list: List): Promise<ListRow[]> {
  const response = await context.fetch(`${API_URL}list-${list}?limit=${LIST_LIMIT}&offset=0`);
  if (!response.ok) throw new Error(`${SOURCE_ID}: list-${list} answered HTTP ${response.status}`);
  const body = (await response.json()) as { data?: ListRow[]; meta?: { totalRows?: number } };
  if (!Array.isArray(body.data)) throw new Error(`${SOURCE_ID}: list-${list} has no data array`);
  if (body.meta?.totalRows !== body.data.length) {
    throw new Error(`${SOURCE_ID}: list-${list} returned ${body.data.length} of ${body.meta?.totalRows} rows`);
  }
  return body.data.filter((row) => row.state === 'Minnesota');
}

// Every Minnesota contract once, by its latest stage: awarded over out-for-bid over upcoming.
async function readLists(context: IngestContext): Promise<Map<number, Listed>> {
  const listed = new Map<number, Listed>();
  for (const list of ['upcoming', 'out-for-bid', 'awarded'] as const) {
    const rows = await fetchList(context, list);
    if (list === 'awarded' && rows.length === 0) {
      throw new Error(`${SOURCE_ID}: list-awarded has no Minnesota rows; refusing to treat every award as removed`);
    }
    for (const row of rows) listed.set(row.id, { row, list });
  }
  return listed;
}

function daysBefore(iso: string, days: number): string {
  return new Date(Date.parse(iso) - days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

// A contract is fetched again when it is new, came back, is open for bids, or its list values differ from the stored row.
export function needsDetail({ row, list }: Listed, stored: StoredRow | undefined, passStartedAt: string): boolean {
  if (stored === undefined) return true;
  if (stored.fetched_at >= passStartedAt) return false;
  if (stored.removed_at !== null || list === 'out-for-bid') return true;
  if (stored.status_raw !== list || stored.title !== cleanText(row.name) || stored.agency_number !== cleanText(row.number)) return true;
  if (list === 'upcoming') return row.bidOpening != null && stored.due_at !== httpDateToIso(row.bidOpening);
  if (row.award != null && stored.awarded_on !== row.award) return true;
  return stored.awardee_name === null && stored.awarded_on !== null && stored.awarded_on >= daysBefore(passStartedAt, AWARDEE_RECHECK_DAYS);
}

export function toOpportunity({ row, list }: Listed, detail: Detail | null): OpportunityRow {
  const title = cleanText(row.name) ?? cleanText(detail?.name);
  if (title === null) throw new Error(`${SOURCE_ID}: contract ${row.id} has no name`);
  const agencyName = cleanText(detail?.agency?.name) ?? cleanText(row.agency);
  const agency = agencyName === null ? null : agencyId(agencyName);
  const workTypes = (detail?.workTypes ?? []).map((entry) => cleanText(entry.workType?.name)).filter((name) => name !== null);
  return {
    agency_id: agency,
    title,
    description: joinText([detail?.description, detail?.abbreviatedText]),
    solicitation_type: 'bid',
    category: workTypes.length > 0 ? workTypes.join(', ') : cleanText(detail?.type?.name),
    agency_number: cleanText(row.number),
    state_project_number: stateProjectNumber(`${detail?.projects ?? ''} ${row.name ?? ''}`),
    status: STATUS[list],
    status_raw: list,
    posted_at: detail?.releaseToPublic ?? null,
    due_at: httpDateToIso(row.bidOpening ?? detail?.bidOpening ?? null),
    city_name: cityName(cleanText(detail?.city)) ?? CITY_AGENCY.exec(agencyName ?? '')?.[1] ?? null,
    county_fips: countyFipsForAgency(agency) ?? CITY_AGENCY_COUNTY[agency ?? ''] ?? null,
    contact: cleanText(detail?.engineerName) ?? cleanText(detail?.ownerName),
    detail_url: `${PAGE_URL}${list}/${row.id}`,
    documents: detail?.fullAdUrl ? JSON.stringify([{ title: 'Advertisement for bids', url: detail.fullAdUrl }]) : null,
  };
}

export function toAward({ row }: Listed, detail: Detail | null, awardee: Awardee | null, opportunity: OpportunityRow): AwardRow {
  const opened = httpDateToIso(detail?.bidOpening ?? null);
  return {
    agency_id: opportunity.agency_id,
    title: opportunity.title,
    contract_number: opportunity.agency_number,
    state_project_number: opportunity.state_project_number,
    opportunity_source_record_id: String(row.id),
    awardee_name: awardee?.name ?? null,
    awardee_name_norm: normalizeName(awardee?.name ?? null),
    awardee_ref: awardee?.ref ?? null,
    awarded_on: row.award ?? detail?.award ?? null,
    bid_opened_on: opened === null ? null : centralDate(new Date(opened)),
  };
}

// The awarded contractor is only in the agency's OneOffice: its contract names an organization, whose name carries its address in brackets.
async function fetchAwardee(context: IngestContext, detail: Detail): Promise<Awardee | null> {
  const host = detail.appSite?.fqdn;
  if (!host || detail.appUid == null) return null;
  // A consultant can run its own OneOffice (oneoffice.wsbeng.com), which does not answer from outside; MNdex only asks RTVision's.
  if (!ONEOFFICE_HOST.test(host)) {
    skip(context, `${SOURCE_ID}: contract ${detail.id} names OneOffice host "${host}", which MNdex does not ask; its awardee is left out`);
    return null;
  }
  const base = `https://${host}/api/table/`;
  const contract = await getData<{ contractor_id: number | null }>(
    context,
    `${base}construction/public:contract/${detail.appUid}`,
    `OneOffice contract ${detail.appUid} on ${host}`,
  );
  if (contract?.contractor_id == null) return null;
  const organization = await getData<{ name: string | null; connex_id: number | null }>(
    context,
    `${base}core/formSelect:organization/${contract.contractor_id}`,
    `OneOffice organization ${contract.contractor_id} on ${host}`,
  );
  const name = cleanText(organization?.name?.replace(BRACKETED_ADDRESS, ''));
  if (name === null) return null;
  // OneOffice gives 0 for a contractor it has not linked to Connex; only a positive id names one contractor.
  const ref = [organization?.connex_id, detail.contractorId].find((id) => id != null && id > 0);
  return { name, ref: ref === undefined ? null : String(ref) };
}

async function contractStatements(context: IngestContext, listed: Listed): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const id = String(listed.row.id);
  // A contract the detail call no longer finds is stored from its list row alone.
  const detail = await getData<Detail>(context, `${API_URL}${id}`, `contract ${id}`);
  const opportunity = toOpportunity(listed, detail);
  const opportunityValues = OPPORTUNITY_COLUMNS.map((column) => opportunity[column]);
  const statements = [
    ...upsertStatements(
      db,
      OPPORTUNITY_UPSERT,
      SOURCE_ID,
      id,
      now,
      null,
      await contentHash(opportunityValues),
      now,
      now,
      ...opportunityValues,
    ),
  ];
  if (listed.list !== 'awarded') return statements;
  const awardee = detail === null ? null : await fetchAwardee(context, detail);
  const award = toAward(listed, detail, awardee, opportunity);
  const awardValues = AWARD_COLUMNS.map((column) => award[column]);
  const hash = await contentHash(awardValues);
  statements.push(
    db.prepare(PEOPLE_DELETE).bind(id, hash),
    ...upsertStatements(db, AWARD_UPSERT, SOURCE_ID, id, now, null, hash, now, now, ...awardValues),
  );
  if (award.awardee_name !== null && award.awardee_name_norm !== null) {
    const kind = isBusinessName(award.awardee_name) ? 'business' : 'unknown';
    const sharedKey = award.awardee_ref === null ? null : `connex:${award.awardee_ref}`;
    statements.push(db.prepare(PEOPLE_INSERT).bind(award.awardee_name, award.awardee_name_norm, kind, sharedKey, now, id));
  }
  return statements;
}

async function writeBatch(context: IngestContext, statements: D1PreparedStatement[]): Promise<number> {
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === context.now).length;
}

// Contracts gone from every list are marked removed, and awards gone from the awarded list with their people_index rows.
async function markRemoved(context: IngestContext, listed: Map<number, Listed>): Promise<number> {
  const { db, now } = context;
  const all = JSON.stringify([...listed.keys()].map(String));
  const awarded = JSON.stringify([...listed.values()].filter((entry) => entry.list === 'awarded').map((entry) => String(entry.row.id)));
  const results = await db.batch([
    db
      .prepare(`UPDATE people_index SET removed_at = ?2 WHERE record_table = 'contract_awards' AND removed_at IS NULL
        AND record_id IN (SELECT id FROM contract_awards WHERE ${notListed('contract_awards')})`)
      .bind(awarded, now),
    db.prepare(`UPDATE contract_awards SET removed_at = ?2 WHERE ${notListed('contract_awards')}`).bind(awarded, now),
    db.prepare(`UPDATE opportunities SET removed_at = ?2 WHERE ${notListed('opportunities')}`).bind(all, now),
  ]);
  context.budget.queriesLeft -= 1;
  return results[1].meta.changes + results[2].meta.changes;
}

function pendingContracts(listed: Map<number, Listed>, stored: Map<string, StoredRow>, passStartedAt: string): Listed[] {
  const entries = [...listed.values()];
  const byList = (list: List) => entries.filter((entry) => entry.list === list);
  // Open bids first, then upcoming, then awards newest first (the list is oldest first).
  return [...byList('out-for-bid'), ...byList('upcoming'), ...byList('awarded').reverse()].filter((entry) =>
    needsDetail(entry, stored.get(String(entry.row.id)), passStartedAt),
  );
}

// Each tick reads the three lists, marks what left them removed, then fetches contracts that need it until the pass is done.
export async function ingestConnex(context: IngestContext): Promise<IngestResult> {
  const passStartedAt: string = context.cursor === null ? context.now : JSON.parse(context.cursor).passStartedAt;
  const pause = (rowsChanged: number): IngestResult => ({ done: false, cursor: JSON.stringify({ passStartedAt }), rowsChanged });
  if (!hasBudget(context.budget)) return pause(0);
  const listed = await readLists(context);
  const { results } = await context.db.prepare(STORED).all<StoredRow>();
  context.budget.queriesLeft -= 1;
  let rowsChanged = await markRemoved(context, listed);
  const pending = pendingContracts(listed, new Map(results.map((row) => [row.id, row])), passStartedAt);
  for (let start = 0; start < pending.length; start += CONTRACTS_PER_BATCH) {
    if (start >= CONTRACTS_PER_RUN || !hasBudget(context.budget)) return pause(rowsChanged);
    const statements: D1PreparedStatement[] = [];
    for (const entry of pending.slice(start, start + CONTRACTS_PER_BATCH)) {
      // Each contract is stored even when its awardee is skipped, so it counts as read and that skip never fails the run.
      countRead(context);
      statements.push(...(await contractStatements(context, entry)));
    }
    rowsChanged += await writeBatch(context, statements);
  }
  return { done: true, cursor: null, rowsChanged };
}

export const connex: IngestSource = { id: SOURCE_ID, intervalHours: 24, run: ingestConnex };
