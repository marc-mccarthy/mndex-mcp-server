import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { DATE, meetingPage, meetingQuery } from './meetings.js';
import { dateError, errorResult, failureResult, jsonResult } from './result.js';
import { sourceStatus, whenEmpty } from './sources.js';

export interface BillHearingsArgs {
  bill: string;
  session_year?: number;
  from?: string;
  limit?: number;
  cursor?: string;
}

const BILL = /^\s*([HhSs])[Ff]\s*0*(\d{1,5})\s*$/;

export const billHearingsInput = fromJsonSchema<BillHearingsArgs>({
  type: 'object',
  properties: {
    bill: {
      type: 'string',
      pattern: BILL.source,
      maxLength: 20,
      description: 'House or Senate file number, e.g. "HF1316", "hf 1316" or "SF 42".',
    },
    session_year: {
      type: 'integer',
      minimum: 1990,
      maximum: 2100,
      description: 'Either year of the two-year Legislature the bill is in, e.g. 2025 or 2026; default every session.',
    },
    from: { type: 'string', pattern: DATE, description: 'First meeting date (YYYY-MM-DD); default every hearing.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Hearings per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  required: ['bill'],
  additionalProperties: false,
});

export async function billHearings(db: D1Database, args: BillHearingsArgs): Promise<CallToolResult> {
  const badDate = dateError({ from: args.from });
  if (badDate !== null) return errorResult(badDate);
  const query = meetingQuery(args.cursor);
  if (typeof query === 'string') return errorResult(query);
  const [, chamber, number] = BILL.exec(args.bill) as RegExpExecArray;
  const bills = ['bill = ?'];
  const values: unknown[] = [`${chamber.toUpperCase()}F${number}`];
  if (args.session_year !== undefined) {
    // Bill links name the two-year Legislature by its first, odd year (2025 for 2025-2026); either year finds both.
    const first = args.session_year % 2 === 0 ? args.session_year - 1 : args.session_year;
    bills.push('session_year IN (?, ?)');
    values.push(first, first + 1);
  }
  query.add(`id IN (SELECT meeting_id FROM meeting_bills WHERE ${bills.join(' AND ')})`, ...values);
  if (args.from !== undefined) query.add('meeting_date >= ?', args.from);
  try {
    const answer = await meetingPage(db, query, args.limit ?? 25);
    return jsonResult({ ...answer, ...(await sourceStatus(db, whenEmpty(answer.meetings, ['leg-schedule']))) });
  } catch (error) {
    return failureResult('bill_hearings', error);
  }
}
