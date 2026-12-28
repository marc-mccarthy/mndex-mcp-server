import { htmlToText } from './civicplus-bids.js';
import { withCookieJar } from './cookie-jar.js';
import type { SourceFetch } from './fetch.js';
import { agencyId, contentHash, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'hennepin-supplier-portal';
const BASE_URL = 'https://supplier.hennepin.us/psc/fprd/SUPPLIER/ERP/c/';
export const LIST_URL = `${BASE_URL}SCP_PUBLIC_MENU_FL.SCP_PUB_BID_CMP_FL.GBL`;

const AGENCY_ID = agencyId('Hennepin County');
const COUNTY_FIPS = '27053';
const STATEMENTS_PER_BATCH = 200;

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'category',
  'agency_number',
  'status',
  'status_raw',
  'posted_at',
  'due_at',
  'due_text',
  'county_fips',
  'contact',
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

export interface ListRow {
  id: string;
  name: string;
  category: string | null;
  start: string | null;
  end: string | null;
}

interface ListPage {
  rows: ListRow[];
  stateNum: string;
  sid: string;
}

const escapeId = (id: string) => id.replace(/\$/g, '\\$');

function span(html: string, id: string): string | null {
  const match = new RegExp(`id='${escapeId(id)}' >([\\s\\S]*?)</span>`).exec(html);
  return match === null ? null : htmlToText(match[1]);
}

const hidden = (html: string, name: string) => new RegExp(`id='${name}' value='([^']*)'`).exec(html)?.[1];

export function parseListPage(html: string): ListPage {
  const stateNum = hidden(html, 'ICStateNum');
  const sid = hidden(html, 'ICSID');
  if (stateNum === undefined || sid === undefined) throw new Error(`${SOURCE_ID}: the open events page has no ICStateNum or ICSID`);
  const rows: ListRow[] = [];
  for (let n = 0; ; n++) {
    const id = span(html, `SCP_PUB_AUC_VW_AUC_ID$${n}`);
    if (id === null) break;
    rows.push({
      id,
      name: span(html, `SCP_PUB_AUC_VW_AUC_NAME$${n}`) ?? id,
      category: span(html, `HC_AUC_TP_OP_VW_XLATLONGNAME$${n}`),
      start: span(html, `SCP_COSP_WK_FL_SCP_STRT_DATE_CHAR$${n}`),
      end: span(html, `SCP_COSP_WK_FL_SCP_END_DATE_CHAR$${n}`),
    });
  }
  return { rows, stateNum, sid };
}

// The portal prints `12/09/2026 03:00 PM CST`; the zone always matches Central time, so it is dropped.
export function portalTimeToIso(value: string | null): string | null {
  return value === null ? null : usDateTimeToIso(value.replace(/\s+C[SD]T$/i, ''));
}

export function solicitationType(id: string): string {
  if (/^PFP/i.test(id)) return 'rfp';
  if (/^[CN]FB/i.test(id)) return 'bid';
  return 'other';
}

export function status(raw: string | null, dueAt: string | null, now: string): string {
  if (raw === 'Posted') return dueAt !== null && dueAt < now ? 'closed' : 'open';
  if (raw === 'Awarded') return 'awarded';
  if (raw === 'Cancelled') return 'cancelled';
  if (raw === 'Not Awarded' || raw === 'Pending Award') return 'closed';
  return 'unknown';
}

function detailUrl(id: string, round: string | null, version: string | null): string {
  const params = new URLSearchParams({
    Page: 'AUC_RESP_INQ_DTL',
    Action: 'U',
    AUC_ID: id,
    AUC_ROUND: round ?? '1',
    AUC_VERSION: version ?? '1',
    BIDDER_ID: '9999999999',
    BIDDER_LOC: '1',
    BIDDER_SETID: 'HNCTY',
    BIDDER_TYPE: 'B',
    BUSINESS_UNIT: 'HNCTY',
  });
  return `${BASE_URL}AUC_MANAGE_BIDS.AUC_RESP_INQ_DTL.GBL?${params}`;
}

export function parseDetail(html: string, row: ListRow, now: string): Opportunity {
  const field = (name: string) => span(html, `SCP_P_AUCDTL_VW_${name}$0`);
  const id = field('AUC_ID');
  if (id !== row.id) throw new Error(`${SOURCE_ID}: asked for event ${row.id} but the detail page shows ${id ?? 'no event'}`);
  const end = field('SCP_END_DATE_CHAR') ?? row.end;
  const dueAt = portalTimeToIso(end);
  const statusRaw = field('AUC_STATUS');
  return {
    agency_id: AGENCY_ID,
    title: field('AUC_NAME') ?? row.name,
    description: field('DESCRLONG'),
    solicitation_type: solicitationType(id),
    category: row.category,
    agency_number: id,
    status: status(statusRaw, dueAt, now),
    status_raw: statusRaw,
    posted_at: portalTimeToIso(field('SCP_STRT_DATE_CHAR') ?? row.start),
    due_at: dueAt,
    due_text: dueAt === null ? end : null,
    county_fips: COUNTY_FIPS,
    contact: field('NAME1'),
    detail_url: detailUrl(id, field('AUC_ROUND'), field('AUC_VERSION')),
  };
}

async function readText(response: Response, what: string): Promise<string> {
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${what} answered HTTP ${response.status}`);
  return response.text();
}

async function getList(fetch: SourceFetch): Promise<ListPage> {
  return parseListPage(await readText(await fetch(LIST_URL), LIST_URL));
}

// PeopleSoft opens a row's detail with a form POST naming the row's index and the page state, so each POST needs a list read first.
async function readDetail(fetch: SourceFetch, page: ListPage, row: ListRow, now: string): Promise<Opportunity | null> {
  const index = page.rows.findIndex((candidate) => candidate.id === row.id);
  if (index === -1) return null;
  const body = new URLSearchParams({
    ICType: 'Panel',
    ICElementNum: '0',
    ICStateNum: page.stateNum,
    ICAction: `SCP_COSP_WK_FL_DESCR$${index}`,
    ICSID: page.sid,
  });
  const response = await fetch(LIST_URL, {
    method: 'POST',
    body: body.toString(),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
  });
  return parseDetail(await readText(response, `the ${row.id} detail POST`), row, now);
}

async function markRemoved(context: IngestContext, keys: string[]): Promise<number> {
  const result = await context.db
    .prepare(`UPDATE opportunities SET removed_at = ?3 WHERE source_id = ?1 AND removed_at IS NULL
      AND source_record_id NOT IN (SELECT value FROM json_each(?2))`)
    .bind(SOURCE_ID, JSON.stringify(keys), context.now)
    .run();
  context.budget.queriesLeft -= 1;
  return result.meta.changes;
}

// About six events are open at a time, so each run reads every one, upserts it and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const fetch = withCookieJar(context.fetch);
  const first = await getList(fetch);
  if (first.rows.length === 0) throw new Error(`${SOURCE_ID}: the open events list is empty; refusing to mark every event removed`);
  const opportunities = new Map<string, Opportunity>();
  let page: ListPage | null = first;
  for (const row of first.rows) {
    const opportunity = await readDetail(fetch, page ?? (await getList(fetch)), row, context.now);
    page = null;
    if (opportunity !== null) opportunities.set(row.id, opportunity);
  }
  const statements: D1PreparedStatement[] = [];
  for (const [key, row] of opportunities) {
    const values = COLUMNS.map((column) => row[column]);
    const now = context.now;
    statements.push(...upsertStatements(context.db, UPSERT, SOURCE_ID, key, now, null, await contentHash(values), now, now, ...values));
  }
  let rowsChanged = await markRemoved(context, [...opportunities.keys()]);
  for (let start = 0; start < statements.length; start += STATEMENTS_PER_BATCH) {
    const results = await context.db.batch<{ changed_at: string }>(statements.slice(start, start + STATEMENTS_PER_BATCH));
    context.budget.queriesLeft -= 1;
    rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  }
  return { done: true, cursor: null, rowsChanged };
}

export const hennepinSupplierPortal: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
