import { htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash, monthDateToIso, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { solicitationType } from './state-register.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'rochester-bids';
export const PAGE_URL = 'https://www.rochestermn.gov/business-development/bid-proposal-requests/';

const AGENCY_ID = agencyId('City of Rochester');
const COUNTY_FIPS = '27109';
const POINTER_TITLE = 'Electronic Bid Requests';

const COLUMNS = [
  'agency_id',
  'title',
  'solicitation_type',
  'status',
  'status_raw',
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
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);

export interface AccordionItem {
  title: string;
  body: string;
}

// Each GovStack accordion item is a `p.tab` link holding the title, then a `.repeatable-content` div holding the body.
export function parseAccordion(html: string): AccordionItem[] {
  const items = html.matchAll(
    /<p class="tab[^"]*"\s*>\s*<a\b[^>]*>([\s\S]*?)<\/a>\s*<\/p>\s*<div\b[^>]*\brepeatable-content\b[^>]*>\s*<div class="text">([\s\S]*?)<\/div>\s*<\/div>/g,
  );
  return [...items].flatMap((item) => {
    const title = htmlToText(item[1]);
    return title === null ? [] : [{ title, body: item[2] }];
  });
}

const DATE = /\b[A-Z][a-z]{2,8}\.? \d{1,2}, \d{4}\b/;
const TIME = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b/i;

// The text after a bold label such as `<strong>Opened: </strong>`, up to the end of its paragraph.
function labelled(body: string, label: RegExp): string | null {
  const texts = [...body.matchAll(/<p>([\s\S]*?)<\/p>/gi)].map((match) => htmlToText(match[1]));
  const text = texts.find((line): line is string => line !== null && label.test(line));
  return text === undefined ? null : text.replace(label, '').trim();
}

// The due line reads like "11:59 p.m. Central Standard Time, October 21, 2026", read as Minnesota wall-clock time.
export function dueDate(text: string | null): { due_at: string | null; due_text: string | null } {
  const date = text === null ? null : DATE.exec(text);
  const day = date === null ? null : monthDateToIso(date[0]);
  if (text === null || day === null) return { due_at: null, due_text: null };
  const time = TIME.exec(text);
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const clock = time === null ? null : `${time[1]}:${time[2] ?? '00'} ${time[3].toUpperCase()}M`;
  const at = clock === null ? null : usDateTimeToIso(`${month}/${dayOfMonth}/${year} ${clock}`);
  return at === null ? { due_at: null, due_text: day } : { due_at: at, due_text: null };
}

function documents(body: string): string | null {
  const links = [...body.matchAll(/<a\b[^>]*\bhref="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((link) => ({
    title: htmlToText(link[2]) ?? link[1],
    url: link[1],
  }));
  return links.length === 0 ? null : JSON.stringify(links);
}

function isPastDue(due: { due_at: string | null; due_text: string | null }, now: string): boolean {
  if (due.due_at !== null) return due.due_at < now;
  return due.due_text !== null && due.due_text < centralDate(new Date(now));
}

export function toOpportunity(item: AccordionItem, now: string): Opportunity {
  const opened = labelled(item.body, /^Opened:/i);
  const due = dueDate(labelled(item.body, /^[A-Za-z ]*Due:/i));
  return {
    agency_id: AGENCY_ID,
    title: item.title.replace(/^Request for [A-Za-z]+\s*:\s*/i, ''),
    solicitation_type: solicitationType(item.title),
    status: isPastDue(due, now) ? 'closed' : 'open',
    status_raw: 'Active Requests',
    posted_at: opened === null ? null : monthDateToIso(DATE.exec(opened)?.[0] ?? ''),
    due_at: due.due_at,
    due_text: due.due_text,
    city_name: 'Rochester',
    county_fips: COUNTY_FIPS,
    detail_url: PAGE_URL,
    documents: documents(item.body),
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

// The page lists every active request, so each run upserts them all and marks the rest removed. The title is the
// only key the page gives.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const items = parseAccordion(await response.text());
  // The bidVAULT pointer is always listed, so an empty accordion means the page layout changed.
  if (items.length === 0) throw new Error(`${SOURCE_ID}: the page has no accordion items; refusing to mark every one removed`);
  const requests = items.filter((item) => item.title !== POINTER_TITLE);
  const keys = requests.map((item) => item.title);
  let rowsChanged = await markRemoved(context, keys);
  if (requests.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const item of requests) {
    const row = toOpportunity(item, context.now);
    const values = COLUMNS.map((column) => row[column]);
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, item.title, now, null, await contentHash(values), now, now, ...values),
    );
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const rochesterBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
