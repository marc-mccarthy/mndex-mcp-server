import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'burnsville-bids';
export const PAGE_URL = 'https://www.burnsvillemn.gov/501/Bids-and-RFPs';

const AGENCY_ID = agencyId('City of Burnsville');
const COUNTY_FIPS = '27037';
const HEADING = /<h2\b[^>]*>\s*Requests for Proposals?\s*<\/h2>/i;

const COLUMNS = [
  'agency_id',
  'title',
  'solicitation_type',
  'agency_number',
  'status',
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

export interface Rfp {
  project: string | null;
  title: string;
  url: string;
}

// The links under the "Requests for Proposal" heading, up to the next heading or the end of the editor block.
export function parseRfps(html: string): Rfp[] | null {
  const heading = HEADING.exec(html);
  if (heading === null) return null;
  const rest = html.slice(heading.index + heading[0].length);
  const end = rest.search(/<h2\b|<\/div>/i);
  const section = end === -1 ? rest : rest.slice(0, end);
  return [...section.matchAll(/<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)].flatMap((link) => {
    const text = htmlToText(link[2])?.replace(/\n/g, ' ');
    if (text === undefined) return [];
    const numbered = /^\((\d{2}-\d{3})\)\s*(.+)$/.exec(text);
    return [{ project: numbered?.[1] ?? null, title: numbered?.[2] ?? text, url: new URL(link[1], PAGE_URL).href }];
  });
}

// The city project number, else the Document Center id, else the link itself.
export function recordId(rfp: Rfp): string {
  if (rfp.project !== null) return rfp.project;
  const document = /\/DocumentCenter\/View\/(\d+)/i.exec(new URL(rfp.url).pathname)?.[1];
  return document === undefined ? rfp.url : `document:${document}`;
}

// Listed means open: the due date is only inside the PDF, and the city takes an RFP down when it closes.
export function toOpportunity(rfp: Rfp): Opportunity {
  return {
    agency_id: AGENCY_ID,
    title: rfp.title,
    solicitation_type: 'rfp',
    agency_number: rfp.project,
    status: 'open',
    city_name: 'Burnsville',
    county_fips: COUNTY_FIPS,
    detail_url: PAGE_URL,
    documents: JSON.stringify([{ title: rfp.title, url: rfp.url }]),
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

// The page lists a few RFPs at most, so each run upserts them all and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const rfps = parseRfps(await response.text());
  if (rfps === null) throw new Error(`${SOURCE_ID}: the page has no Requests for Proposal heading; refusing to mark every row removed`);
  let rowsChanged = await markRemoved(context, rfps.map(recordId));
  if (rfps.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const rfp of rfps) {
    const opportunity = toOpportunity(rfp);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, recordId(rfp), now, null, await contentHash(values), now, now, ...values),
    );
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const burnsvilleBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
