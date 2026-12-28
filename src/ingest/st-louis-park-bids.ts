import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash, monthDateToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'st-louis-park-bids';
export const PAGE_URL = 'https://www.stlouisparkmn.gov/Government/Legal-Notices';

const AGENCY_ID = agencyId('City of St. Louis Park');
const COUNTY_FIPS = '27053';

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'status',
  'status_raw',
  'posted_at',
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

export interface Notice {
  published: string;
  noticeType: string;
  pdfUrl: string;
  pdfTitle: string | null;
  information: string | null;
}

const text = (html: string | undefined): string | null => (html === undefined ? null : (htmlToText(html)?.replace(/\n/g, ' ') ?? null));

function parseRow(row: string): Notice | null {
  const [published, notice, information] = row.split(/<td\b[^>]*>/i).slice(1);
  const link = notice === undefined ? null : /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(notice);
  if (link === null) return null;
  const href = /\bhref="([^"]+)"/i.exec(link[1])?.[1];
  const noticeType = text(link[2].replace(/<span\b[^>]*class="file-info"[^>]*>[\s\S]*?<\/span>/i, ''));
  if (href === undefined || noticeType === null) return null;
  return {
    published: text(published) ?? '',
    noticeType,
    pdfUrl: new URL(href, PAGE_URL).href,
    pdfTitle: text(/\btitle="([^"]*)"/i.exec(link[1])?.[1]),
    information: text(information),
  };
}

// Every row of the page's one legal notices table; null when the page has no such table.
export function parseNotices(html: string): Notice[] | null {
  const body = /<tbody\b[^>]*>([\s\S]*?)<\/tbody>/i.exec(html);
  if (body === null) return null;
  return body[1]
    .split(/<tr\b[^>]*>/i)
    .slice(1)
    .flatMap((row) => parseRow(row) ?? []);
}

export function solicitationType(noticeType: string): 'bid' | 'rfp' | 'rfq' | null {
  if (/^advertisements? for bids?$/i.test(noticeType)) return 'bid';
  if (/^requests? for proposals?$/i.test(noticeType)) return 'rfp';
  if (/^requests? for (qualifications?|quotes?|quotations?)$/i.test(noticeType)) return 'rfq';
  return null;
}

// The PDF path without its `/v/<n>/` upload version, so a replaced file keeps its row.
export function recordId(notice: Notice): string {
  return new URL(notice.pdfUrl).pathname.replace(/^\/files\/assets\/main\/v\/\d+\//, '/files/assets/main/');
}

// The first date in `Nov. 26, 2026`, `Oct. 22 and 29, 2026` or `July 30 and Aug. 13, 2026`.
export function postedOn(published: string): string | null {
  const match = /^([a-z]{3,9})\.? (\d{1,2})\b.*?\b(\d{4})\b/i.exec(published);
  return match === null ? null : monthDateToIso(`${match[1]} ${match[2]}, ${match[3]}`);
}

// Rows stay listed for about six months, long past the deadline that only the PDF holds, so the status is unknown.
export function toOpportunity(notice: Notice, type: 'bid' | 'rfp' | 'rfq'): Opportunity {
  const title = notice.information ?? notice.pdfTitle ?? notice.noticeType;
  return {
    agency_id: AGENCY_ID,
    title,
    description: notice.pdfTitle,
    solicitation_type: type,
    status: 'unknown',
    status_raw: notice.noticeType,
    posted_at: postedOn(notice.published),
    city_name: 'St. Louis Park',
    county_fips: COUNTY_FIPS,
    detail_url: PAGE_URL,
    documents: JSON.stringify([{ title: notice.pdfTitle ?? title, url: notice.pdfUrl }]),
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

// The one page lists about 40 notices, a few of them bids, so each run upserts the bids and marks the rest removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const notices = parseNotices(await response.text());
  if (notices === null || notices.length === 0)
    throw new Error(`${SOURCE_ID}: the page has no legal notices table rows; refusing to mark every row removed`);
  const bids = notices.flatMap((notice) => {
    const type = solicitationType(notice.noticeType);
    return type === null ? [] : [{ id: recordId(notice), opportunity: toOpportunity(notice, type) }];
  });
  let rowsChanged = await markRemoved(
    context,
    bids.map((bid) => bid.id),
  );
  if (bids.length === 0) return { done: true, cursor: null, rowsChanged };
  const statements: D1PreparedStatement[] = [];
  for (const { id, opportunity } of bids) {
    const values = COLUMNS.map((column) => opportunity[column]);
    const now = context.now;
    statements.push(...upsertStatements(context.db, UPSERT, SOURCE_ID, id, now, null, await contentHash(values), now, now, ...values));
  }
  const results = await context.db.batch<{ changed_at: string }>(statements);
  context.budget.queriesLeft -= 1;
  rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const stLouisParkBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
