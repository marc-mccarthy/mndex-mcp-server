import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { isoSeconds } from '../ingest/normalize.js';
import { BID_FILTER_PROPERTIES, type BidFilterArgs, type BidRow, bidFilters, DATE_OR_TIME, toBid } from './bids.js';
import { dateError, errorResult, failureResult, jsonResult } from './result.js';
import { sourceStatus, sourcesOf, whenEmpty } from './sources.js';

export interface NewBidsArgs extends BidFilterArgs {
  since: string;
  include_closed?: boolean;
}

export const newBidsInput = fromJsonSchema<NewBidsArgs>({
  type: 'object',
  properties: {
    since: {
      type: 'string',
      pattern: DATE_OR_TIME,
      description: 'List bids MNdex first saw on or after this date (YYYY-MM-DD) or UTC time (YYYY-MM-DDTHH:MM:SSZ).',
    },
    include_closed: {
      type: 'boolean',
      default: false,
      description: 'Also list bids the source shows closed, awarded or cancelled, or whose due time has passed.',
    },
    ...BID_FILTER_PROPERTIES,
  },
  required: ['since'],
  additionalProperties: false,
});

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\|([0-9TZ:-]*)\|(\d+)$/;
// A first load stamps a source's whole backlog with one first_seen_at, so within it the newest postings come first.
const KEYS = ['first_seen_at', "COALESCE(posted_at, '')", 'id'];

export async function newBids(db: D1Database, args: NewBidsArgs): Promise<CallToolResult> {
  const badDate = dateError({ since: args.since });
  if (badDate !== null) return errorResult(badDate);
  const limit = args.limit ?? 25;
  const query = bidFilters(args);
  if (typeof query === 'string') return errorResult(query);
  query.add('first_seen_at >= ?', args.since);
  if (args.include_closed !== true) {
    query.add("status NOT IN ('closed', 'awarded', 'cancelled') AND (due_at IS NULL OR due_at >= ?)", isoSeconds(new Date()));
  }
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return errorResult('cursor is not a next_cursor from this tool');
    query.add(`(${KEYS.join(', ')}) < (?, ?, ?)`, match[1], match[2], Number(match[3]));
  }
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM opportunities WHERE ${query.where.join(' AND ')} ORDER BY ${KEYS.map((key) => `${key} DESC`).join(', ')} LIMIT ?`,
      )
      .bind(...query.values, limit + 1)
      .all<BidRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = results.length > limit ? `${last.first_seen_at}|${last.posted_at ?? ''}|${last.id}` : null;
    const status = await sourceStatus(db, whenEmpty(page, sourcesOf('opportunities')));
    return jsonResult({ bids: page.map(toBid), ...status, next_cursor: nextCursor });
  } catch (error) {
    return failureResult('new_bids', error);
  }
}
