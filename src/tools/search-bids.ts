import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { BID_FILTER_PROPERTIES, type BidFilterArgs, type BidRow, bidFilters, DATE_OR_TIME, toBid } from './bids.js';
import { dateError, errorResult, failureResult, jsonResult } from './result.js';
import { sourceStatus, sourcesOf, whenEmpty } from './sources.js';

export interface SearchBidsArgs extends BidFilterArgs {
  status?: 'open' | 'closed' | 'awarded' | 'cancelled' | 'unknown';
  number?: string;
  due_after?: string;
  due_before?: string;
}

export const searchBidsInput = fromJsonSchema<SearchBidsArgs>({
  type: 'object',
  properties: {
    ...BID_FILTER_PROPERTIES,
    status: { type: 'string', enum: ['open', 'closed', 'awarded', 'cancelled', 'unknown'], description: 'Status the source gives.' },
    number: {
      type: 'string',
      minLength: 1,
      maxLength: 100,
      description: "The agency's own bid or project number, a QuestCDN number or a MnDOT state project (SP) number, exact.",
    },
    due_after: { type: 'string', pattern: DATE_OR_TIME, description: 'Due on or after this date (YYYY-MM-DD) or UTC time.' },
    due_before: { type: 'string', pattern: DATE_OR_TIME, description: 'Due before this date (YYYY-MM-DD) or UTC time.' },
  },
  additionalProperties: false,
});

const OFFSET = /^\d{1,9}$/;
// A bid due on a day with no time keeps the day in due_text (Dakota, Brooklyn Park, Eagan, Rochester, Minnetonka); it
// counts as 23:59:59 UTC that day.
const DUE = `coalesce(due_at, CASE WHEN due_text GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN due_text || 'T23:59:59Z' END)`;

function searchQuery(args: SearchBidsArgs) {
  const query = bidFilters(args);
  if (typeof query === 'string') return query;
  if (args.status !== undefined) query.add('status = ?', args.status);
  if (args.number !== undefined) {
    query.add('(agency_number = ? OR questcdn_id = ? OR state_project_number = ?)', args.number, args.number, args.number);
  }
  if (args.due_after !== undefined) query.add(`${DUE} >= ?`, args.due_after);
  if (args.due_before !== undefined) query.add(`${DUE} < ?`, args.due_before);
  return query;
}

export async function searchBids(db: D1Database, args: SearchBidsArgs): Promise<CallToolResult> {
  const badDate = dateError({ due_after: args.due_after, due_before: args.due_before });
  if (badDate !== null) return errorResult(badDate);
  const limit = args.limit ?? 25;
  if (args.cursor !== undefined && !OFFSET.test(args.cursor)) return errorResult('cursor is not a next_cursor from this tool');
  const offset = Number(args.cursor ?? 0);
  const query = searchQuery(args);
  if (typeof query === 'string') return errorResult(query);
  const direction = args.status === 'open' ? 'ASC' : 'DESC';
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM opportunities WHERE ${query.where.join(' AND ')}
         ORDER BY ${DUE} IS NULL, ${DUE} ${direction}, id ${direction} LIMIT ? OFFSET ?`,
      )
      .bind(...query.values, limit + 1, offset)
      .all<BidRow>();
    const nextCursor = results.length > limit ? String(offset + limit) : null;
    const page = results.slice(0, limit);
    const status = await sourceStatus(db, whenEmpty(page, sourcesOf('opportunities')));
    return jsonResult({ bids: page.map(toBid), ...status, next_cursor: nextCursor });
  } catch (error) {
    return failureResult('search_bids', error);
  }
}
