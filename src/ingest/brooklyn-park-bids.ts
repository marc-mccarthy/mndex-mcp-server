import { htmlToText } from './civicplus-bids.js';
import { agencyId, centralDate, contentHash, usDateTimeToIso, usDateToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { solicitationType } from './state-register.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'brooklyn-park-bids';
export const PAGE_JSON_URL = 'https://www.brooklynpark.org/wp-json/wp/v2/pages?slug=bids-rfps&_fields=id,modified,link,content';
export const PAGE_URL = 'https://www.brooklynpark.org/city-information/bids-rfps/';

const AGENCY_ID = agencyId('City of Brooklyn Park');
const COUNTY_FIPS = '27053';

const COLUMNS = [
  'agency_id',
  'title',
  'solicitation_type',
  'status',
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

interface WordPressPage {
  modified?: string;
  link?: string;
  content?: { rendered?: string };
}

export interface TableRow {
  name: string;
  closing: string | null;
  documents: { title: string; url: string }[];
}

// The table's rows after its header row: name, closing date (M/D/YYYY) and PDF links.
export function parseTable(html: string): TableRow[] {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) =>
    [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => cell[1]),
  );
  return rows.flatMap((cells) => {
    const name = htmlToText(cells[0] ?? '');
    if (name === null || name === 'Name') return [];
    const links = [...(cells[2] ?? '').matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
    return [
      {
        name,
        closing: usDateToIso(htmlToText(cells[1] ?? '') ?? ''),
        documents: links.map((link) => ({ title: (htmlToText(link[2]) ?? '').replace(/\s*>$/, '') || link[1], url: link[1] })),
      },
    ];
  });
}

// WordPress `modified` is Minnesota wall-clock time with no zone, e.g. `2026-11-10T14:56:47`.
export function modifiedToIso(value: string | undefined): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value ?? '');
  if (match === null) return null;
  const hour = Number(match[4]);
  const clock = `${hour % 12 === 0 ? 12 : hour % 12}:${match[5]} ${hour < 12 ? 'AM' : 'PM'}`;
  return usDateTimeToIso(`${Number(match[2])}/${Number(match[3])}/${match[1]} ${clock}`);
}

export const recordId = (row: TableRow): string => `${row.name}|${row.documents[0]?.url ?? ''}`;

export function toOpportunity(row: TableRow, pageUrl: string, now: string): Opportunity {
  return {
    agency_id: AGENCY_ID,
    title: row.name,
    solicitation_type: solicitationType(row.name),
    status: row.closing !== null && row.closing < centralDate(new Date(now)) ? 'closed' : 'open',
    due_text: row.closing,
    city_name: 'Brooklyn Park',
    county_fips: COUNTY_FIPS,
    detail_url: pageUrl,
    documents: row.documents.length === 0 ? null : JSON.stringify(row.documents),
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

// The table holds a handful of rows, so each run upserts them all (closing rows once their day has passed) and
// marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_JSON_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_JSON_URL} answered HTTP ${response.status}`);
  const page = ((await response.json()) as WordPressPage[])[0];
  const html = page?.content?.rendered;
  if (html === undefined) throw new Error(`${SOURCE_ID}: ${PAGE_JSON_URL} returned no page content`);
  // An emptied table still keeps its header row, so a page with no table at all means the layout changed.
  if (!/<table\b/i.test(html)) throw new Error(`${SOURCE_ID}: the page has no table; refusing to mark every row removed`);
  const rows = parseTable(html);
  const asOf = modifiedToIso(page.modified);
  let rowsChanged = await markRemoved(context, rows.map(recordId));
  if (rows.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const row of rows) {
    const opportunity = toOpportunity(row, page.link ?? PAGE_URL, context.now);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, recordId(row), now, asOf, await contentHash(values), now, now, ...values),
    );
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const brooklynParkBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
