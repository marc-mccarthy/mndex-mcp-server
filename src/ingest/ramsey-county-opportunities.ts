import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash, monthDateToIso, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { solicitationType } from './state-register.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'ramsey-county-opportunities';
export const SITE_URL = 'https://www.ramseycountymn.gov';
export const LIST_PATH = '/businesses/doing-business-ramsey-county';

const AGENCY_ID = agencyId('Ramsey County');
const COUNTY_FIPS = '27123';

const COLUMNS = [
  'agency_id',
  'department',
  'title',
  'description',
  'solicitation_type',
  'status',
  'status_raw',
  'due_at',
  'due_text',
  'county_fips',
  'estimate_cents',
  'contact',
  'detail_url',
  'documents',
] as const;
type Opportunity = Record<(typeof COLUMNS)[number], string | number | null>;

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const UPSERT = recordUpsert(`INSERT INTO opportunities (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${Array(7 + COLUMNS.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

interface RichText {
  __typename: string;
  body?: { processed?: string | null } | null;
}

interface NodeResource {
  id: string;
  path: string;
  title: string;
  summary?: string | null;
  requiredPageDepartment?: { name: string } | null;
  content?: RichText[] | null;
}

// Each page embeds its Drupal node as Next.js page data, so no build id is needed.
export function nodeOf(html: string, url: string): NodeResource {
  const script = /<script id="__NEXT_DATA__" type="application\/json"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  const node = script === null ? undefined : JSON.parse(script[1])?.props?.pageProps?.nodeResource;
  if (node?.id === undefined) throw new Error(`${SOURCE_ID}: ${url} has no page data`);
  return node;
}

const richHtml = (node: NodeResource): string =>
  (node.content ?? [])
    .filter((paragraph) => paragraph.__typename === 'ParagraphRichText')
    .map((paragraph) => paragraph.body?.processed ?? '')
    .join('\n');

function listPaths(html: string, heading: string): string[] {
  const section = new RegExp(`<h2>${heading}</h2>([\\s\\S]*?)(?=<h2|$)`, 'i').exec(html)?.[1];
  if (section === undefined) throw new Error(`${SOURCE_ID}: the listing has no "${heading}" heading`);
  return [...section.matchAll(/<a\b[^>]*\bhref="([^"]+)"/gi)].map((link) => link[1]).filter((path) => path.startsWith(`${LIST_PATH}/`));
}

// Each opportunity page path, open or closed; a page in both lists counts as open.
export function parseListing(listing: NodeResource): Map<string, 'open' | 'closed'> {
  const html = richHtml(listing);
  const statuses = new Map<string, 'open' | 'closed'>();
  for (const path of listPaths(html, 'Closed opportunities')) statuses.set(path, 'closed');
  for (const path of listPaths(html, 'Open opportunities')) statuses.set(path, 'open');
  return statuses;
}

const DATE = /\b([A-Z][a-z]{2,8})\.? (\d{1,2}), (\d{4})\b/;
const TIME = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b/i;

// The page states the deadline in prose, e.g. "submit the application by 3 p.m. CST on Dec. 15, 2026".
// CST or CDT is read as Minnesota wall-clock time.
export function dueDate(text: string): { due_at: string | null; due_text: string | null } {
  const phrase = /\b(?:submit(?:ted)?|received|due)\b[^.\n]*?\bby\s+([^\n]*)/i.exec(text)?.[1] ?? '';
  const date = DATE.exec(phrase);
  const day = date === null ? null : monthDateToIso(date[0]);
  if (date === null || day === null) return { due_at: null, due_text: null };
  const time = TIME.exec(phrase.slice(0, date.index + date[0].length + 20));
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const clock = time === null ? null : `${time[1]}:${time[2] ?? '00'} ${time[3].toUpperCase()}M`;
  const at = clock === null ? null : usDateTimeToIso(`${month}/${dayOfMonth}/${year} ${clock}`);
  return at === null ? { due_at: null, due_text: date[0] } : { due_at: at, due_text: null };
}

// The amount in the sentence that says what the county expects to award.
export function estimateCents(text: string): number | null {
  const amount = /\baward[^.\n]*?\$\s?([\d,]+(?:\.\d{2})?)/i.exec(text)?.[1];
  return amount === undefined ? null : Math.round(Number(amount.replace(/,/g, '')) * 100);
}

function documents(html: string): string | null {
  const links = [...html.matchAll(/<a\b[^>]*\bhref="(https:\/\/assets\.ramseycountymn\.gov\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map(
    (link) => ({ title: htmlToText(link[2]) ?? link[1], url: link[1] }),
  );
  return links.length === 0 ? null : JSON.stringify(links);
}

export function toOpportunity(node: NodeResource, listed: 'open' | 'closed', now: string): Opportunity {
  const html = richHtml(node);
  const text = htmlToText(html) ?? '';
  const due = dueDate(text);
  const pastDue = due.due_at !== null && due.due_at < now;
  return {
    agency_id: AGENCY_ID,
    department: node.requiredPageDepartment?.name ?? null,
    title: node.title,
    description: htmlToText(node.summary ?? ''),
    solicitation_type: solicitationType(node.title),
    status: listed === 'open' && !pastDue ? 'open' : 'closed',
    status_raw: listed === 'open' ? 'Open opportunities' : 'Closed opportunities',
    due_at: due.due_at,
    due_text: due.due_text,
    county_fips: COUNTY_FIPS,
    estimate_cents: estimateCents(text),
    contact: /href="mailto:([^"?]+)/i.exec(html)?.[1] ?? null,
    detail_url: `${SITE_URL}${node.path}`,
    documents: documents(html),
  };
}

async function fetchNode(context: IngestContext, path: string): Promise<NodeResource> {
  const url = `${SITE_URL}${path}`;
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return nodeOf(await response.text(), url);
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

// The listing names about ten pages, so each run reads every one, upserts them all and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const listed = parseListing(await fetchNode(context, LIST_PATH));
  if (listed.size === 0) throw new Error(`${SOURCE_ID}: the listing has no opportunities; refusing to mark every one removed`);
  const statements: D1PreparedStatement[] = [];
  const keys: string[] = [];
  for (const [path, status] of listed) {
    const node = await fetchNode(context, path);
    const row = toOpportunity(node, status, context.now);
    const values = COLUMNS.map((column) => row[column]);
    const now = context.now;
    keys.push(node.id);
    statements.push(...upsertStatements(context.db, UPSERT, SOURCE_ID, node.id, now, null, await contentHash(values), now, now, ...values));
  }
  let rowsChanged = await markRemoved(context, keys);
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const ramseyCountyOpportunities: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
