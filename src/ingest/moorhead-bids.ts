import { htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash, monthDateToIso } from './normalize.js';
import { dueDate } from './rochester-bids.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'moorhead-bids';
export const PAGE_URL = 'https://www.moorheadmn.gov/business-development/bids-and-procurement/';

const AGENCY_ID = agencyId('City of Moorhead');
const COUNTY_FIPS = '27027';

const COLUMNS = [
  'agency_id',
  'department',
  'title',
  'description',
  'solicitation_type',
  'status',
  'posted_at',
  'due_at',
  'due_text',
  'city_name',
  'county_fips',
  'detail_url',
  'documents',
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

export interface Post {
  title: string;
  posted: string | null;
  category: string | null;
  body: string;
}

// The paths of the Open RFPs feed's posts; null when the page has no feed list. Each item nests its own category
// list, so the titles are read from the feed's start rather than up to its first `</ul>`.
export function parseFeed(html: string): string[] | null {
  const start = html.search(/<ul\b[^>]*class="gs-feed-list-news\b/i);
  if (start === -1) return null;
  return [...html.slice(start).matchAll(/<a\b([^>]*\bclass="gs-feed-list-title\b[^>]*)>/gi)].flatMap((link) => {
    const href = /\bhref="([^"]+)"/i.exec(link[1])?.[1];
    return href === undefined ? [] : [new URL(href, PAGE_URL).pathname];
  });
}

export function parsePost(html: string): Post | null {
  const heading = /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  const title = heading === null ? null : htmlToText(heading[1]);
  if (heading === null || title === null) return null;
  const rest = html.slice(heading.index);
  const posted = /<span\b[^>]*class="gs-news-details-date"[^>]*>([\s\S]*?)<\/span>/i.exec(rest)?.[1];
  const categories = /<ul\b[^>]*class="gs-news-details-categories"[^>]*>([\s\S]*?)<\/ul>/i.exec(rest)?.[1] ?? '';
  const category = /\btitle="RFP - ([^"]+)"/i.exec(categories)?.[1];
  const body = /<div\b[^>]*class="text base-text\b[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(rest)?.[1] ?? '';
  return { title, posted: posted === undefined ? null : htmlToText(posted), category: category ?? null, body };
}

function documents(body: string): string | null {
  const links = new Map<string, string>();
  for (const link of body.matchAll(/<a\b[^>]*\bhref="([^"]+\.pdf)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = new URL(link[1], PAGE_URL).href;
    const title = htmlToText(link[2]);
    if (title !== null && !links.has(url)) links.set(url, title);
  }
  return links.size === 0 ? null : JSON.stringify([...links].map(([url, title]) => ({ title, url })));
}

// The closing line of the timeline ("RFP closes at 2:00 pm on August 14, 2026"), else any line naming a due date.
function closingLine(body: string): string | null {
  const lines = (htmlToText(body) ?? '').split('\n');
  return lines.find((line) => /\bclos(es|ing)\b/i.test(line)) ?? lines.find((line) => /\bdue\b/i.test(line)) ?? null;
}

export function solicitationType(title: string): 'rfp' | 'rfq' {
  return /\bRFQ\b|Request for (Qualifications?|Quotes?|Quotations?)\b/i.test(title) ? 'rfq' : 'rfp';
}

// Listed means open, until the closing date passes; the city deletes the post some time after it closes.
export function toOpportunity(path: string, post: Post, now: string): Opportunity {
  const due = dueDate(closingLine(post.body));
  const past = due.due_at === null ? due.due_text !== null && due.due_text < centralDate(new Date(now)) : due.due_at < now;
  return {
    agency_id: AGENCY_ID,
    department: post.category,
    title: post.title,
    description: htmlToText(post.body),
    solicitation_type: solicitationType(post.title),
    status: past ? 'closed' : 'open',
    posted_at: post.posted === null ? null : monthDateToIso(post.posted),
    due_at: due.due_at,
    due_text: due.due_text,
    city_name: 'Moorhead',
    county_fips: COUNTY_FIPS,
    detail_url: new URL(path, PAGE_URL).href,
    documents: documents(post.body),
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

async function fetchPost(context: IngestContext, path: string): Promise<Post> {
  const url = new URL(path, PAGE_URL).href;
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  const post = parsePost(await response.text());
  if (post === null) throw new Error(`${SOURCE_ID}: ${url} has no title`);
  return post;
}

// The feed lists a few open RFPs at most, so each run reads every listed post and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const paths = parseFeed(await response.text());
  if (paths === null) throw new Error(`${SOURCE_ID}: the page has no Open RFPs feed; refusing to mark every row removed`);
  const statements: D1PreparedStatement[] = [];
  for (const path of paths) {
    const opportunity = toOpportunity(path, await fetchPost(context, path), context.now);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(...upsertStatements(context.db, UPSERT, SOURCE_ID, path, now, null, await contentHash(values), now, now, ...values));
  }
  let rowsChanged = await markRemoved(context, paths);
  if (statements.length === 0) return { done: true, cursor: null, rowsChanged };
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const moorheadBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
