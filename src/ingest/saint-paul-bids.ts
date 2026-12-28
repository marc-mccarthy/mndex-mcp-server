import { errorMessage } from '../tools/result.js';
import { withCookieJar } from './cookie-jar.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'saint-paul-bids';
export const BASE = 'https://sms-stpaul-prd.inforcloudsuite.com';
const APP = `${BASE}/fsm/SupplyManagementSupplier`;
const GROUP = 'csk.SupplierGroup=CoSP';
// The portal answers empty pages until a session is opened through its SSO servlet (docs/sources/saint-paul-bids.md).
export const SIGN_IN_URL = `${BASE}/sso/SSOServlet?_action=LOGINASSERT&_serviceName=FSM.IEFINAPP.SUPPLYMANAGEMENTSUPPLIER&_ssoTenant=STPAUL_PRD&_ssoOrigUrl=${encodeURIComponent(`${APP}/land/99-2?${GROUP}`)}`;
export const FIRST_PAGE_URL = `${APP}/list/SourcingEvent.XiAllEvents?pageop=load&pagesize=50&menu=SPEvents.SearchAllEvents&${GROUP}`;
export const summaryUrl = (company: number, event: number): string =>
  `${APP}/form/SourcingEvent%5BByCompany%5D%28${company}%2C${event}%29.XiSupplierPortalSummary?pageop=load&pagesize=1&${GROUP}`;

const COUNTY_FIPS = '27123';
const CITY = 'Saint Paul';
// Company 1 is the City; 3 the Saint Paul Public Library and 8 Saint Paul Regional Water Services post in the same portal.
const AGENCIES: Record<number, string> = {
  1: agencyId('City of Saint Paul'),
  3: 'saint-paul-public-library',
  8: 'saint-paul-regional-water-services',
};
const COLUMNS = [
  'agency_id',
  'department',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'status',
  'status_raw',
  'posted_at',
  'due_at',
  'city_name',
  'county_fips',
  'detail_url',
] as const;
export type Opportunity = Record<(typeof COLUMNS)[number], string | null>;

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(`INSERT INTO opportunities (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);
// A closed event keeps the description read while it was open.
const STORED_DESCRIPTIONS = `SELECT source_record_id AS id, description FROM opportunities
  WHERE source_id = ?1 AND source_record_id IN (SELECT value FROM json_each(?2))`;

type Field = { value?: unknown };
export interface EventRow {
  fields: Record<string, Field | undefined>;
}
interface ListPage {
  dataViewSet?: { data?: EventRow[]; pagingInfo?: { hasNext?: boolean }; pagingUrls?: { nextPageUrl?: string } };
}

export interface ListedEvent {
  company: number;
  event: number;
  name: string;
  type: string | null;
  status: string | null;
  cancelled: boolean;
  openDate: string | null;
  closeDate: string | null;
}

export interface Cursor {
  next: string;
}

const text = (value: unknown): string | null => {
  const trimmed = typeof value === 'string' ? value.replace(/[ \t]+/g, ' ').trim() : '';
  return trimmed === '' ? null : trimmed;
};
const field = (row: EventRow, name: string): unknown => row.fields[name]?.value;

export function toListedEvent(row: EventRow): ListedEvent {
  const company = Number(field(row, 'Company'));
  const event = Number(field(row, 'SourcingEvent'));
  const name = text(field(row, 'Name'));
  if (!Number.isInteger(company) || !Number.isInteger(event) || name === null)
    throw new Error(`${SOURCE_ID}: an event row has no company, number or name: ${JSON.stringify(row.fields).slice(0, 200)}`);
  return {
    company,
    event,
    name,
    type: text(field(row, 'SourcingEventType')),
    status: text(field(row, '_op_DerivedStatusForSupplier_spc_translation_cp_')),
    cancelled: field(row, 'EventCanceled') === true,
    openDate: text(field(row, '_op_OpenDate_spc_date_cp_')),
    closeDate: text(field(row, 'CloseDate')),
  };
}

// `YYYYMMDD` to a day; `YYYYMMDDhhmmss00` (UTC) to an ISO timestamp.
export function portalDay(value: string | null): string | null {
  // Two training events and one cancelled RFP carry 00000000.
  const match = value === null || value === '00000000' ? null : /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  return match === null ? null : `${match[1]}-${match[2]}-${match[3]}`;
}
export function portalTime(value: string | null): string | null {
  const match = value === null ? null : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})\d{2}$/.exec(value);
  return match === null ? null : `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}Z`;
}

const TYPES: [RegExp, Opportunity['solicitation_type']][] = [
  [/\bBID\b/, 'bid'],
  [/\bPROPOSALS?\b/, 'rfp'],
  [/\bQUOTES?\b|\bQUALIFICATIONS?\b/, 'rfq'],
  [/\bINFORMATION\b/, 'rfi'],
];
export const solicitationType = (type: string | null): Opportunity['solicitation_type'] =>
  TYPES.find(([pattern]) => pattern.test(type?.toUpperCase() ?? ''))?.[1] ?? 'other';

const STATUSES: Record<string, string> = {
  open: 'open',
  awarded: 'awarded',
  cancelled: 'cancelled',
  'pending award': 'closed',
  closed: 'closed',
};
export function status(event: ListedEvent): string {
  if (event.cancelled) return 'cancelled';
  return STATUSES[event.status?.toLowerCase() ?? ''] ?? 'unknown';
}

// "RFB-PW-WEST SIDE ..." names the department second: PW, PARKS, SPRWS, SPPL, SPPD, OFS.
const department = (name: string): string | null => /^[A-Z]{3,4}-([A-Z]+)-/.exec(name)?.[1] ?? null;

export function toOpportunity(event: ListedEvent, description: string | null): Opportunity {
  return {
    agency_id: AGENCIES[event.company] ?? `saint-paul-company-${event.company}`,
    department: department(event.name),
    title: event.name,
    description,
    solicitation_type: solicitationType(event.type),
    agency_number: `${event.event}`,
    status: status(event),
    status_raw: event.status,
    posted_at: portalDay(event.openDate),
    due_at: portalTime(event.closeDate),
    city_name: CITY,
    county_fips: COUNTY_FIPS,
    // Portal pages open only inside a portal session, so the link is the source's (SOURCE_INFO).
    detail_url: null,
  };
}

async function getJson(fetch: SourceFetch, url: string): Promise<unknown> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  const body = await response.text();
  if (body.trim() === '') throw new Error(`${SOURCE_ID}: ${url} answered an empty page; the portal session did not open`);
  return JSON.parse(body);
}

const recordId = (event: ListedEvent): string => `${event.company}-${event.event}`;

// An open event's description comes from its summary; any other keeps the one stored while it was open.
async function descriptions(context: IngestContext, fetch: SourceFetch, events: ListedEvent[]): Promise<Map<string, string | null>> {
  const { results } = await context.db
    .prepare(STORED_DESCRIPTIONS)
    .bind(SOURCE_ID, JSON.stringify(events.map(recordId)))
    .all<{ id: string; description: string | null }>();
  context.budget.queriesLeft -= 1;
  const found = new Map(results.map((row) => [row.id, row.description]));
  for (const event of events.filter((listed) => status(listed) === 'open')) {
    const summary = (await getJson(fetch, summaryUrl(event.company, event.event))) as EventRow;
    found.set(recordId(event), text(field(summary, 'Description')));
  }
  return found;
}

async function writePage(context: IngestContext, fetch: SourceFetch, events: ListedEvent[]): Promise<number> {
  const { db, now } = context;
  const statements: D1PreparedStatement[] = [];
  const described = await descriptions(context, fetch, events);
  for (const event of events) {
    const opportunity = toOpportunity(event, described.get(recordId(event)) ?? null);
    const values = COLUMNS.map((column) => opportunity[column]);
    const hash = await contentHash(values);
    statements.push(...upsertStatements(db, UPSERT, SOURCE_ID, recordId(event), now, null, hash, now, now, ...values));
  }
  if (statements.length === 0) return 0;
  const results = await db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  return results.filter((result) => result.results[0]?.changed_at === now).length;
}

// Every event, 50 a page, sorted by company (8, 3, then 1) and not by date, so every run reads every page (about 36).
// The cursor is the next page to read when the budget runs out mid-walk.
async function run(context: IngestContext): Promise<IngestResult> {
  const fetch = withCookieJar(context.fetch);
  const signIn = await fetch(SIGN_IN_URL);
  await signIn.body?.cancel();
  if (!signIn.ok) throw new Error(`${SOURCE_ID}: the portal sign-in answered HTTP ${signIn.status}`);
  const cursor: Cursor | null = context.cursor === null ? null : JSON.parse(context.cursor);
  let url: string | undefined = cursor?.next ?? FIRST_PAGE_URL;
  let rowsChanged = 0;
  let resuming = cursor !== null;
  while (url !== undefined) {
    if (!hasBudget(context.budget)) return { done: false, cursor: JSON.stringify({ next: url } satisfies Cursor), rowsChanged };
    let page: ListPage;
    let rows: EventRow[];
    try {
      page = (await getJson(fetch, url)) as ListPage;
      const data = page.dataViewSet?.data;
      if (!Array.isArray(data)) throw new Error(`${SOURCE_ID}: ${url} has no event list`);
      rows = data;
    } catch (error) {
      // A saved next-page URL the portal no longer answers would otherwise be retried forever; start the walk over.
      if (!resuming) throw error;
      console.log(`[mndex] ${SOURCE_ID}: resuming at ${url} failed (${errorMessage(error)}); starting over from the first page`);
      resuming = false;
      url = FIRST_PAGE_URL;
      continue;
    }
    resuming = false;
    const events = rows.map(toListedEvent);
    rowsChanged += await writePage(context, fetch, events);
    url = page.dataViewSet?.pagingInfo?.hasNext ? page.dataViewSet.pagingUrls?.nextPageUrl : undefined;
    if (url !== undefined) context.checkpoint?.(JSON.stringify({ next: url } satisfies Cursor));
  }
  return { done: true, cursor: null, rowsChanged };
}

export const saintPaulBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
