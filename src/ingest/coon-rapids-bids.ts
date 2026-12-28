import { htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash, monthDateToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { solicitationType } from './state-register.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'coon-rapids-bids';
export const PAGE_URL = 'https://www.coonrapidsmn.gov/1150/Request-for-ProposalsQuotations';

const AGENCY_ID = agencyId('City of Coon Rapids');
const COUNTY_FIPS = '27003';
const WIDGET = 'data-widget-controller-path="/NewsFlash/Widget"';

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'status',
  'due_text',
  'city_name',
  'county_fips',
  'detail_url',
] as const;
type Opportunity = Record<(typeof COLUMNS)[number], string | null>;

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(`INSERT INTO opportunities (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    source_as_of = excluded.source_as_of,
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

export interface NewsItem {
  title: string;
  summary: string | null;
  url: string;
}

// The News Flash widget's items only; other widgets on the page also use `widgetItem`.
export function parseWidget(html: string): NewsItem[] {
  const start = html.indexOf(WIDGET);
  if (start === -1) return [];
  const next = html.indexOf('data-widget-controller-path=', start + WIDGET.length);
  const widget = html.slice(start, next === -1 ? undefined : next);
  return widget
    .split(/<li\b[^>]*\bclass="widgetItem"[^>]*>/i)
    .slice(1)
    .flatMap((item) => {
      const heading = /<h2\b[^>]*class="widgetTitle"[^>]*>[\s\S]*?<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(item);
      const title = heading === null ? null : htmlToText(heading[2]);
      if (heading === null || title === null) return [];
      const desc = /<div\b[^>]*class="widgetDesc"[^>]*>([\s\S]*?)<\/div>/i.exec(item)?.[1] ?? '';
      const summary = htmlToText(desc.replace(/<a\b[^>]*class="readOn"[^>]*>[\s\S]*?<\/a>/gi, ''));
      return [{ title, summary: summary?.replace(/\n/g, ' ') ?? null, url: new URL(heading[1], PAGE_URL).href }];
    });
}

// A News Flash item by its article id, a Document Center PDF by its document id, else the link itself.
export function recordId(item: NewsItem): string {
  const url = new URL(item.url);
  const article = url.searchParams.get('AID');
  if (article !== null) return `news:${article}`;
  const document = /\/DocumentCenter\/View\/(\d+)/i.exec(url.pathname)?.[1];
  return document === undefined ? item.url : `document:${document}`;
}

// "Deadline August 14, 2026": only a date with its year, so a listing never rolls into the next year.
export function dueDay(text: string | null): string | null {
  const match = /\b(?:deadline|due|close[sd]?|no later than|by)\b\D{0,40}?\b([A-Z][a-z]{2,8}\.? \d{1,2}, \d{4})\b/i.exec(text ?? '');
  return match === null ? null : monthDateToIso(match[1]);
}

// The city's own wording, which the shared reader does not know: "Solicitation for Proposals", "Request for Quotations".
function typeOf(title: string): string {
  if (/\bSolicitation for Proposals?\b/i.test(title)) return 'rfp';
  if (/\bRequests? for (?:Quotations?|Quotes?)\b/i.test(title)) return 'rfq';
  return solicitationType(title);
}

export function toOpportunity(item: NewsItem, now: string): Opportunity {
  const due = dueDay(item.summary);
  return {
    agency_id: AGENCY_ID,
    title: item.title,
    description: item.summary,
    solicitation_type: typeOf(item.title),
    status: due !== null && due < centralDate(new Date(now)) ? 'closed' : 'open',
    due_text: due,
    city_name: 'Coon Rapids',
    county_fips: COUNTY_FIPS,
    detail_url: item.url,
  };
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

// The page lists a few requests at most, so each run upserts them all and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const html = await response.text();
  // An empty widget still renders its container, so a page without one means the layout changed.
  if (!html.includes(WIDGET)) throw new Error(`${SOURCE_ID}: the page has no News Flash widget; refusing to mark every row removed`);
  const items = parseWidget(html);
  let rowsChanged = await markRemoved(context, items.map(recordId));
  if (items.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const item of items) {
    const opportunity = toOpportunity(item, context.now);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, recordId(item), now, null, await contentHash(values), now, now, ...values),
    );
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const coonRapidsBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
