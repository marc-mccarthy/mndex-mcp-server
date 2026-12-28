import { agencyId, contentHash, isBusinessName, normalizeName, usDateTimeToIso } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

// A site's CivicPlus Bids module: the all-bids list page and one detail page per bid.
export interface CivicPlusSite {
  id: string;
  baseUrl: string;
  agencyName: string;
  // Where the work is: the city (null for a county) and the county it lies in, or mostly lies in.
  cityName: string | null;
  countyFips: string;
  crawlDelayMs: number;
  skip: (bid: ListedBid) => boolean;
  // Small sites reread every bid each pass, since an award can edit the description and leave the list row alone.
  readEveryBid?: boolean;
  // For sites with no `Bid Number` detail row.
  bidNumber?: (title: string) => string | null;
  // Reads the award from the detail description, as text.
  award?: (description: string) => ParsedAward | null;
}

export interface Bidder {
  rank: number | null;
  name: string;
  cents: number;
}

export interface ParsedAward {
  awardee: string;
  awardCents: number | null;
  awardedOn: string | null;
  bidOpenedOn: string | null;
  text: string;
  bidders: Bidder[];
}

export interface ListedBid {
  bidId: string;
  category: string;
  title: string;
  summary: string | null;
  status: string;
  closes: string;
}

export const BIDS_PER_RUN = 40;
const BIDS_PER_BATCH = 10;
const LIST_PATH = 'bids.aspx?CatID=showStatus&txtSort=Category&showAllBids=on';
const STATUS: Record<string, 'open' | 'closed' | 'awarded' | 'cancelled'> = {
  open: 'open',
  closed: 'closed',
  awarded: 'awarded',
  cancelled: 'cancelled',
  canceled: 'cancelled',
};
const ENTITIES: Record<string, string> = {
  amp: '&',
  nbsp: ' ',
  quot: '"',
  apos: "'",
  lt: '<',
  gt: '>',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  ndash: '–',
  mdash: '—',
  hellip: '…',
};
// `eBidDoc #10145762` (Blaine writes `eBiDoc`), `Bid ID Number 10145762`, `QuestCDN project number 10263699` (St. Cloud)
// or `Quest CDN project number is 10152832` (Apple Valley).
const QUESTCDN_ID = /\b(?:eBid?Doc\s*#|Bid ID(?: Number)?:?|Quest ?CDN project (?:number|no\.|#)(?: is)?:?)\s*(\d{6,})\b/i;

const COLUMNS = [
  'agency_id',
  'title',
  'description',
  'solicitation_type',
  'category',
  'agency_number',
  'questcdn_id',
  'status',
  'status_raw',
  'posted_at',
  'due_at',
  'due_text',
  'city_name',
  'county_fips',
  'contact',
  'detail_url',
  'documents',
] as const;
export type OpportunityRow = Record<(typeof COLUMNS)[number], string | null>;

const AWARD_COLUMNS = [
  'agency_id',
  'title',
  'contract_number',
  'opportunity_source_record_id',
  'awardee_name',
  'awardee_name_norm',
  'award_cents',
  'awarded_on',
  'bid_opened_on',
  'award_text',
] as const;
type AwardRow = Record<(typeof AWARD_COLUMNS)[number], string | number | null>;

interface StoredRow {
  id: string;
  fetched_at: string;
  title: string;
  status_raw: string | null;
  due_at: string | null;
  due_text: string | null;
  removed_at: string | null;
}

const upsertSql = (table: string, columns: readonly string[]) =>
  recordUpsert(`INSERT INTO ${table} (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at, ${columns.join(', ')})
  VALUES (${Array(7 + columns.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN ${table}.content_hash = excluded.content_hash THEN ${table}.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`);
const UPSERT = upsertSql('opportunities', COLUMNS);
const AWARD_UPSERT = upsertSql('contract_awards', AWARD_COLUMNS);

// ?1 is the source id and ?2 the bidID throughout; ?3 is the new award hash in the stale-award statements.
const AWARD_ID = 'SELECT id FROM contract_awards WHERE source_id = ?1 AND source_record_id = ?2';
const STALE_AWARD_ID = `${AWARD_ID} AND (content_hash <> ?3 OR removed_at IS NOT NULL)`;
const awardPeople = (awardIds: string) => `(record_table = 'contract_awards' AND record_id IN (${awardIds}))
  OR (record_table = 'award_bidders' AND record_id IN (SELECT id FROM award_bidders WHERE award_id IN (${awardIds})))`;
const STALE_PEOPLE_DELETE = `DELETE FROM people_index WHERE ${awardPeople(STALE_AWARD_ID)}`;
const STALE_BIDDERS_DELETE = `DELETE FROM award_bidders WHERE award_id IN (${STALE_AWARD_ID})`;
const BIDDER_INSERT = `INSERT INTO award_bidders (source_id, award_id, rank, bidder_name, bidder_name_norm, bid_cents)
  SELECT ?1, id, ?3, ?4, ?5, ?6 FROM contract_awards WHERE source_id = ?1 AND source_record_id = ?2 AND NOT EXISTS
    (SELECT 1 FROM award_bidders b WHERE b.award_id = contract_awards.id AND b.bidder_name = ?4 AND b.bid_cents = ?6)`;
const AWARDEE_PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, source_id, source_as_of, first_seen_at)
  SELECT ?3, ?4, ?5, 'awardee', 'contract_awards', id, source_id, source_as_of, ?6 FROM contract_awards
  WHERE source_id = ?1 AND source_record_id = ?2 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'contract_awards' AND p.record_id = contract_awards.id AND p.role = 'awardee')`;
const BIDDER_PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, source_id, source_as_of, first_seen_at)
  SELECT b.bidder_name, b.bidder_name_norm, ?3, 'bidder', 'award_bidders', b.id, a.source_id, a.source_as_of, ?4
  FROM award_bidders b JOIN contract_awards a ON a.id = b.award_id
  WHERE a.source_id = ?1 AND a.source_record_id = ?2 AND b.bidder_name = ?5 AND b.bid_cents = ?6 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'award_bidders' AND p.record_id = b.id)`;
const AWARD_PEOPLE_REMOVE = `UPDATE people_index SET removed_at = ?3 WHERE removed_at IS NULL AND (${awardPeople(AWARD_ID)})`;
const AWARD_REMOVE = 'UPDATE contract_awards SET removed_at = ?3 WHERE source_id = ?1 AND source_record_id = ?2 AND removed_at IS NULL';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (entity, name: string) => {
    if (name[0] === '#')
      return String.fromCodePoint(name[1] === 'x' || name[1] === 'X' ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1)));
    return ENTITIES[name.toLowerCase()] ?? entity;
  });
}

// Marks where an e-mail address was dropped, so an "or", "at" or "to" left in front of it goes too ("2426 or ." reads
// "2426.").
export const DROPPED_ADDRESS = '\uE000';

// A run of dropped addresses, joined by spaces, commas, "or" or "and" (", and" too), counts as one.
const DROPPED_RUN = '\uE000(?:[ \\t]*,?[ \\t]*(?:\\bor\\b|\\band\\b)?[ \\t]*\uE000)*';

export function closeDroppedAddresses(text: string): string {
  if (!text.includes(DROPPED_ADDRESS)) return text;
  // A quote closes a run only right after it and not before a word: "<address>" closes, <address> "RFP" opens.
  const closes = `(?:[ \\t]*(?=[.,;)\\]]|$)|(?=["'](?![A-Za-z])))`;
  return text
    .replace(new RegExp(`[ \\t]*,?[ \\t]*(?:\\b(?:or|at|to)[ \\t]+)?${DROPPED_RUN}${closes}`, 'gim'), '')
    .replace(new RegExp(`[ \\t]*${DROPPED_RUN}[ \\t]*`, 'gi'), ' ')
    .replace(/^ | $/gm, '')
    .replace(/\n{2,}/g, '\n')
    .replace(/^\n|\n$/g, '');
}

export function htmlToText(html: string): string | null {
  const text = decodeEntities(
    html
      // CivicPlus hides emails behind a `document.write` script with a `<noscript>` warning.
      .replace(/<script\b[^>]*>\s*document\.write\([^)]*'@'[^)]*\)\s*<\/script>/gi, DROPPED_ADDRESS)
      .replace(/<(script|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<br\s*\/?>|<\/(p|div|li|h\d)>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/ /g, ' '),
  )
    .split('\n')
    .map((line) => closeDroppedAddresses(line.replace(/\s+/g, ' ')).trim())
    .filter((line) => line !== '')
    .join('\n');
  return text === '' ? null : text;
}

const textOf = (html: string): string => htmlToText(html) ?? '';

export function parseBidList(html: string): ListedBid[] {
  const bids: ListedBid[] = [];
  const sections = html.split(/<div class="bidsHeader[^"]*">\s*<span>([\s\S]*?)<\/span>/);
  for (let index = 1; index < sections.length; index += 2) {
    const category = textOf(sections[index]);
    for (const row of sections[index + 1].split(/<div class="listItemsRow bid[^"]*">/).slice(1)) {
      // Some sites print `<strong>Bid No.</strong> <number>` on its own line between the title and the summary.
      const title =
        /<a href="bids\.aspx\?bidID=(\d+)">([\s\S]*?)<\/a><\/span><br>\s*(?:<span[^>]*>\s*<strong>Bid No\.<\/strong>[\s\S]*?<\/span><br>\s*)?<span>([\s\S]*?)<\/span>\s*<\/div>/.exec(
          row,
        );
      const values = /<div class="bidStatus">[\s\S]*?<\/div>\s*<div>\s*<span>([\s\S]*?)<\/span><br>\s*<span>([\s\S]*?)<\/span>/.exec(row);
      if (title === null || values === null) throw new Error(`CivicPlus bid list row has an unknown layout: ${row.slice(0, 200)}`);
      bids.push({
        bidId: title[1],
        category,
        title: textOf(title[2]),
        summary: htmlToText(title[3].replace(/\s*\[<a [\s\S]*$/, '')),
        status: textOf(values[1]),
        closes: textOf(values[2]),
      });
    }
  }
  return bids;
}

// Detail fields by label, each value still HTML: the summary table's `BidDetailSpec` cells and the `BidListHeader` rows.
export function parseBidDetail(html: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const match of html.matchAll(
    /<strong>([^<]+):<\/strong><\/span><\/td>\s*<td[^>]*><span class="BidDetailSpec">([\s\S]*?)<\/span><\/td>/g,
  )) {
    fields.set(match[1].trim(), match[2]);
  }
  for (const match of html.matchAll(/<span class="BidListHeader">([^<]+):<\/span>[\s\S]*?<span class="BidDetail">([\s\S]*?)<\/tr>/g)) {
    fields.set(match[1].trim(), match[2].replace(/(\s*<\/(span|td)>)+\s*$/, ''));
  }
  return fields;
}

function documentsOf(html: string | undefined, baseUrl: string): string | null {
  const links = [...(html ?? '').matchAll(/<a\b[^>]*\bhref=["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a>/gi)].map((match) => ({
    title: htmlToText(match[2]) ?? match[1],
    url: new URL(decodeEntities(match[1]), baseUrl).href,
  }));
  return links.length === 0 ? null : JSON.stringify(links);
}

function solicitationType(text: string): 'rfp' | 'rfq' | 'rfi' | 'bid' {
  if (/\bRFP\b|requests? for proposals?/i.test(text)) return 'rfp';
  if (/\bRFQ\b|requests? for qualifications?/i.test(text)) return 'rfq';
  if (/\bRFI\b|requests? for information/i.test(text)) return 'rfi';
  return 'bid';
}

export function toOpportunity(site: CivicPlusSite, bid: ListedBid, detail: Map<string, string> | null): OpportunityRow {
  const text = (label: string) => htmlToText(detail?.get(label) ?? '');
  const title = text('Bid Title') ?? bid.title;
  const statusRaw = text('Status') ?? bid.status;
  const closes = text('Closing Date/Time') ?? bid.closes;
  const dueAt = usDateTimeToIso(closes);
  const category = text('Category') ?? bid.category;
  const published = text('Publication Date/Time');
  const description = text('Description') ?? bid.summary;
  return {
    agency_id: agencyId(site.agencyName),
    title,
    description,
    solicitation_type: solicitationType(`${title} ${category}`),
    category,
    agency_number: text('Bid Number') ?? site.bidNumber?.(title) ?? null,
    questcdn_id: QUESTCDN_ID.exec(`${text('Plan & Spec Available') ?? ''}\n${description ?? ''}`)?.[1] ?? null,
    status: STATUS[statusRaw.toLowerCase()] ?? 'unknown',
    status_raw: statusRaw,
    posted_at: published === null ? null : usDateTimeToIso(published),
    due_at: dueAt,
    due_text: dueAt === null && closes !== '' ? closes : null,
    city_name: site.cityName,
    county_fips: site.countyFips,
    contact: text('Contact Person')?.replace(/\n/g, ', ') ?? null,
    detail_url: `${site.baseUrl}bids.aspx?bidID=${bid.bidId}`,
    documents: documentsOf(detail?.get('Related Documents'), site.baseUrl),
  };
}

export function toAward(bid: ListedBid, opportunity: OpportunityRow, award: ParsedAward): AwardRow {
  return {
    agency_id: opportunity.agency_id,
    title: opportunity.title,
    contract_number: opportunity.agency_number,
    opportunity_source_record_id: bid.bidId,
    awardee_name: award.awardee,
    awardee_name_norm: normalizeName(award.awardee),
    award_cents: award.awardCents,
    awarded_on: award.awardedOn,
    bid_opened_on: award.bidOpenedOn,
    award_text: award.text,
  };
}

// A bid is read again when it is new, came back, is open, or its list title, status or closing changed.
export function needsDetail(bid: ListedBid, stored: StoredRow | undefined, passStartedAt: string, readEveryBid = false): boolean {
  if (stored === undefined) return true;
  if (stored.fetched_at >= passStartedAt) return false;
  if (readEveryBid || stored.removed_at !== null || bid.status.toLowerCase() === 'open') return true;
  if (stored.title !== bid.title || stored.status_raw !== bid.status) return true;
  const dueAt = usDateTimeToIso(bid.closes);
  return dueAt === null ? stored.due_text !== (bid.closes === '' ? null : bid.closes) : stored.due_at !== dueAt;
}

export function civicPlusBidsSource(site: CivicPlusSite, intervalHours: number) {
  let lastRequestAt = 0;
  async function getHtml(url: string, context: IngestContext): Promise<string | null> {
    const wait = lastRequestAt + site.crawlDelayMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    const response = await context.fetch(url);
    if (response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) throw new Error(`${site.id}: ${url} answered HTTP ${response.status}`);
    return response.text();
  }

  async function readList(context: IngestContext): Promise<ListedBid[]> {
    const html = await getHtml(`${site.baseUrl}${LIST_PATH}`, context);
    const bids = parseBidList(html ?? '');
    if (bids.length === 0) throw new Error(`${site.id}: the all-bids list has no bids; refusing to mark every bid removed`);
    // A bid filed under several categories is listed once per category (St. Cloud); the detail page names them all.
    const seen = new Set<string>();
    return bids.filter((bid) => !site.skip(bid) && !seen.has(bid.bidId) && seen.add(bid.bidId));
  }

  // The award and its bidders replace the stored ones when they change; a bid whose description no longer names one loses it.
  async function awardStatements(
    context: IngestContext,
    bid: ListedBid,
    opportunity: OpportunityRow,
    award: ParsedAward | null,
  ): Promise<D1PreparedStatement[]> {
    const { db, now } = context;
    const statement = (sql: string, ...values: unknown[]) => db.prepare(sql).bind(site.id, bid.bidId, ...values);
    if (award === null) return [statement(AWARD_PEOPLE_REMOVE, now), statement(AWARD_REMOVE, now)];
    const row = toAward(bid, opportunity, award);
    const values = AWARD_COLUMNS.map((column) => row[column]);
    const hash = await contentHash([...values, award.bidders]);
    const statements = [
      statement(STALE_PEOPLE_DELETE, hash),
      statement(STALE_BIDDERS_DELETE, hash),
      ...upsertStatements(db, AWARD_UPSERT, site.id, bid.bidId, now, null, hash, now, now, ...values),
    ];
    if (row.awardee_name_norm !== null) {
      const kind = isBusinessName(award.awardee) ? 'business' : 'unknown';
      statements.push(statement(AWARDEE_PEOPLE_INSERT, award.awardee, row.awardee_name_norm, kind, now));
    }
    for (const bidder of award.bidders) {
      const nameNorm = normalizeName(bidder.name);
      statements.push(statement(BIDDER_INSERT, bidder.rank, bidder.name, nameNorm, bidder.cents));
      if (nameNorm === null) continue;
      const kind = isBusinessName(bidder.name) ? 'business' : 'unknown';
      statements.push(statement(BIDDER_PEOPLE_INSERT, kind, now, bidder.name, bidder.cents));
    }
    return statements;
  }

  async function bidStatements(context: IngestContext, bid: ListedBid): Promise<D1PreparedStatement[]> {
    const html = await getHtml(`${site.baseUrl}bids.aspx?bidID=${bid.bidId}`, context);
    const detail = html === null ? null : parseBidDetail(html);
    if (detail !== null && !detail.has('Bid Title')) throw new Error(`${site.id}: bid ${bid.bidId} has no Bid details table`);
    const row = toOpportunity(site, bid, detail);
    const values = COLUMNS.map((column) => row[column]);
    const { now } = context;
    const statements = [
      ...upsertStatements(context.db, UPSERT, site.id, bid.bidId, now, null, await contentHash(values), now, now, ...values),
    ];
    // Only a detail page has the whole description; a bid read from its list row alone keeps its stored award.
    if (site.award === undefined || detail === null) return statements;
    const description = htmlToText(detail.get('Description') ?? '');
    const award = description === null ? null : site.award(description);
    return [...statements, ...(await awardStatements(context, bid, row, award))];
  }

  async function markRemoved(context: IngestContext, bids: ListedBid[]): Promise<number> {
    const result = await context.db
      .prepare(`UPDATE opportunities SET removed_at = ?3 WHERE source_id = ?1 AND removed_at IS NULL
        AND source_record_id NOT IN (SELECT value FROM json_each(?2))`)
      .bind(site.id, JSON.stringify(bids.map((bid) => bid.bidId)), context.now)
      .run();
    context.budget.queriesLeft -= 1;
    return result.meta.changes;
  }

  async function pendingBids(context: IngestContext, bids: ListedBid[], passStartedAt: string): Promise<ListedBid[]> {
    const { results } = await context.db
      .prepare(
        'SELECT source_record_id AS id, fetched_at, title, status_raw, due_at, due_text, removed_at FROM opportunities WHERE source_id = ?',
      )
      .bind(site.id)
      .all<StoredRow>();
    context.budget.queriesLeft -= 1;
    const stored = new Map(results.map((row) => [row.id, row]));
    const isOpen = (bid: ListedBid) => bid.status.toLowerCase() === 'open';
    // Open bids first, then the newest bids.
    return bids
      .filter((bid) => needsDetail(bid, stored.get(bid.bidId), passStartedAt, site.readEveryBid))
      .sort((a, b) => Number(isOpen(b)) - Number(isOpen(a)) || Number(b.bidId) - Number(a.bidId));
  }

  // Each tick reads the all-bids list, marks bids that left it removed, then reads the bids that need it until the pass is done.
  async function run(context: IngestContext): Promise<IngestResult> {
    const passStartedAt: string = context.cursor === null ? context.now : JSON.parse(context.cursor).passStartedAt;
    const pause = (rowsChanged: number): IngestResult => ({ done: false, cursor: JSON.stringify({ passStartedAt }), rowsChanged });
    if (!hasBudget(context.budget)) return pause(0);
    const bids = await readList(context);
    let rowsChanged = await markRemoved(context, bids);
    const pending = await pendingBids(context, bids, passStartedAt);
    let statements: D1PreparedStatement[] = [];
    let bidsInBatch = 0;
    const flush = async () => {
      if (statements.length === 0) return;
      const results = await context.db.batch<{ changed_at: string }>(statements);
      context.budget.queriesLeft -= 1;
      rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
      statements = [];
      bidsInBatch = 0;
    };
    for (const [index, bid] of pending.entries()) {
      // At the crawl delay a batch takes minutes, so the budget is checked before each bid.
      if (index >= BIDS_PER_RUN || !hasBudget(context.budget)) {
        await flush();
        return pause(rowsChanged);
      }
      statements.push(...(await bidStatements(context, bid)));
      bidsInBatch += 1;
      if (bidsInBatch === BIDS_PER_BATCH) await flush();
    }
    await flush();
    return { done: true, cursor: null, rowsChanged };
  }

  const source: IngestSource = { id: site.id, intervalHours, run };
  return { source, run };
}
