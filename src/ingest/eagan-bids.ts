import { htmlToText } from './civicplus-bids.js';
import { agencyId, contentHash, isBusinessName, isoSeconds, monthDateToIso, normalizeName } from './normalize.js';
import { hasBudget, type IngestContext, type IngestResult, type IngestSource } from './source.js';
import { recordUpsert, upsertStatements } from './upsert.js';

export const SOURCE_ID = 'eagan-bids';
export const PAGE_URL = 'https://cityofeagan.com/rfp';

const AGENCY_ID = agencyId('City of Eagan');
const COUNTY_FIPS = '27037';

const OPPORTUNITY_COLUMNS = [
  'agency_id',
  'title',
  'solicitation_type',
  'agency_number',
  'status',
  'due_text',
  'city_name',
  'county_fips',
  'detail_url',
  'documents',
] as const;
type OpportunityRow = Record<(typeof OPPORTUNITY_COLUMNS)[number], string | null>;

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

const upsertSql = (table: string, columns: readonly string[]) =>
  recordUpsert(`INSERT INTO ${table} (source_id, source_record_id, fetched_at, source_as_of, content_hash, first_seen_at, changed_at, ${columns.join(', ')})
  VALUES (${Array(7 + columns.length)
    .fill('?')
    .join(', ')})
  ON CONFLICT (source_id, source_record_id) DO UPDATE SET fetched_at = excluded.fetched_at, source_as_of = excluded.source_as_of,
    removed_at = NULL,
    changed_at = CASE WHEN ${table}.content_hash = excluded.content_hash THEN ${table}.changed_at ELSE excluded.changed_at END,
    content_hash = excluded.content_hash, ${columns.map((column) => `${column} = excluded.${column}`).join(', ')}`);
const OPPORTUNITY_UPSERT = upsertSql('opportunities', OPPORTUNITY_COLUMNS);
const AWARD_UPSERT = upsertSql('contract_awards', AWARD_COLUMNS);

// A changed award drops its people_index row before the upsert, so the insert after it names the new awardee.
const PEOPLE_DELETE = `DELETE FROM people_index WHERE record_table = 'contract_awards' AND record_id IN
  (SELECT id FROM contract_awards WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?1 AND content_hash <> ?2)`;
const PEOPLE_INSERT = `INSERT INTO people_index
  (name, name_norm, entity_kind, role, record_table, record_id, source_id, source_as_of, first_seen_at)
  SELECT ?1, ?2, ?3, 'awardee', 'contract_awards', id, source_id, source_as_of, ?4 FROM contract_awards
  WHERE source_id = '${SOURCE_ID}' AND source_record_id = ?5 AND NOT EXISTS
    (SELECT 1 FROM people_index p WHERE p.record_table = 'contract_awards' AND p.record_id = contract_awards.id AND p.role = 'awardee')`;

export interface Entry {
  contract: string;
  title: string;
  receivedOn: string | null;
  adForBidUrl: string | null;
  text: string;
  award: { awardedOn: string | null; awardee: string; cents: number } | null;
}

const DATE = '([A-Z][a-z]{2,8}\\.? \\d{1,2}, \\d{4})';
const CONTRACT = /\bCity Contract (\d{2}-\d{2,3})\s*,\s*(.+?)\.(?:\s+On\b|\s*$)/;
const RECEIVED = new RegExp(`\\bBids were received on ${DATE}`);
const AWARD = new RegExp(
  `\\bOn ${DATE},? the City Council awarded the contract to (.+?) for the base bid in the amount of \\$([\\d,]+(?:\\.\\d{2})?)`,
);

export function toCents(amount: string): number {
  return Math.round(Number(amount.replace(/,/g, '')) * 100);
}

// "Bids were received on <date> for City Contract <NN-NN>, <title>. On <date> the City Council awarded the
// contract to <company> for the base bid in the amount of $<amount>."
export function parseEntry(html: string): Entry {
  const text = (htmlToText(html) ?? '').replace(/\n/g, ' ');
  const contract = CONTRACT.exec(text);
  if (contract === null) throw new Error(`${SOURCE_ID}: no City Contract number in "${text}"`);
  const received = RECEIVED.exec(text);
  const award = AWARD.exec(text);
  const link = /<a\b[^>]*\bhref="([^"]+)"/i.exec(html)?.[1];
  return {
    contract: contract[1],
    title: contract[2].trim(),
    receivedOn: received === null ? null : monthDateToIso(received[1]),
    adForBidUrl: link === undefined ? null : new URL(link, PAGE_URL).href,
    text,
    award: award === null ? null : { awardedOn: monthDateToIso(award[1]), awardee: award[2].trim(), cents: toCents(award[3]) },
  };
}

// The `<li>` entries of the "Bids Previously Received" list, or null when the page no longer has that list.
export function parseEntries(html: string): Entry[] | null {
  const section = /<summary>\s*Bids Previously Received\s*<\/summary>\s*<ul>([\s\S]*?)<\/ul>/i.exec(html);
  if (section === null) return null;
  return [...section[1].matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((item) => parseEntry(item[1]));
}

// JSON-LD `dateModified`, e.g. `2026-11-18T00:00:00+00:00`.
export function pageModified(html: string): string | null {
  const value = /"dateModified"\s*:\s*"([^"]+)"/.exec(html)?.[1];
  const date = value === undefined ? null : new Date(value);
  return date === null || Number.isNaN(date.getTime()) ? null : isoSeconds(date);
}

export function toOpportunity(entry: Entry): OpportunityRow {
  return {
    agency_id: AGENCY_ID,
    title: entry.title,
    solicitation_type: 'bid',
    agency_number: entry.contract,
    status: entry.award === null ? 'closed' : 'awarded',
    due_text: entry.receivedOn,
    city_name: 'Eagan',
    county_fips: COUNTY_FIPS,
    detail_url: PAGE_URL,
    documents: entry.adForBidUrl === null ? null : JSON.stringify([{ title: 'Ad for Bid', url: entry.adForBidUrl }]),
  };
}

export function toAward(entry: Entry): AwardRow | null {
  if (entry.award === null) return null;
  return {
    agency_id: AGENCY_ID,
    title: entry.title,
    contract_number: entry.contract,
    opportunity_source_record_id: entry.contract,
    awardee_name: entry.award.awardee,
    awardee_name_norm: normalizeName(entry.award.awardee),
    award_cents: entry.award.cents,
    awarded_on: entry.award.awardedOn,
    bid_opened_on: entry.receivedOn,
    award_text: entry.text,
  };
}

async function entryStatements(context: IngestContext, entry: Entry, asOf: string | null): Promise<D1PreparedStatement[]> {
  const { db, now } = context;
  const row = toOpportunity(entry);
  const opportunity = OPPORTUNITY_COLUMNS.map((column) => row[column]);
  const statements = [
    ...upsertStatements(
      db,
      OPPORTUNITY_UPSERT,
      SOURCE_ID,
      entry.contract,
      now,
      asOf,
      await contentHash(opportunity),
      now,
      now,
      ...opportunity,
    ),
  ];
  const award = toAward(entry);
  if (award === null) return statements;
  const values = AWARD_COLUMNS.map((column) => award[column]);
  const hash = await contentHash(values);
  statements.push(
    db.prepare(PEOPLE_DELETE).bind(entry.contract, hash),
    ...upsertStatements(db, AWARD_UPSERT, SOURCE_ID, entry.contract, now, asOf, hash, now, now, ...values),
  );
  if (award.awardee_name_norm !== null) {
    const kind = isBusinessName(String(award.awardee_name)) ? 'business' : 'unknown';
    statements.push(db.prepare(PEOPLE_INSERT).bind(award.awardee_name, award.awardee_name_norm, kind, now, entry.contract));
  }
  return statements;
}

// The page lists the last few awards; older ones drop off it but stay stored, so nothing is marked removed.
async function run(context: IngestContext): Promise<IngestResult> {
  if (!hasBudget(context.budget)) return { done: false, cursor: null, rowsChanged: 0 };
  const response = await context.fetch(PAGE_URL);
  if (!response.ok) throw new Error(`${SOURCE_ID}: ${PAGE_URL} answered HTTP ${response.status}`);
  const html = await response.text();
  const entries = parseEntries(html);
  if (entries === null) throw new Error(`${SOURCE_ID}: the page has no "Bids Previously Received" list`);
  if (entries.length === 0) return { done: true, cursor: null, rowsChanged: 0 };
  const asOf = pageModified(html);
  const statements = (await Promise.all(entries.map((entry) => entryStatements(context, entry, asOf)))).flat();
  const results = await context.db.batch<{ changed_at?: string }>(statements);
  context.budget.queriesLeft -= 1;
  const rowsChanged = results.filter((result) => result.results[0]?.changed_at === context.now).length;
  return { done: true, cursor: null, rowsChanged };
}

export const eaganBids: IngestSource = { id: SOURCE_ID, intervalHours: 24, run };
