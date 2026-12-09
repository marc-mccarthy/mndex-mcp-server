import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { agencyId, normalizeName } from '../ingest/normalize.js';
import { dateError, dollars, errorResult, failureResult, jsonResult, likePattern, Query, startsWithWords, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, whenEmpty } from './sources.js';

export interface StateContractsArgs {
  payee?: string;
  agency?: string;
  contract_type?: string;
  min_dollars?: number;
  max_dollars?: number;
  starts_since?: string;
  starts_until?: string;
  ends_since?: string;
  ends_until?: string;
  sort?: 'newest' | 'ending_soonest';
  limit?: number;
  cursor?: string;
}

const DATE = '^\\d{4}-\\d{2}-\\d{2}$';

export const stateContractsInput = fromJsonSchema<StateContractsArgs>({
  type: 'object',
  properties: {
    payee: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'Contractor (payee) name. Matches the whole name or its first words; matches are possible matches.',
    },
    agency: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'State agency, or words in its name, e.g. "Natural Resources" or "Admin - Facilities Management".',
    },
    contract_type: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Words in the contract type, e.g. "Prof/Tech" or "Real Estate Lease".',
    },
    min_dollars: { type: 'number', minimum: 0, description: 'Total contract amount at least this many dollars.' },
    max_dollars: { type: 'number', minimum: 0, description: 'Total contract amount at most this many dollars.' },
    starts_since: { type: 'string', pattern: DATE, description: 'Starts on or after this date, YYYY-MM-DD.' },
    starts_until: { type: 'string', pattern: DATE, description: 'Starts on or before this date, YYYY-MM-DD.' },
    ends_since: { type: 'string', pattern: DATE, description: 'Ends on or after this date, YYYY-MM-DD.' },
    ends_until: {
      type: 'string',
      pattern: DATE,
      description: 'Ends on or before this date, YYYY-MM-DD. With ends_since and sort ending_soonest, contracts up for re-bid.',
    },
    sort: {
      type: 'string',
      enum: ['newest', 'ending_soonest'],
      default: 'newest',
      description: 'newest: latest start date first. ending_soonest: earliest end date first, contracts with no end date last.',
    },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Contracts per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page, with the same sort.' },
  },
  additionalProperties: false,
});

const SOURCE_ID = 'mmb-transparency';
const NOTICE = 'Contracts matched by payee name are possible matches, not proof of the same business.';
const CURSOR = /^([ne])\|(\d{4}-\d{2}-\d{2})?\|(\d+)$/;

const ORDERS = {
  newest: { code: 'n', key: "COALESCE(a.starts_on, '')", direction: 'DESC', after: '<' },
  ending_soonest: { code: 'e', key: "COALESCE(a.ends_on, '9999-12-31')", direction: 'ASC', after: '>' },
} as const;

interface ContractRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  contract_number: string | null;
  agency_id: string | null;
  agency_name: string | null;
  contract_type: string | null;
  awardee_name: string | null;
  award_cents: number | null;
  starts_on: string | null;
  ends_on: string | null;
  sort_key: string;
}

function filters(args: StateContractsArgs, payee: string | null): Query {
  const query = new Query('a');
  query.add('a.source_id = ?', SOURCE_ID);
  if (payee !== null) query.add(startsWithWords('a.awardee_name_norm'), ...wordPrefix(payee));
  if (args.agency !== undefined) {
    query.add(
      "(a.agency_id = ? OR a.agency_id IN (SELECT agency_id FROM agencies WHERE name LIKE ? ESCAPE '\\'))",
      `state-${agencyId(args.agency)}`,
      likePattern(args.agency),
    );
  }
  if (args.contract_type !== undefined) query.add("a.contract_type LIKE ? ESCAPE '\\'", likePattern(args.contract_type));
  if (args.min_dollars !== undefined) query.add('a.award_cents >= ?', Math.round(args.min_dollars * 100));
  if (args.max_dollars !== undefined) query.add('a.award_cents <= ?', Math.round(args.max_dollars * 100));
  if (args.starts_since !== undefined) query.add('a.starts_on >= ?', args.starts_since);
  if (args.starts_until !== undefined) query.add('a.starts_on <= ?', args.starts_until);
  if (args.ends_since !== undefined) query.add('a.ends_on >= ?', args.ends_since);
  if (args.ends_until !== undefined) query.add('a.ends_on <= ?', args.ends_until);
  return query;
}

function toContract(row: ContractRow) {
  return {
    contract_number: row.contract_number,
    agency_id: row.agency_id,
    agency_name: row.agency_name,
    contract_type: row.contract_type,
    payee_name: row.awardee_name,
    total_dollars: dollars(row.award_cents),
    starts_on: row.starts_on,
    ends_on: row.ends_on,
    source: sourceRef(row.source_id, null, row.source_as_of ?? row.fetched_at),
  };
}

export async function stateContracts(db: D1Database, args: StateContractsArgs): Promise<CallToolResult> {
  const { starts_since, starts_until, ends_since, ends_until } = args;
  const badDate = dateError({ starts_since, starts_until, ends_since, ends_until });
  if (badDate !== null) return errorResult(badDate);
  const payee = args.payee === undefined ? null : normalizeName(args.payee);
  if (args.payee !== undefined && payee === null) return errorResult('payee has no letters or digits');
  const order = ORDERS[args.sort ?? 'newest'];
  const query = filters(args, payee);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null || match[1] !== order.code) return errorResult('cursor is not a next_cursor from this tool with this sort');
    const key = match[2] ?? '';
    query.add(`(${order.key} ${order.after} ? OR (${order.key} = ? AND a.id ${order.after} ?))`, key, key, Number(match[3]));
  }
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(
        `SELECT a.id, a.source_id, a.source_as_of, a.fetched_at, a.contract_number, a.agency_id, g.name AS agency_name,
          a.contract_type, a.awardee_name, a.award_cents, a.starts_on, a.ends_on, ${order.key} AS sort_key
        FROM contract_awards a LEFT JOIN agencies g ON g.agency_id = a.agency_id
        WHERE ${query.where.join(' AND ')} ORDER BY sort_key ${order.direction}, a.id ${order.direction} LIMIT ?`,
      )
      .bind(...query.values, limit + 1)
      .all<ContractRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    return jsonResult({
      ...(payee === null ? {} : { notice: NOTICE }),
      contracts: page.map(toContract),
      ...(await sourceStatus(db, whenEmpty(page, [SOURCE_ID]))),
      next_cursor: results.length > limit ? `${order.code}|${last.sort_key}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('state_contracts', error);
  }
}
