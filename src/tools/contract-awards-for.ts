import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName } from '../ingest/normalize.js';
import { agencyIds, IN_AGENCIES } from './bids.js';
import { dateError, dollars, errorResult, failureResult, jsonResult, likePattern, Query, startsWithWords, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

export interface ContractAwardsForArgs {
  agency?: string;
  awardee?: string;
  bidder?: string;
  keyword?: string;
  since?: string;
  until?: string;
  limit?: number;
  cursor?: string;
}

const DATE = '^\\d{4}-\\d{2}-\\d{2}$';
const NAME_HELP = 'Matches the whole name or its first words; matches are possible matches.';

export const contractAwardsForInput = fromJsonSchema<ContractAwardsForArgs>({
  type: 'object',
  properties: {
    agency: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Awarding agency, e.g. "MnDOT", "City of Maple Grove" or just "Maple Grove".',
    },
    awardee: { type: 'string', minLength: 2, maxLength: 200, description: `Name of the winning bidder. ${NAME_HELP}` },
    bidder: { type: 'string', minLength: 2, maxLength: 200, description: `Name of any bidder, winning or not. ${NAME_HELP}` },
    keyword: { type: 'string', minLength: 1, maxLength: 200, description: 'Words in the title or award text.' },
    since: { type: 'string', pattern: DATE, description: 'Awarded (else bids opened) on or after this date, YYYY-MM-DD.' },
    until: { type: 'string', pattern: DATE, description: 'Awarded (else bids opened) on or before this date, YYYY-MM-DD.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Awards per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

const NOTICE = 'Awards matched by awardee or bidder name are possible matches, not proof of the same business.';
const AWARD_DATE = "COALESCE(a.awarded_on, a.bid_opened_on, '')";
const CURSOR = /^(\d{4}-\d{2}-\d{2})?\|(\d+)$/;

interface AwardRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  agency_id: string | null;
  title: string | null;
  contract_number: string | null;
  state_project_number: string | null;
  awardee_name: string | null;
  awardee_ref: string | null;
  award_cents: number | null;
  awarded_on: string | null;
  bid_opened_on: string | null;
  award_text: string | null;
  award_date: string;
  opportunity_title: string | null;
  opportunity_status: string | null;
  opportunity_due_at: string | null;
  detail_url: string | null;
}

interface BidderRow {
  award_id: number;
  rank: number | null;
  bidder_name: string;
  bidder_ref: string | null;
  bid_cents: number | null;
}

function filters(args: ContractAwardsForArgs, awardee: string | null, bidder: string | null): Query {
  const query = new Query('a');
  if (args.agency !== undefined) query.add(`a.${IN_AGENCIES}`, JSON.stringify(agencyIds(args.agency)));
  if (awardee !== null) query.add(startsWithWords('a.awardee_name_norm'), ...wordPrefix(awardee));
  if (bidder !== null) {
    query.add(`a.id IN (SELECT award_id FROM award_bidders WHERE ${startsWithWords('bidder_name_norm')})`, ...wordPrefix(bidder));
  }
  if (args.keyword !== undefined) {
    const pattern = likePattern(args.keyword);
    query.add("(a.title LIKE ? ESCAPE '\\' OR a.award_text LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  if (args.since !== undefined) query.add(`${AWARD_DATE} >= ?`, args.since);
  if (args.until !== undefined) query.add(`${AWARD_DATE} <> '' AND ${AWARD_DATE} <= ?`, args.until);
  return query;
}

function toAward(row: AwardRow, bidders: BidderRow[]) {
  return {
    agency_id: row.agency_id,
    title: row.title,
    contract_number: row.contract_number,
    state_project_number: row.state_project_number,
    awardee_name: row.awardee_name,
    awardee_ref: row.awardee_ref,
    award_dollars: dollars(row.award_cents),
    awarded_on: row.awarded_on,
    bid_opened_on: row.bid_opened_on,
    award_text: row.award_text,
    bidders: bidders
      .filter((bidder) => bidder.award_id === row.id)
      .map((bidder) => ({
        rank: bidder.rank,
        bidder_name: bidder.bidder_name,
        bidder_ref: bidder.bidder_ref,
        bid_dollars: dollars(bidder.bid_cents),
      })),
    solicitation:
      row.opportunity_title === null
        ? null
        : { title: row.opportunity_title, status: row.opportunity_status, due_at: row.opportunity_due_at },
    source: sourceRef(row.source_id, row.detail_url, row.source_as_of ?? row.fetched_at),
  };
}

function names(args: ContractAwardsForArgs): { awardee: string | null; bidder: string | null } | string {
  const awardee = args.awardee === undefined ? null : normalizeName(args.awardee);
  if (args.awardee !== undefined && awardee === null) return 'awardee has no letters or digits';
  const bidder = args.bidder === undefined ? null : normalizeName(args.bidder);
  if (args.bidder !== undefined && bidder === null) return 'bidder has no letters or digits';
  return { awardee, bidder };
}

export async function contractAwardsFor(db: D1Database, args: ContractAwardsForArgs): Promise<CallToolResult> {
  const badDate = dateError({ since: args.since, until: args.until });
  if (badDate !== null) return errorResult(badDate);
  const named = names(args);
  if (typeof named === 'string') return errorResult(named);
  const query = filters(args, named.awardee, named.bidder);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return errorResult('cursor is not a next_cursor from this tool');
    const date = match[1] ?? '';
    query.add(`(${AWARD_DATE} < ? OR (${AWARD_DATE} = ? AND a.id < ?))`, date, date, Number(match[2]));
  }
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(
        `SELECT a.*, ${AWARD_DATE} AS award_date, o.title AS opportunity_title, o.status AS opportunity_status,
          o.due_at AS opportunity_due_at, o.detail_url
        FROM contract_awards a LEFT JOIN opportunities o
          ON o.source_id = a.source_id AND o.source_record_id = a.opportunity_source_record_id
        WHERE ${query.where.join(' AND ')} ORDER BY award_date DESC, a.id DESC LIMIT ?`,
      )
      .bind(...query.values, limit + 1)
      .all<AwardRow>();
    const page = results.slice(0, limit);
    const { results: bidders } = await db
      .prepare(
        `SELECT award_id, rank, bidder_name, bidder_ref, bid_cents FROM award_bidders
        WHERE award_id IN (SELECT value FROM json_each(?)) ORDER BY rank IS NULL, rank, id`,
      )
      .bind(JSON.stringify(page.map((row) => row.id)))
      .all<BidderRow>();
    const last = page[page.length - 1];
    return jsonResult({
      ...(named.awardee === null && named.bidder === null ? {} : { notice: NOTICE }),
      awards: page.map((row) => toAward(row, bidders)),
      ...(await sourceStatus(db, whenEmpty(page, sourcesOf('contract_awards')))),
      next_cursor: results.length > limit ? `${last.award_date}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('contract_awards_for', error);
  }
}
