import { htmlToText } from './civicplus-bids.js';
import { stateProjectNumber } from './connex.js';
import {
  agencyId,
  centralDate,
  contentHash,
  isBusinessName,
  monthDateToIso,
  normalizeName,
  usDateTimeToIso,
  usDateToIso,
} from './normalize.js';
import { BadRecord, readEach, type Skips } from './skips.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'anoka-county-bids';
export const PURCHASING_URL = 'https://www.anokacountymn.gov/288/Current-Bids-and-Proposals';
export const HIGHWAY_URL = 'https://www.anokacountymn.gov/338/Advertisements-for-Bid';
// robots.txt sets Crawl-delay: 10.
export const CRAWL_DELAY_MS = 10_000;

const AGENCY_ID = agencyId('Anoka County');
const COUNTY_FIPS = '27003';
const STATEMENTS_PER_BATCH = 200;
const TYPE_PREFIX = /^(RFP|RFB|RFQ|RFI|LOI)\s*[-–—]\s*/i;
const TYPES: Record<string, Opportunity['solicitation_type']> = { rfp: 'rfp', rfb: 'bid', rfq: 'rfq', rfi: 'rfi', loi: 'loi' };
const AMOUNT = /^\$?\s*([\d,]+(?:\.\d{1,2})?)$/;

const COLUMNS = [
  'agency_id',
  'department',
  'title',
  'description',
  'solicitation_type',
  'category',
  'agency_number',
  'state_project_number',
  'status',
  'status_raw',
  'due_at',
  'city_name',
  'county_fips',
  'contact',
  'detail_url',
  'documents',
] as const;
export type Opportunity = Record<(typeof COLUMNS)[number], string | null> & {
  solicitation_type: 'bid' | 'rfp' | 'rfq' | 'rfi' | 'loi';
};
// An awarded row has only a title, so the text it lacks is kept from the stored current row.
const KEPT_COLUMNS = new Set<string>(['description', 'due_at', 'contact']);

const AWARD_COLUMNS = [
  'agency_id',
  'title',
  'contract_number',
  'opportunity_source_record_id',
  'awardee_name',
  'awardee_name_norm',
  'award_cents',
  'award_text',
] as const;
export type Award = Record<(typeof AWARD_COLUMNS)[number], string | number | null>;

export interface ParsedPage {
  opportunities: Map<string, Opportunity>;
  awards: Map<string, Award[]>;
}

const provenance = 'source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at';
const placeholders = (count: number) => Array(count).fill('?').join(', ');
const OPPORTUNITY_UPSERT = recordUpsert(`INSERT INTO opportunities (${provenance}, ${COLUMNS.join(', ')})
  VALUES (${placeholders(7 + COLUMNS.length)})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN opportunities.content_hash = excluded.content_hash THEN opportunities.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${COLUMNS.map((column) =>
      KEPT_COLUMNS.has(column) ? `${column} = COALESCE(excluded.${column}, opportunities.${column})` : `${column} = excluded.${column}`,
    ).join(', ')}`);
const AWARD_UPSERT = recordUpsert(`INSERT INTO contract_awards (${provenance}, ${AWARD_COLUMNS.join(', ')})
  VALUES (${placeholders(7 + AWARD_COLUMNS.length)})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, removed_at = NULL,
    changed_at = CASE WHEN contract_awards.content_hash = excluded.content_hash THEN contract_awards.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${AWARD_COLUMNS.map((column) => `${column} = excluded.${column}`).join(', ')}`);
// ?1 source id, ?2 award id, ?3 the new award hash.
const STALE_PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'contract_awards' AND record_id IN
  (SELECT id FROM contract_awards WHERE source_id = ?1 AND source_record_id = ?2 AND (content_hash <> ?3 OR removed_at IS NOT NULL))`;
// ?1 source id, ?2 award id, ?3 name, ?4 name_norm, ?5 entity kind, ?6 now.
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, source_id, source_as_of, first_seen_at)
  SELECT ?3, ?4, ?5, 'awardee', 'contract_awards', id, source_id, source_as_of, ?6 FROM contract_awards
  WHERE source_id = ?1 AND source_record_id = ?2 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'contract_awards' AND p.record_id = contract_awards.id)`;
// ?1 source id, ?2 bid key, ?3 JSON array of the award ids still listed, ?4 now.
const DROPPED_AWARDS = `SELECT id FROM contract_awards WHERE source_id = ?1 AND opportunity_source_record_id = ?2
  AND removed_at IS NULL AND source_record_id NOT IN (SELECT value FROM json_each(?3))`;
const DROPPED_PEOPLE_REMOVE = `UPDATE people_index SET removed_at = ?4 WHERE removed_at IS NULL
  AND record_table = 'contract_awards' AND record_id IN (${DROPPED_AWARDS})`;
const DROPPED_AWARDS_REMOVE = `UPDATE contract_awards SET removed_at = ?4 WHERE id IN (${DROPPED_AWARDS})`;

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// One row per `<tr>`: each `data-th` cell by its header, lowercased with everything but letters removed (`Bid #` is `bid`).
export function parseTableRows(html: string): Map<string, string>[] {
  const rows: Map<string, string>[] = [];
  for (const row of html.split(/<tr\b/i).slice(1)) {
    const cells = new Map<string, string>();
    for (const match of row.matchAll(/<td\b[^>]*\bdata-th="([^"]*)"[^>]*>([\s\S]*?)<\/td>/gi)) {
      cells.set(match[1].toLowerCase().replace(/[^a-z]/g, ''), match[2]);
    }
    if (cells.size > 0) rows.push(cells);
  }
  return rows;
}

function splitTitle(text: string): { title: string; type: Opportunity['solicitation_type'] } {
  const prefix = TYPE_PREFIX.exec(text);
  const title = text.slice(prefix?.[0].length ?? 0).trim();
  return { title: title === '' ? text : title, type: TYPES[prefix?.[1].toLowerCase() ?? ''] ?? 'bid' };
}

// `N/A` rows (letters of interest) have no number, so their title is the key.
function bidKey(bidNumber: string, title: string): { key: string; number: string | null } {
  return /^N\/?A$/i.test(bidNumber) || bidNumber === '' ? { key: `N/A:${title}`, number: null } : { key: bidNumber, number: bidNumber };
}

function statusByDate(dueOn: string | null, today: string): 'open' | 'closed' | 'unknown' {
  if (dueOn === null) return 'unknown';
  return dueOn.slice(0, 10) >= today ? 'open' : 'closed';
}

// Cells put each further line in an opening `<div>` (`CJC Construction<div>KNB Contracting</div>`), so it breaks there too.
const lines = (html: string | undefined) =>
  (htmlToText((html ?? '').replace(/<(?:div|p)\b/gi, '\n$&')) ?? '').split('\n').filter((line) => line !== '');
const cellText = (cells: Map<string, string>, key: string) => lines(cells.get(key)).join(' ');

function baseOpportunity(): Pick<Opportunity, 'agency_id' | 'county_fips' | 'documents' | 'city_name' | 'state_project_number'> {
  return { agency_id: AGENCY_ID, county_fips: COUNTY_FIPS, documents: null, city_name: null, state_project_number: null };
}

// Opening Date plus the last "no later than 3:00 PM" in the prose, which is the submission deadline.
function currentDueAt(openingDate: string, description: string): string | null {
  const date = usDateToIso(openingDate);
  if (date === null) return null;
  const time = [...description.matchAll(/no later than (\d{1,2}:\d{2}\s*[AP]M)/gi)].at(-1)?.[1];
  return time === undefined ? date : (usDateTimeToIso(`${openingDate} ${time}`) as string);
}

export function toCurrent(cells: Map<string, string>, today: string): [string, Opportunity] {
  const text = lines(cells.get('description'));
  const { title, type } = splitTitle(text[0] ?? '');
  const { key, number } = bidKey(cellText(cells, 'bid'), title);
  const openingDate = cellText(cells, 'openingdate');
  const description = text.join('\n');
  const dueAt = currentDueAt(openingDate, description);
  const contact = text.map((line) => /^Authorized Representative:\s*(.+)$/i.exec(line)?.[1]).find((value) => value !== undefined);
  return [
    key,
    {
      ...baseOpportunity(),
      department: 'Purchasing',
      title,
      description: description === '' ? null : description,
      solicitation_type: type,
      category: null,
      agency_number: number,
      status: statusByDate(dueAt, today),
      status_raw: 'Current Solicitations',
      due_at: dueAt,
      contact: contact ?? null,
      detail_url: PURCHASING_URL,
    },
  ];
}

function cents(amount: string): number | null {
  const match = AMOUNT.exec(amount);
  return match === null ? null : Math.round(Number(match[1].replace(/,/g, '')) * 100);
}

// One award per `Awarded To` line; amounts pair with awardees by line only when the counts match.
export function toAwarded(cells: Map<string, string>): [string, Opportunity, Award[]] {
  const { title, type } = splitTitle(lines(cells.get('description')).join(' '));
  const { key, number } = bidKey(cellText(cells, 'bid'), title);
  const awardees = lines(cells.get('awardedto'));
  const amounts = lines(cells.get('awardamountifavailable'));
  const noAward = awardees.length > 0 && /^no award\b/i.test(awardees[0]);
  const opportunity: Opportunity = {
    ...baseOpportunity(),
    department: 'Purchasing',
    title,
    description: null,
    solicitation_type: type,
    category: null,
    agency_number: number,
    status: noAward ? 'cancelled' : 'awarded',
    status_raw: noAward ? awardees.join(' ') : 'Awarded Solicitations',
    due_at: null,
    contact: null,
    detail_url: PURCHASING_URL,
  };
  if (noAward) return [key, opportunity, []];
  const awardText = `Awarded To: ${awardees.join('; ')}${amounts.length > 0 ? `; Award Amount: ${amounts.join('; ')}` : ''}`;
  const awards = awardees.map((line, index): Award => {
    const name = line.replace(/\s*\([^)]*\)$/, '').trim() || line;
    return {
      agency_id: AGENCY_ID,
      title,
      contract_number: number,
      opportunity_source_record_id: key,
      awardee_name: name,
      awardee_name_norm: normalizeName(name),
      award_cents: amounts.length === awardees.length ? cents(amounts[index]) : null,
      award_text: awardText,
    };
  });
  return [key, opportunity, awards];
}

// `Tuesday, January 12, 2027` and `10:00 AM` as UTC, else the date alone.
function highwayDueAt(date: string, time: string | undefined): string | null {
  const day = monthDateToIso(date.replace(/^[A-Za-z]+,\s*/, ''));
  if (day === null) return null;
  const [year, month, dayOfMonth] = day.split('-');
  return time === undefined ? day : (usDateTimeToIso(`${Number(month)}/${Number(dayOfMonth)}/${year} ${time}`) as string);
}

// The page's other widgets (logo, address, phone) use the same list markup; a bid entry names a project or starts with
// its letting day ("Tuesday, January 12, 2027").
const LETTING_DAY = /^[A-Za-z]+day,\s+[A-Za-z]+\s+\d{1,2},\s+\d{4}$/;

function highwayBid(text: string[], item: string, today: string): Opportunity {
  const link = /<a\b[^>]*\bhref="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(item);
  const project = stateProjectNumber(text.join('\n'));
  if (project === null || link === null) throw new BadRecord(`${SOURCE_ID}: highway bid has an unknown layout: ${text.join(' | ')}`);
  const time = text.find((line) => /^\d{1,2}:\d{2}\s*[AP]M$/i.test(line));
  const dueAt = highwayDueAt(text[0], time);
  const location = text.find((line) => /\bCounty\b/.test(line));
  const title = htmlToText(link[2]) ?? `SP ${project}`;
  return {
    ...baseOpportunity(),
    department: 'Highway Department',
    title,
    description: text.join('\n'),
    solicitation_type: 'bid',
    category: 'Highway construction',
    agency_number: `SP ${project}`,
    state_project_number: project,
    status: statusByDate(dueAt, today),
    status_raw: 'Advertisements for Bid',
    due_at: dueAt,
    city_name: /^City of (.+?),/i.exec(location ?? '')?.[1] ?? null,
    contact: null,
    detail_url: HIGHWAY_URL,
    documents: JSON.stringify([{ title, url: new URL(link[1], HIGHWAY_URL).href }]),
  };
}

function highwayEntries(html: string): { item: string; text: string[] }[] {
  return html
    .split(/<li\b[^>]*\bclass="InfoAdvanced\b/i)
    .slice(1)
    .map((item) => ({ item, text: lines(item.split(/<\/li>/i)[0].replace(/^[^>]*>/, '')) }))
    .filter((entry) => stateProjectNumber(entry.text.join('\n')) !== null || LETTING_DAY.test(entry.text[0] ?? ''));
}

export function parseHighwayBids(html: string, today: string, holder: { skips?: Skips } = {}): Map<string, Opportunity> {
  const bids = readEach(holder, highwayEntries(html), (entry) => highwayBid(entry.text, entry.item, today));
  return new Map(bids.map((bid) => [bid.agency_number as string, bid]));
}

// Every project the highway page lists, read or skipped: a skipped one is still published, so it is never marked removed.
function listedHighwayKeys(html: string): string[] {
  return highwayEntries(html).flatMap((entry) => {
    const project = stateProjectNumber(entry.text.join('\n'));
    return project === null ? [] : [`SP ${project}`];
  });
}

// The purchasing page's current and awarded tables; a bid in both is taken as awarded.
export function parsePurchasingPage(html: string, today: string): ParsedPage {
  const opportunities = new Map<string, Opportunity>();
  const awards = new Map<string, Award[]>();
  const rows = parseTableRows(html);
  for (const cells of rows.filter((row) => row.has('openingdate'))) {
    const [key, opportunity] = toCurrent(cells, today);
    opportunities.set(key, opportunity);
  }
  for (const cells of rows.filter((row) => row.has('awardedto'))) {
    const [key, opportunity, bidAwards] = toAwarded(cells);
    opportunities.set(key, opportunity);
    awards.set(key, bidAwards);
  }
  if (opportunities.size === 0) throw new Error(`${SOURCE_ID}: the purchasing page has no bids; refusing to mark every bid removed`);
  return { opportunities, awards };
}

export function anokaCountyBidsSource(crawlDelayMs: number) {
  async function getHtml(url: string, context: IngestContext): Promise<string> {
    const response = await context.fetch(url);
    if (!response.ok) throw new Error(`${SOURCE_ID}: ${url} answered HTTP ${response.status}`);
    return response.text();
  }

  async function opportunityStatements(context: IngestContext, opportunities: Map<string, Opportunity>) {
    const { db, now } = context;
    const statements: D1PreparedStatement[] = [];
    for (const [key, row] of opportunities) {
      const values = COLUMNS.map((column) => row[column]);
      statements.push(
        ...upsertStatements(db, OPPORTUNITY_UPSERT, SOURCE_ID, key, now, null, await contentHash(values), now, now, ...values),
      );
    }
    return statements;
  }

  async function awardStatements(context: IngestContext, awards: Map<string, Award[]>) {
    const { db, now } = context;
    const statements: D1PreparedStatement[] = [];
    for (const [key, bidAwards] of awards) {
      const ids = bidAwards.map((_, index) => `${key}:${index + 1}`);
      for (const [index, award] of bidAwards.entries()) {
        const values = AWARD_COLUMNS.map((column) => award[column]);
        const hash = await contentHash(values);
        statements.push(
          db.prepare(STALE_PEOPLE_DELETE).bind(SOURCE_ID, ids[index], hash),
          ...upsertStatements(db, AWARD_UPSERT, SOURCE_ID, ids[index], now, null, hash, now, now, ...values),
        );
        const name = award.awardee_name as string;
        if (award.awardee_name_norm === null) continue;
        const kind = isBusinessName(name) ? 'business' : 'unknown';
        statements.push(db.prepare(PEOPLE_INSERT).bind(SOURCE_ID, ids[index], name, award.awardee_name_norm, kind, now));
      }
      const listed = JSON.stringify(ids);
      statements.push(
        db.prepare(DROPPED_PEOPLE_REMOVE).bind(SOURCE_ID, key, listed, now),
        db.prepare(DROPPED_AWARDS_REMOVE).bind(SOURCE_ID, key, listed, now),
      );
    }
    return statements;
  }

  async function markRemoved(context: IngestContext, keys: string[], keepHighway: boolean): Promise<number> {
    const highway = keepHighway ? ` AND source_record_id NOT LIKE 'SP %'` : '';
    const result = await context.db
      .prepare(`UPDATE opportunities SET removed_at = ?3 WHERE source_id = ?1 AND removed_at IS NULL
        AND source_record_id NOT IN (SELECT value FROM json_each(?2))${highway}`)
      .bind(SOURCE_ID, JSON.stringify(keys), context.now)
      .run();
    context.budget.queriesLeft -= 1;
    return result.meta.changes;
  }

  // Both pages hold every row, so each run reads them whole, upserts every row and marks the rest removed.
  async function run(context: IngestContext): Promise<IngestResult> {
    if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
    const today = centralDate(new Date(context.now));
    const page = parsePurchasingPage(await getHtml(PURCHASING_URL, context), today);
    await sleep(crawlDelayMs);
    const highwayPage = await getHtml(HIGHWAY_URL, context);
    const highway = parseHighwayBids(highwayPage, today, context);
    const opportunities = new Map([...page.opportunities, ...highway]);
    const statements = [...(await opportunityStatements(context, opportunities)), ...(await awardStatements(context, page.awards))];
    // A highway page with no bid entries may be a changed layout, not an empty letting list, so its stored bids stay.
    const keepHighway = highwayEntries(highwayPage).length === 0;
    let rowsChanged = await markRemoved(context, [...opportunities.keys(), ...listedHighwayKeys(highwayPage)], keepHighway);
    for (let start = 0; start < statements.length; start += STATEMENTS_PER_BATCH) {
      const results = await context.db.batch<{ changed_at: string }>(statements.slice(start, start + STATEMENTS_PER_BATCH));
      context.budget.queriesLeft -= 1;
      rowsChanged += results.filter((result) => result.results[0]?.changed_at === context.now).length;
    }
    return { done: true, cursor: null, rowsChanged };
  }

  const source: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
  return { source, run };
}

export const anokaCountyBids = anokaCountyBidsSource(CRAWL_DELAY_MS).source;
