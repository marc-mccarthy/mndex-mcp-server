import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { addTypeWords, type BusinessLicenseRow, businessLicenseContacts, toBusinessLicense } from './business-licenses.js';
import { dateError, errorResult, failureResult, jsonResult, Query, samePlace } from './result.js';
import { sourceStatus, sourcesOf, whenEmpty } from './sources.js';

type Category = 'liquor' | 'rental' | 'food' | 'tobacco' | 'trade_card' | 'health_facility' | 'other';
type Status = 'active' | 'pending' | 'inactive' | 'expired' | 'cancelled' | 'other';
type DateKind = 'issued' | 'applied' | 'first_seen' | 'changed';

export interface NewBusinessLicensesArgs {
  since: string;
  date?: DateKind;
  city?: string;
  county_fips?: string;
  category?: Category;
  type?: string;
  status?: Status;
  limit?: number;
  cursor?: string;
}

export const newBusinessLicensesInput = fromJsonSchema<NewBusinessLicensesArgs>({
  type: 'object',
  properties: {
    since: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'List licenses dated on or after this date (YYYY-MM-DD).' },
    date: {
      type: 'string',
      enum: ['issued', 'applied', 'first_seen', 'changed'],
      default: 'issued',
      description:
        'Which date since applies to: issued or applied (the source dates), first_seen (new to MNdex) or changed (new or changed in MNdex, the alert feed).',
    },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the license, e.g. "Shakopee".' },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code, e.g. 27139 for Scott.' },
    category: {
      type: 'string',
      enum: ['liquor', 'rental', 'food', 'tobacco', 'trade_card', 'health_facility', 'other'],
      description: 'License category.',
    },
    type: { type: 'string', minLength: 1, maxLength: 100, description: 'Words in the license type or subtype, e.g. "on sale".' },
    status: { type: 'string', enum: ['active', 'pending', 'inactive', 'expired', 'cancelled', 'other'], description: 'License status.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Licenses per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page, with the same date.' },
  },
  required: ['since'],
  additionalProperties: false,
});

const COLUMNS: Record<DateKind, string> = {
  issued: 'issued_on',
  applied: 'applied_on',
  first_seen: 'first_seen_at',
  changed: 'changed_at',
};

const CURSOR = /^(issued|applied|first_seen|changed)\|(\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}:\d{2}Z)?)\|(\d+)$/;

interface DatedRow extends BusinessLicenseRow {
  first_seen_at: string;
  changed_at: string;
  sort_date: string;
}

function filters(args: NewBusinessLicensesArgs, kind: DateKind, column: string): Query | string {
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
  if (args.category !== undefined) query.add('category = ?', args.category);
  if (args.type !== undefined) addTypeWords(query, args.type);
  if (args.status !== undefined) query.add('status = ?', args.status);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null || match[1] !== kind) return 'cursor is not a next_cursor from this tool with this date';
    query.add(`(${column} < ? OR (${column} = ? AND id < ?))`, match[2], match[2], Number(match[3]));
  }
  return query;
}

export async function newBusinessLicenses(db: D1Database, args: NewBusinessLicensesArgs): Promise<CallToolResult> {
  const kind = args.date ?? 'issued';
  const column = COLUMNS[kind];
  const limit = args.limit ?? 25;
  const query = filters(args, kind, column);
  if (typeof query === 'string') return errorResult(query);
  try {
    const { results } = await db
      .prepare(
        `SELECT *, ${column} AS sort_date FROM business_licenses WHERE ${query.where.join(' AND ')}
        ORDER BY ${column} DESC, id DESC LIMIT ?`,
      )
      .bind(...query.values, limit + 1)
      .all<DatedRow>();
    const page = results.slice(0, limit);
    const contacts = await businessLicenseContacts(db, page);
    const last = page[page.length - 1];
    return jsonResult({
      licenses: page.map((row) => ({
        first_seen_at: row.first_seen_at,
        changed_at: row.changed_at,
        ...toBusinessLicense(row, contacts),
      })),
      ...(await sourceStatus(db, whenEmpty(page, sourcesOf('business_licenses')))),
      next_cursor: results.length > limit ? `${kind}|${last.sort_date}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('new_business_licenses', error);
  }
}
