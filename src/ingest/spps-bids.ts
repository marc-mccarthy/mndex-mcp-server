import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'spps-bids';
export const PAGE_URL = 'https://erfp.integratise.com/getall/agency_specific_open.asp?c=Saint%20Paul%20Public%20Schools%20ISD%20625';

const AGENCY_ID = agencyId('Saint Paul Public Schools');
const COUNTY_FIPS = '27123';
// The live page never closes its table, so the rows run to the end of the page.
const TABLE = /<table\b[^>]*\bid=["']myTable1["'][^>]*>([\s\S]*?)(?:<\/table>|$)/i;

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'agency_number',
  'status',
  'status_raw',
  'due_at',
  'prebid_at',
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

export interface Solicitation {
  number: string;
  title: string;
  type: string;
  buyer: string | null;
  synopsis: string | null;
  closing: string;
  preConference: string;
  link: string | null;
}

// The name cell's link wraps a commented-out `<a ...>`, which a plain tag strip would leave as `-->`.
const text = (html: string): string | null => htmlToText(html.replace(/<!--[\s\S]*?-->/g, ''))?.replace(/\n/g, ' ') ?? null;

function parseRow(row: string): Solicitation | null {
  const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => cell[1]);
  if (cells.length < 7) return null;
  const solName = text(cells[0]);
  const split = solName === null ? null : /^(\S+)\s+-\s+(.+)$/.exec(solName);
  if (split === null) return null;
  const href = /<a\b[^>]*\bhref="([^"]+)"/i.exec(cells[0])?.[1];
  return {
    number: split[1],
    title: split[2],
    type: text(cells[1]) ?? '',
    buyer: text(cells[2]),
    synopsis: text(cells[3]),
    closing: text(cells[4]) ?? '',
    preConference: text(cells[5]) ?? '',
    link: href === undefined ? null : new URL(href.replace(/&amp;/g, '&'), PAGE_URL).href,
  };
}

// Every row of the open solicitations table; null when the page has no such table.
export function parseSolicitations(html: string): Solicitation[] | null {
  const table = TABLE.exec(html);
  if (table === null) return null;
  return table[1]
    .split(/<tr\b[^>]*>/i)
    .slice(1)
    .flatMap((row) => parseRow(row) ?? []);
}

export function solicitationType(type: string): 'bid' | 'rfp' | 'rfq' | 'rfi' | 'other' {
  const known = { ITB: 'bid', IFB: 'bid', RFP: 'rfp', RFQ: 'rfq', RFI: 'rfi' } as const;
  return known[type.toUpperCase() as keyof typeof known] ?? 'other';
}

// `12/22/2026 at 14:00 Hours CST`; GetAll writes CST all year, so this reads it as Central wall-clock time.
export function getallDateTime(value: string): string | null {
  const match = /^(\d{1,2}\/\d{1,2}\/\d{4}) at (\d{1,2}):(\d{2}) Hours\b/i.exec(value);
  if (match === null) return null;
  const hour = Number(match[2]);
  if (hour > 23) return null;
  return usDateTimeToIso(`${match[1]} ${hour % 12 || 12}:${match[3]} ${hour < 12 ? 'AM' : 'PM'}`);
}

// Expired rows can stay listed, so a past closing time closes the bid.
export function toOpportunity(solicitation: Solicitation, now: string): Opportunity {
  const dueAt = getallDateTime(solicitation.closing);
  return {
    agency_id: AGENCY_ID,
    title: solicitation.title,
    description: solicitation.synopsis,
    solicitation_type: solicitationType(solicitation.type),
    agency_number: solicitation.number,
    status: dueAt !== null && dueAt < now ? 'closed' : 'open',
    status_raw: solicitation.type === '' ? null : solicitation.type,
    due_at: dueAt,
    prebid_at: getallDateTime(solicitation.preConference),
    city_name: 'Saint Paul',
    county_fips: COUNTY_FIPS,
    contact: solicitation.buyer,
    detail_url: solicitation.link ?? PAGE_URL,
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

// The one page lists every open solicitation, a few at a time, so each run upserts them all and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const solicitations = parseSolicitations(await response.text());
  if (solicitations === null) throw new Error(`${SOURCE_ID}: the page has no solicitations table; refusing to mark every row removed`);
  let rowsChanged = await markRemoved(
    context,
    solicitations.map((solicitation) => solicitation.number),
  );
  if (solicitations.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const solicitation of solicitations) {
    const opportunity = toOpportunity(solicitation, context.now);
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(
      ...upsertStatements(context.db, UPSERT, SOURCE_ID, solicitation.number, now, null, await contentHash(values), now, now, ...values),
    );
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const sppsBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
