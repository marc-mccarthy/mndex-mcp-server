import { closeDroppedAddresses, DROPPED_ADDRESS, htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash, monthDateToIso } from './normalize.js';
import { dueDate } from './rochester-bids.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'shakopee-bids';
export const PAGE_URL = 'https://shakopeemn.gov/business_development/rfps_bids.php';

const AGENCY_ID = agencyId('City of Shakopee');
const COUNTY_FIPS = '27139';

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'questcdn_id',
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

export interface Posting {
  recordId: string;
  title: string;
  detailUrl: string;
  summary: string | null;
  opening: string | null;
  closing: string | null;
}

// One posting: its title link and summary line, then the opening and closing date cells.
function parsePosting(recordId: string, html: string): Posting {
  const link = /<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>\s*<br>([\s\S]*?)<\/td>/i.exec(html);
  const title = link === null ? null : htmlToText(link[2]);
  if (link === null || title === null) throw new Error(`${SOURCE_ID}: posting ${recordId} has no title link`);
  const dates = [...html.slice(link.index).matchAll(/<td\b[^>]*width="25%"[^>]*>([\s\S]*?)<\/td>/gi)];
  return {
    recordId,
    title,
    detailUrl: new URL(link[1], PAGE_URL).href,
    summary: htmlToText(link[3]),
    opening: dates[0] === undefined ? null : htmlToText(dates[0][1]),
    closing: dates[1] === undefined ? null : htmlToText(dates[1][1]),
  };
}

// The postings of the RFPs & Bids table; null when the page has no such table.
export function parseList(html: string): Posting[] | null {
  if (!/<table\b[^>]*class="rpfbids"/i.test(html)) return null;
  const parts = html.split(/<a name="rfpbid_rz(\d+)"><\/a>/i);
  const postings: Posting[] = [];
  for (let index = 1; index < parts.length; index += 2) postings.push(parsePosting(parts[index], parts[index + 1]));
  return postings;
}

// The advertisement text inside `#post`; null when the page has none.
export function parseDetail(html: string): string | null {
  return /<div id="post"[^>]*>([\s\S]*?)<\/div><!-- \/#post -->/i.exec(html)?.[1] ?? null;
}

// The source doc says not to store the contact's email, so mailto links and bare addresses are dropped.
function adText(body: string): string | null {
  const text = htmlToText(body.replace(/<a\b[^>]*\bhref="mailto:[^"]*"[^>]*>[\s\S]*?<\/a>/gi, DROPPED_ADDRESS));
  return text === null ? null : closeDroppedAddresses(text.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, DROPPED_ADDRESS));
}

function documents(body: string): string | null {
  const links = new Map<string, string>();
  for (const link of body.matchAll(/<a\b[^>]*\bhref=\s*"([^"]+\.pdf(?:\?[^"]*)?)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = new URL(link[1], PAGE_URL).href;
    if (!links.has(url)) links.set(url, htmlToText(link[2]) ?? url);
  }
  return links.size === 0 ? null : JSON.stringify([...links].map(([url, title]) => ({ title, url })));
}

export function solicitationType(text: string): 'bid' | 'rfp' | 'rfq' | null {
  if (/\bRFQ\b|Request for (Qualifications?|Quotes?|Quotations?)\b/i.test(text)) return 'rfq';
  if (/\bRFP\b|\bproposals?\b/i.test(text)) return 'rfp';
  return /\bbids?\b/i.test(text) ? 'bid' : null;
}

function joined(lines: (string | null)[]): string | null {
  const kept = lines.filter((line): line is string => line !== null);
  return kept.length === 0 ? null : kept.join('\n');
}

// Expired postings stay listed for months, so a posting is open only until its closing time passes.
export function toOpportunity(posting: Posting, body: string, now: string): Opportunity {
  const due = dueDate(posting.closing);
  const past = due.due_at === null ? due.due_text !== null && due.due_text < centralDate(new Date(now)) : due.due_at < now;
  const text = adText(body);
  const openingDay = /^[A-Za-z]+ \d{1,2}, \d{4}/.exec(posting.opening ?? '')?.[0];
  return {
    agency_id: AGENCY_ID,
    title: posting.title,
    description: joined([posting.summary, text]),
    solicitation_type: solicitationType(`${posting.title}\n${text ?? ''}`),
    agency_number: /\bProject No\.?\s*([A-Z0-9][A-Z0-9-]*[A-Z0-9])/i.exec(posting.summary ?? '')?.[1] ?? null,
    questcdn_id: /\bQuest(?:CDN)? project #?\s*(\d+)/i.exec(text ?? '')?.[1] ?? null,
    status: past ? 'closed' : 'open',
    posted_at: openingDay === undefined ? null : monthDateToIso(openingDay),
    due_at: due.due_at,
    due_text: due.due_text,
    city_name: 'Shakopee',
    county_fips: COUNTY_FIPS,
    detail_url: posting.detailUrl,
    documents: documents(body),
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

async function fetchDetail(context: IngestContext, posting: Posting): Promise<string> {
  const response = await context.fetch(posting.detailUrl);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${posting.detailUrl} answered HTTP ${response.status}`);
  const body = parseDetail(await response.text());
  if (body === null) throw new Error(`${SOURCE_ID}: ${posting.detailUrl} has no posting text`);
  return body;
}

// The list holds a few dozen postings at most, so each run reads every detail page and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const postings = parseList(await response.text());
  if (postings === null) throw new Error(`${SOURCE_ID}: the page has no RFPs & Bids table; refusing to mark every row removed`);
  const statements: D1PreparedStatement[] = [];
  for (const posting of postings) {
    const opportunity = toOpportunity(posting, await fetchDetail(context, posting), context.now);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    const hash = await contentHash(values);
    statements.push(...upsertStatements(context.db, UPSERT, SOURCE_ID, posting.recordId, now, null, hash, now, now, ...values));
  }
  let rowsChanged = await markRemoved(
    context,
    postings.map((posting) => posting.recordId),
  );
  if (statements.length === 0) return { done: true, cursor: null, rowsChanged };
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const shakopeeBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
