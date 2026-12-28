import { htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash } from './normalize.js';
import { dueDate } from './rochester-bids.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'minnetonka-bids';
export const PAGE_URL = 'https://www.minnetonkamn.gov/services/projects/bid-postings';

const AGENCY_ID = agencyId('City of Minnetonka');
const COUNTY_FIPS = '27053';
const WIDGET = /class=["']accordion_widget\b/;

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'questcdn_id',
  'status',
  'due_at',
  'due_text',
  'city_name',
  'county_fips',
  'contact',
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

export interface Quantity {
  item: string;
  quantity: string;
  unit: string;
}

export interface BidItem {
  accordionId: string;
  title: string;
  project: string | null;
  bidNumber: string | null;
  deadline: string | null;
  location: string | null;
  overview: string | null;
  quantities: Quantity[];
  questcdnId: string | null;
  contact: string | null;
}

// The line after a heading line such as "Bid Deadline"; headings vary in markup, so this keys on text.
function after(lines: string[], heading: string): string | null {
  const index = lines.findIndex((line) => line.toLowerCase() === heading);
  return index === -1 ? null : (lines[index + 1] ?? null);
}

function quantities(body: string): Quantity[] {
  const table = /<table\b[^>]*>([\s\S]*?)<\/table>/i.exec(body)?.[1] ?? '';
  return [...table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].flatMap((row) => {
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => htmlToText(cell[1]) ?? '');
    if (cells.length < 3 || cells[0] === '' || /^item$/i.test(cells[0])) return [];
    return [{ item: cells[0], quantity: cells[1], unit: cells[2] }];
  });
}

// "Contact Kevin Rudd, PE - Project Engineer, 651-..." or "Direct inquiries to Matt Blazer, Bolton & Menk, 612-.... No questions ..."
function contactOf(lines: string[]): string | null {
  const line = lines.find((text) => /^(?:Direct inquiries to|Contact)\s+\S/i.test(text));
  return line === undefined
    ? null
    : line
        .replace(/^(?:Direct inquiries to|Contact)\s+/i, '')
        .split(/\.\s/)[0]
        .replace(/\.$/, '');
}

function parseItem(item: string): BidItem | null {
  const accordionId = /^\s*id=["']([^"']*)["']/.exec(item)?.[1] ?? '';
  const title = htmlToText(/class=["']title["'][^>]*>([\s\S]*?)<\/div>/i.exec(item)?.[1] ?? '');
  const start = item.search(/class=["']inner-content["']/);
  const body = start === -1 ? '' : item.slice(item.indexOf('>', start) + 1);
  const lines = htmlToText(body)?.split('\n') ?? [];
  const text = lines.join('\n');
  const project = /\bCity project number\s+(\d+)/i.exec(text)?.[1] ?? null;
  const deadline = after(lines, 'bid deadline');
  // The "Active Bids" item that says "None at this time." has neither.
  if (title === null || (project === null && deadline === null)) return null;
  return {
    accordionId,
    title,
    project,
    bidNumber: /\bBid number\s+(\d{4}-\d{3}-[A-Z]+)/i.exec(text)?.[1] ?? null,
    deadline,
    location: after(lines, 'location'),
    overview: after(lines, 'overview'),
    quantities: quantities(body),
    questcdnId: /\bbid document No\.?\s*(\d{6,})/i.exec(text)?.[1] ?? null,
    contact: contactOf(lines),
  };
}

export function parseBids(html: string): BidItem[] | null {
  const start = html.search(WIDGET);
  if (start === -1) return null;
  // The widget's own script follows its items, so the last item ends there and not at the page footer.
  const end = html.indexOf('<script', start);
  return html
    .slice(start, end === -1 ? undefined : end)
    .split(/<div class=["']accordion-item["']/)
    .slice(1)
    .flatMap((item) => parseItem(item) ?? []);
}

export function recordId(bid: BidItem): string {
  return bid.project ?? `item:${bid.accordionId}`;
}

function describe(bid: BidItem): string | null {
  const lines = [
    bid.overview,
    bid.bidNumber === null ? null : `Bid number: ${bid.bidNumber}`,
    bid.deadline === null ? null : `Bid deadline: ${bid.deadline}`,
    bid.location === null ? null : `Location: ${bid.location}`,
    bid.quantities.length === 0
      ? null
      : `Quantities: ${bid.quantities.map((row) => `${row.item}, ${row.quantity} ${row.unit}`).join('; ')}`,
  ].filter((line) => line !== null);
  return lines.length === 0 ? null : lines.join('\n');
}

function isPastDue(due: { due_at: string | null; due_text: string | null }, now: string): boolean {
  if (due.due_at !== null) return due.due_at < now;
  return due.due_text !== null && due.due_text < centralDate(new Date(now));
}

// A deadline with no year ("Tuesday, March 12") is kept in the description only, so it never closes a bid.
export function toOpportunity(bid: BidItem, now: string): Opportunity {
  const due = dueDate(bid.deadline);
  return {
    agency_id: AGENCY_ID,
    title: bid.title,
    description: describe(bid),
    solicitation_type: 'bid',
    agency_number: bid.project,
    questcdn_id: bid.questcdnId,
    status: isPastDue(due, now) ? 'closed' : 'open',
    due_at: due.due_at,
    due_text: due.due_text,
    city_name: 'Minnetonka',
    county_fips: COUNTY_FIPS,
    contact: bid.contact,
    detail_url: PAGE_URL,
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

// The page lists a few open bids at most, so each run upserts them all and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const bids = parseBids(await response.text());
  if (bids === null) throw new Error(`${SOURCE_ID}: the page has no accordion widget; refusing to mark every row removed`);
  let rowsChanged = await markRemoved(context, bids.map(recordId));
  if (bids.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const bid of bids) {
    const opportunity = toOpportunity(bid, context.now);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, recordId(bid), now, null, await contentHash(values), now, now, ...values),
    );
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const minnetonkaBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
