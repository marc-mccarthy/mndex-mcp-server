import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName } from '../ingest/normalize.js';
import { licenseKey } from './licenses.js';
import { type PermitRow, permitContacts, toPermit } from './permits.js';
import { dateError, errorResult, failureResult, jsonResult, likePattern, Query, samePlace, startsWithWords, wordPrefix } from './result.js';
import { sourceStatus, sourcesOf, whenEmpty } from './sources.js';

type PermitStatus = 'applied' | 'issued' | 'finaled' | 'expired' | 'cancelled' | 'other';

export interface NewPermitsArgs {
  since: string;
  date?: 'issued' | 'applied';
  city?: string;
  county_fips?: string;
  type?: string;
  keyword?: string;
  status?: PermitStatus;
  min_valuation_dollars?: number;
  contractor?: string;
  license_number?: string;
  limit?: number;
  cursor?: string;
}

export const newPermitsInput = fromJsonSchema<NewPermitsArgs>({
  type: 'object',
  properties: {
    since: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'List permits dated on or after this date (YYYY-MM-DD).' },
    date: {
      type: 'string',
      enum: ['issued', 'applied'],
      default: 'issued',
      description: 'Which date since applies to: the issue date or the application date.',
    },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the permit, e.g. "Blaine" or "St. Cloud".' },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code, e.g. 27053 for Hennepin.' },
    type: { type: 'string', minLength: 1, maxLength: 100, description: 'Words in the permit type, subtype or work type, e.g. "roof".' },
    keyword: { type: 'string', minLength: 1, maxLength: 200, description: 'Words in the description.' },
    status: { type: 'string', enum: ['applied', 'issued', 'finaled', 'expired', 'cancelled', 'other'], description: 'Permit status.' },
    min_valuation_dollars: { type: 'number', minimum: 0, description: 'Only permits valued at least this much.' },
    contractor: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'Contractor name. Matches the whole name or its first words; matches are possible matches.',
    },
    license_number: { type: 'string', minLength: 1, maxLength: 50, description: 'DLI license number of the contractor, e.g. "BC123456".' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Permits per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  required: ['since'],
  additionalProperties: false,
});

const CURSOR = /^(\d{4}-\d{2}-\d{2})\|(\d+)$/;

const NAME_NOTICE = 'Permits matched by contractor name are possible matches, not proof of the same contractor.';

function filters(args: NewPermitsArgs, column: string): Query | string {
  const badDate = dateError({ since: args.since });
  if (badDate !== null) return badDate;
  const query = new Query();
  query.add(`${column} >= ?`, args.since);
  if (args.city !== undefined) {
    const place = samePlace('city_name', 'city', args.city);
    if (typeof place === 'string') return place;
    query.add(...place);
  }
  if (args.county_fips !== undefined) query.add('county_fips = ?', args.county_fips);
  if (args.type !== undefined) {
    const pattern = likePattern(args.type);
    query.add("(permit_type LIKE ? ESCAPE '\\' OR sub_type LIKE ? ESCAPE '\\' OR work_type LIKE ? ESCAPE '\\')", pattern, pattern, pattern);
  }
  if (args.keyword !== undefined) query.add("description LIKE ? ESCAPE '\\'", likePattern(args.keyword));
  if (args.status !== undefined) query.add('status = ?', args.status);
  if (args.min_valuation_dollars !== undefined) query.add('valuation_cents >= ?', Math.round(args.min_valuation_dollars * 100));
  if (args.contractor !== undefined) {
    const norm = normalizeName(args.contractor);
    if (norm === null) return 'contractor has no letters or digits';
    query.add(startsWithWords('contractor_name_norm'), ...wordPrefix(norm));
  }
  if (args.license_number !== undefined) {
    query.add(
      '(contractor_license_number = ? OR id IN (SELECT permit_id FROM permit_contacts WHERE license_number = ?))',
      licenseKey(args.license_number),
      licenseKey(args.license_number),
    );
  }
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return 'cursor is not a next_cursor from this tool';
    query.add(`(${column} < ? OR (${column} = ? AND id < ?))`, match[1], match[1], Number(match[2]));
  }
  return query;
}

export async function newPermits(db: D1Database, args: NewPermitsArgs): Promise<CallToolResult> {
  const column = args.date === 'applied' ? 'applied_on' : 'issued_on';
  const limit = args.limit ?? 25;
  const query = filters(args, column);
  if (typeof query === 'string') return errorResult(query);
  try {
    const { results } = await db
      .prepare(`SELECT * FROM permits WHERE ${query.where.join(' AND ')} ORDER BY ${column} DESC, id DESC LIMIT ?`)
      .bind(...query.values, limit + 1)
      .all<PermitRow>();
    const page = results.slice(0, limit);
    const contacts = await permitContacts(db, page);
    const last = page[page.length - 1];
    const nextCursor = results.length > limit ? `${args.date === 'applied' ? last.applied_on : last.issued_on}|${last.id}` : null;
    const notice = args.contractor === undefined ? {} : { notice: NAME_NOTICE };
    const status = await sourceStatus(db, whenEmpty(page, sourcesOf('permits')));
    return jsonResult({ ...notice, permits: page.map((row) => toPermit(row, contacts)), ...status, next_cursor: nextCursor });
  } catch (error) {
    return failureResult('new_permits', error);
  }
}
