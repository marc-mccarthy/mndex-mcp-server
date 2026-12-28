import { htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash, isoSeconds, monthDateToIso, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { solicitationType } from './state-register.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'dakota-county-bids';
export const SITE_URL = 'https://dakotacountymn.gov';
export const LIST_PATH = '/content/mndakotacountywebsite/us/en/main/businesses/bid-proposals-information';

const AGENCY_ID = agencyId('Dakota County');
const COUNTY_FIPS = '27037';

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'status',
  'due_at',
  'due_text',
  'county_fips',
  'contact',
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

interface Component {
  ':type'?: string;
  [key: string]: unknown;
}

interface ListItem {
  path: string;
  title: string;
  link: { url: string };
}

export interface DetailPage {
  title: string;
  description?: string | null;
  lastModifiedDate: number;
  [key: string]: unknown;
}

// The pages are Adobe Experience Manager model exports: components nest under `:items`, each tagged by `:type`.
function components(value: unknown, type: string): Component[] {
  if (value === null || typeof value !== 'object') return [];
  const found = Object.values(value).flatMap((child) => components(child, type));
  const own = (value as Component)[':type'];
  return own?.endsWith(`/components/${type}`) ? [value as Component, ...found] : found;
}

const stripZeroWidth = (text: string): string => text.replace(/[​-‍﻿]/g, '');

// The requests in the listing's link list; the "Newspaper legal notices" page there is not a request.
export function listItems(listing: unknown): ListItem[] {
  return components(listing, 'linklist')
    .flatMap((list) => (list.items ?? []) as ListItem[])
    .filter((item) => !/legal notices/i.test(item.title));
}

const DUE = /\b(?:proposals?|quotes?|bids?|responses?|applications?|submittals?)\s+due:\s*([^\n]+)/i;
const DATE = /\b([A-Z][a-z]{2,8})\.? (\d{1,2})(?:, (\d{4}))?\b/;
const TIME = /\b(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b/i;

// "Proposals due: Dec. 15" has no year: it is the next such date on or after the page's last edit.
export function dueDate(text: string, modifiedDay: string): { day: string | null; due_at: string | null; due_text: string | null } {
  const value = DUE.exec(text)?.[1] ?? '';
  const date = DATE.exec(value);
  const sameYear = date === null ? null : monthDateToIso(`${date[1]} ${date[2]}, ${date[3] ?? modifiedDay.slice(0, 4)}`);
  if (date === null || sameYear === null) return { day: null, due_at: null, due_text: null };
  const day = date[3] !== undefined || sameYear >= modifiedDay ? sameYear : `${Number(sameYear.slice(0, 4)) + 1}${sameYear.slice(4)}`;
  const time = TIME.exec(value);
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const at =
    time === null ? null : usDateTimeToIso(`${month}/${dayOfMonth}/${year} ${time[1]}:${time[2] ?? '00'} ${time[3].toUpperCase()}M`);
  return { day, due_at: at, due_text: at === null ? day : null };
}

function documents(html: string): string | null {
  const links = [...html.matchAll(/<a\b[^>]*\bhref="([^"]*\/content\/dam\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].map((link) => ({
    title: htmlToText(link[2]) ?? link[1],
    url: new URL(link[1], SITE_URL).href,
  }));
  return links.length === 0 ? null : JSON.stringify(links);
}

// The paragraph with the email: the "Send proposals to:" label, the person, the department and the address.
function contact(html: string): string | null {
  const paragraph = html.split(/<\/p>/i).find((part) => /mailto:/i.test(part));
  if (paragraph === undefined) return null;
  const lines = (htmlToText(paragraph) ?? '').split('\n').filter((line) => line !== '' && !/^send .* to:$/i.test(line));
  return lines.length === 0 ? null : lines.join('; ');
}

export function toOpportunity(item: ListItem, detail: DetailPage, now: string): Opportunity {
  const html = stripZeroWidth(
    components(detail, 'richtext')
      .map((part) => String(part.text ?? ''))
      .join('\n'),
  );
  const fullTitle = stripZeroWidth(detail.title).trim();
  const due = dueDate(htmlToText(html) ?? '', centralDate(new Date(detail.lastModifiedDate)));
  const past = due.due_at === null ? due.day !== null && due.day < centralDate(new Date(now)) : due.due_at < now;
  return {
    agency_id: AGENCY_ID,
    title: fullTitle.replace(/^(?:RFP|RFQ|RFI)\s*[-–]\s*/i, ''),
    description: htmlToText(stripZeroWidth(detail.description ?? '')),
    solicitation_type: solicitationType(fullTitle),
    status: past ? 'closed' : 'open',
    due_at: due.due_at,
    due_text: due.due_text,
    county_fips: COUNTY_FIPS,
    contact: contact(html),
    detail_url: new URL(item.link.url, SITE_URL).href,
    documents: documents(html),
  };
}

async function fetchModel(context: IngestContext, path: string): Promise<unknown> {
  const url = `${SITE_URL}${path}.model.json`;
  const response = await context.fetch(url);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
  return response.json();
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

// The listing holds every open request (about a dozen) and drops closed ones, so each run reads them all and
// marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const items = listItems(await fetchModel(context, LIST_PATH));
  if (items.length === 0) throw new Error(`${SOURCE_ID}: the listing has no requests; refusing to mark every one removed`);
  const statements: D1PreparedStatement[] = [];
  for (const item of items) {
    const detail = (await fetchModel(context, item.path)) as DetailPage;
    const row = toOpportunity(item, detail, context.now);
    const values = COLUMNS.map((column) => row[column]);
    const asOf = isoSeconds(new Date(detail.lastModifiedDate));
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, item.path, now, asOf, await contentHash(values), now, now, ...values),
    );
  }
  let rowsChanged = await markRemoved(
    context,
    items.map((item) => item.path),
  );
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const dakotaCountyBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
