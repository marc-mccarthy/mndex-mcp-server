import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { BID_FILTER_PROPERTIES, type BidFilterArgs, type BidRow, bidFilters, DATE_OR_TIME, toBid } from './bids.js';
import { dateError, errorResult, failureResult, jsonResult } from './result.js';

export interface NewBidsArgs extends BidFilterArgs {
  since: string;
}

export const newBidsInput = fromJsonSchema<NewBidsArgs>({
  type: 'object',
  properties: {
    since: {
      type: 'string',
      pattern: DATE_OR_TIME,
      description: 'List bids MNdex first saw on or after this date (YYYY-MM-DD) or UTC time (YYYY-MM-DDTHH:MM:SSZ).',
    },
    ...BID_FILTER_PROPERTIES,
  },
  required: ['since'],
  additionalProperties: false,
});

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\|(\d+)$/;

export async function newBids(db: D1Database, args: NewBidsArgs): Promise<CallToolResult> {
  const badDate = dateError({ since: args.since });
  if (badDate !== null) return errorResult(badDate);
  const limit = args.limit ?? 25;
  const query = bidFilters(args);
  if (typeof query === 'string') return errorResult(query);
  query.add('first_seen_at >= ?', args.since);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return errorResult('cursor is not a next_cursor from this tool');
    query.add('(first_seen_at < ? OR (first_seen_at = ? AND id < ?))', match[1], match[1], Number(match[2]));
  }
  try {
    const { results } = await db
      .prepare(`SELECT * FROM opportunities WHERE ${query.where.join(' AND ')} ORDER BY first_seen_at DESC, id DESC LIMIT ?`)
      .bind(...query.values, limit + 1)
      .all<BidRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = results.length > limit ? `${last.first_seen_at}|${last.id}` : null;
    return jsonResult({ bids: page.map(toBid), next_cursor: nextCursor });
  } catch (error) {
    return failureResult('new_bids', error);
  }
}
