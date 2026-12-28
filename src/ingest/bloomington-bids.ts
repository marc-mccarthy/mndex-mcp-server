import { errorMessage } from '../tools/result.js';
import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'bloomington-bids';
export const LIST_URL = 'https://www.bloomingtonmn.gov/pur/bids-and-requests-proposals-advertisement';

const AGENCY_ID = agencyId('City of Bloomington');
const COUNTY_FIPS = '27053';
const STATEMENTS_PER_BATCH = 200;
const PROJECT_PREFIX = /^(\d{2}-\d{1,3})\s+/;

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'status',
  'status_raw',
  'due_at',
  'due_text',
  'city_name',
  'county_fips',
  'detail_url',
  'documents',
] as const;
export type Opportunity = Record<(typeof COLUMNS)[number], string | null> & {
  solicitation_type: 'bid' | 'rfp' | 'rfq' | 'rfi' | 'other';
};
// A Recently Closed row has only a title and link, so the text it lacks is kept from the stored open row.
const KEPT_COLUMNS = new Set<string>(['description', 'due_at', 'due_text', 'documents']);

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(`INSERT INTO opportunities (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) =>
      KEPT_COLUMNS.has(column) ? `${column} = COALESCE(excluded.${column}, opportunities.${column})` : `${column} = excluded.${column}`,
    ).join(', ')}`);

export function solicitationType(title: string): Opportunity['solicitation_type'] {
  if (/\bRFP\b|Request for Proposals?\b/i.test(title)) return 'rfp';
  if (/\bRFQ\b|Request for (Qualifications|Quotes?)\b/i.test(title)) return 'rfq';
  if (/\bRFI\b|Request for (Information|Developer Interest)\b/i.test(title)) return 'rfi';
  if (/\bbids?\b/i.test(title)) return 'bid';
  return 'other';
}

// A bid's own page names its type under Request Type ("Request for Quotes"); the list does not.
export function requestType(html: string): Opportunity['solicitation_type'] {
  const type = /class="field field-request-type[^"]*">([^<]*)</.exec(html)?.[1];
  return solicitationType(type ?? '');
}

async function storedTypes(context: IngestContext, keys: string[]): Promise<Map<string, Opportunity['solicitation_type']>> {
  const { results } = await context.db
    .prepare(`SELECT source_record_id, solicitation_type FROM opportunities WHERE source_id = ?1
      AND source_record_id IN (SELECT value FROM json_each(?2)) AND solicitation_type != 'other'`)
    .bind(SOURCE_ID, JSON.stringify(keys))
    .all<{ source_record_id: string; solicitation_type: Opportunity['solicitation_type'] }>();
  context.budget.queriesLeft -= 1;
  return new Map(results.map((row) => [row.source_record_id, row.solicitation_type]));
}

async function pageType(context: IngestContext, url: string): Promise<Opportunity['solicitation_type']> {
  try {
    const page = await context.fetch(url);
    if (page.ok) return requestType(await page.text());
    console.log(`[mndex] ${SOURCE_ID}: ${url} answered HTTP ${page.status}; its type stays other`);
  } catch (error) {
    console.log(`[mndex] ${SOURCE_ID}: ${url} could not be read (${errorMessage(error)}); its type stays other`);
  }
  return 'other';
}

// A row whose title names no type keeps the type already stored; an open one with none stored reads its own page.
async function fillTypes(context: IngestContext, opportunities: Map<string, Opportunity>): Promise<void> {
  const untyped = [...opportunities].filter(([, row]) => row.solicitation_type === 'other');
  if (untyped.length === 0) return;
  const stored = await storedTypes(
    context,
    untyped.map(([key]) => key),
  );
  for (const [key, row] of untyped) {
    const known = stored.get(key);
    if (known !== undefined) row.solicitation_type = known;
    else if (row.status_raw === 'Open' && row.detail_url !== null) row.solicitation_type = await pageType(context, row.detail_url);
  }
}

// The page marks `2026-12-22T11:00:00Z`, but the value is Central wall-clock time.
export function deadlineToIso(value: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? '');
  if (match === null) return null;
  const hour = Number(match[4]);
  const clock = `${hour % 12 || 12}:${match[5]} ${hour < 12 ? 'AM' : 'PM'}`;
  return usDateTimeToIso(`${Number(match[2])}/${Number(match[3])}/${match[1]} ${clock}`);
}

const field = (row: string, name: string) =>
  new RegExp(`views-field-${name}"[^>]*>(?:<span[^>]*>[\\s\\S]*?</span>)?\\s*<div class="field-content">([\\s\\S]*?)</div></div>`).exec(
    row,
  )?.[1];

function documents(body: string | undefined): string | null {
  const links = [...(body ?? '').matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((link) => ({
    title: htmlToText(link[2]) ?? link[1],
    url: new URL(link[1], LIST_URL).href,
  }));
  return links.length === 0 ? null : JSON.stringify(links);
}

function toOpportunity(row: string, open: boolean, now: string): [string, Opportunity] {
  const link = /<h[23] class="field-content"><a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(row);
  if (link === null) throw new Error(`${SOURCE_ID}: a bid row has no title link: ${htmlToText(row) ?? ''}`);
  const fullTitle = htmlToText(link[2]) ?? link[1];
  const prefix = PROJECT_PREFIX.exec(fullTitle);
  const number = htmlToText(field(row, 'field-project-number') ?? '') ?? prefix?.[1] ?? null;
  const detailUrl = new URL(link[1], LIST_URL).href;
  const body = open ? field(row, 'body') : undefined;
  const deadline = open ? /<time datetime="([^"]+)">([\s\S]*?)<\/time>/.exec(row) : null;
  const dueAt = deadlineToIso(deadline?.[1]);
  const status = open ? (dueAt === null || dueAt >= now ? 'open' : 'closed') : 'closed';
  return [
    number ?? new URL(detailUrl).pathname,
    {
      agency_id: AGENCY_ID,
      title: fullTitle.slice(prefix?.[0].length ?? 0),
      description: htmlToText(body ?? ''),
      solicitation_type: solicitationType(fullTitle),
      agency_number: number,
      status,
      status_raw: open ? 'Open' : 'Recently Closed',
      due_at: dueAt,
      due_text: dueAt === null && deadline !== null ? htmlToText(deadline[2]) : null,
      city_name: 'Bloomington',
      county_fips: COUNTY_FIPS,
      detail_url: detailUrl,
      documents: documents(body),
    },
  ];
}

function viewRows(html: string, view: string): string[] {
  const start = html.indexOf(`class="view bids ${view} `);
  if (start === -1) return [];
  const section = html.slice(start).split(/class="views-element-container"|class="section-item"/)[0];
  return section.split(/<div class="views-row">/).slice(1);
}

// Open rows win over Recently Closed ones with the same key.
export function parseBidPage(html: string, now: string): Map<string, Opportunity> {
  const opportunities = new Map<string, Opportunity>();
  for (const row of viewRows(html, 'recently-closed')) opportunities.set(...toOpportunity(row, false, now));
  for (const row of viewRows(html, 'open-bids')) opportunities.set(...toOpportunity(row, true, now));
  if (opportunities.size === 0) throw new Error(`${SOURCE_ID}: the bid page has no bids; refusing to mark every bid removed`);
  return opportunities;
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

// The one page holds every listed bid, so each run reads it whole, upserts every row and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(LIST_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${LIST_URL} answered HTTP ${response.status}`);
  const opportunities = parseBidPage(await response.text(), context.now);
  await fillTypes(context, opportunities);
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

export const bloomingtonBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
