import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName } from '../ingest/normalize.js';
import { dollars, errorResult, failureResult, jsonResult, Query, startsWithWords, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

type Sort = 'largest' | 'newest';

export interface VendorPaymentsArgs {
  payee?: string;
  budget_year?: number;
  min_dollars?: number;
  sort?: Sort;
  limit?: number;
  cursor?: string;
}

export const vendorPaymentsInput = fromJsonSchema<VendorPaymentsArgs>({
  type: 'object',
  properties: {
    payee: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'Payee name. Matches the whole name or its first words; matches are possible matches.',
    },
    budget_year: { type: 'integer', minimum: 2000, maximum: 2100, description: 'State budget (fiscal) year, e.g. 2026.' },
    min_dollars: { type: 'number', minimum: 0, description: 'Paid at least this many dollars in the year.' },
    sort: {
      type: 'string',
      enum: ['largest', 'newest'],
      default: 'largest',
      description: 'largest: biggest yearly totals first. newest: latest budget year first, then biggest.',
    },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Payee-years per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page, with the same sort.' },
  },
  additionalProperties: false,
});

const NOTICE = 'Payments matched by payee name are possible matches, not proof of the same person or business.';
// Unknown amounts sort after every real one, refunds included.
const AMOUNT = 'COALESCE(amount_cents, -1000000000000000)';

const ORDERS: Record<Sort, { keys: string[]; cursor: RegExp }> = {
  largest: { keys: [AMOUNT, 'id'], cursor: /^largest\|(-?\d+)\|(\d+)$/ },
  newest: { keys: ['budget_year', AMOUNT, 'id'], cursor: /^newest\|(\d+)\|(-?\d+)\|(\d+)$/ },
};

interface PaymentRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  payer_agency_id: string;
  payee_name: string;
  budget_year: number;
  amount_cents: number | null;
  sort_amount: number;
}

function filters(args: VendorPaymentsArgs, sort: Sort): Query | string {
  const query = new Query();
  if (args.payee !== undefined) {
    const norm = normalizeName(args.payee);
    if (norm === null) return 'payee has no letters or digits';
    query.add(startsWithWords('payee_name_norm'), ...wordPrefix(norm));
  }
  if (args.budget_year !== undefined) query.add('budget_year = ?', args.budget_year);
  if (args.min_dollars !== undefined) query.add('amount_cents >= ?', Math.round(args.min_dollars * 100));
  if (args.cursor !== undefined) {
    const { keys, cursor } = ORDERS[sort];
    const match = cursor.exec(args.cursor);
    if (match === null) return 'cursor is not a next_cursor from this tool with this sort';
    query.add(`(${keys.join(', ')}) < (${keys.map(() => '?').join(', ')})`, ...match.slice(1).map(Number));
  }
  return query;
}

function nextCursor(sort: Sort, row: PaymentRow): string {
  const keys = sort === 'largest' ? [row.sort_amount, row.id] : [row.budget_year, row.sort_amount, row.id];
  return [sort, ...keys].join('|');
}

function toPayment(row: PaymentRow) {
  return {
    payee_name: row.payee_name,
    budget_year: row.budget_year,
    amount_dollars: dollars(row.amount_cents),
    payer_agency_id: row.payer_agency_id,
    source: sourceRef(row.source_id, null, row.source_as_of ?? row.fetched_at),
  };
}

export async function vendorPayments(db: D1Database, args: VendorPaymentsArgs): Promise<CallToolResult> {
  const sort = args.sort ?? 'largest';
  const query = filters(args, sort);
  if (typeof query === 'string') return errorResult(query);
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(
        `SELECT *, ${AMOUNT} AS sort_amount FROM payments WHERE ${query.where.join(' AND ')}
        ORDER BY ${ORDERS[sort].keys.map((key) => `${key} DESC`).join(', ')} LIMIT ?`,
      )
      .bind(...query.values, limit + 1)
      .all<PaymentRow>();
    const page = results.slice(0, limit);
    return jsonResult({
      ...(args.payee === undefined ? {} : { notice: NOTICE }),
      payments: page.map(toPayment),
      ...(await sourceStatus(db, whenEmpty(page, sourcesOf('payments')))),
      next_cursor: results.length > limit ? nextCursor(sort, page[page.length - 1]) : null,
    });
  } catch (error) {
    return failureResult('vendor_payments', error);
  }
}
