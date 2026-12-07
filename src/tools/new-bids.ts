import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { agencyId } from '../ingest/normalize.js';
import { errorMessage, errorResult, jsonResult, likePattern } from './result.js';
import { sourceRef } from './sources.js';

export interface NewBidsArgs {
  since: string;
  agency?: string;
  county_fips?: string;
  city?: string;
  category?: string;
  type?: 'bid' | 'rfp' | 'rfq' | 'rfi' | 'loi' | 'other';
  keyword?: string;
  limit?: number;
  cursor?: string;
}

export const newBidsInput = fromJsonSchema<NewBidsArgs>({
  type: 'object',
  properties: {
    since: {
      type: 'string',
      pattern: '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}Z)?$',
      description: 'List bids MNdex first saw on or after this date (YYYY-MM-DD) or UTC time (YYYY-MM-DDTHH:MM:SSZ).',
    },
    agency: { type: 'string', minLength: 1, maxLength: 200, description: 'Agency name, e.g. "Anoka County" or "City of Bloomington".' },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code of the work, e.g. 27053 for Hennepin.' },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the work, exact name, e.g. "Blaine".' },
    category: { type: 'string', minLength: 1, maxLength: 200, description: 'Words in the category the agency gives.' },
    type: { type: 'string', enum: ['bid', 'rfp', 'rfq', 'rfi', 'loi', 'other'], description: 'Solicitation type.' },
    keyword: { type: 'string', minLength: 1, maxLength: 200, description: 'Words in the title or description.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Bids per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  required: ['since'],
  additionalProperties: false,
});

interface BidRow {
  id: number;
  source_id: string;
  source_record_id: string;
  fetched_at: string;
  source_as_of: string | null;
  first_seen_at: string;
  changed_at: string;
  agency_id: string | null;
  department: string | null;
  title: string;
  description: string | null;
  solicitation_type: string | null;
  category: string | null;
  agency_number: string | null;
  questcdn_id: string | null;
  state_project_number: string | null;
  status: string;
  status_raw: string | null;
  posted_at: string | null;
  due_at: string | null;
  due_text: string | null;
  prebid_at: string | null;
  city_name: string | null;
  county_fips: string | null;
  estimate_cents: number | null;
  contact: string | null;
  detail_url: string | null;
  documents: string | null;
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\|(\d+)$/;

function filters(args: NewBidsArgs): { where: string[]; values: unknown[] } {
  const where = ['removed_at IS NULL', 'first_seen_at >= ?'];
  const values: unknown[] = [args.since];
  const add = (clause: string, ...params: unknown[]) => {
    where.push(clause);
    values.push(...params);
  };
  if (args.agency !== undefined) add('agency_id = ?', agencyId(args.agency));
  if (args.county_fips !== undefined) add('county_fips = ?', args.county_fips);
  if (args.city !== undefined) add('city_name = ? COLLATE NOCASE', args.city);
  if (args.category !== undefined) add("category LIKE ? ESCAPE '\\'", likePattern(args.category));
  if (args.type !== undefined) add('solicitation_type = ?', args.type);
  if (args.keyword !== undefined) {
    const pattern = likePattern(args.keyword);
    add("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  return { where, values };
}

function toBid(row: BidRow) {
  return {
    title: row.title,
    agency_id: row.agency_id,
    department: row.department,
    solicitation_type: row.solicitation_type,
    category: row.category,
    status: row.status,
    status_raw: row.status_raw,
    posted_at: row.posted_at,
    due_at: row.due_at,
    due_text: row.due_text,
    prebid_at: row.prebid_at,
    agency_number: row.agency_number,
    questcdn_id: row.questcdn_id,
    state_project_number: row.state_project_number,
    city_name: row.city_name,
    county_fips: row.county_fips,
    estimate_dollars: row.estimate_cents === null ? null : row.estimate_cents / 100,
    contact: row.contact,
    description: row.description,
    documents: row.documents === null ? [] : JSON.parse(row.documents),
    first_seen_at: row.first_seen_at,
    changed_at: row.changed_at,
    source: sourceRef(row.source_id, row.detail_url, row.source_as_of ?? row.fetched_at),
  };
}

export async function newBids(db: D1Database, args: NewBidsArgs): Promise<CallToolResult> {
  const limit = args.limit ?? 25;
  const { where, values } = filters(args);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return errorResult('cursor is not a next_cursor from this tool');
    where.push('(first_seen_at < ? OR (first_seen_at = ? AND id < ?))');
    values.push(match[1], match[1], Number(match[2]));
  }
  try {
    const { results } = await db
      .prepare(`SELECT * FROM opportunities WHERE ${where.join(' AND ')} ORDER BY first_seen_at DESC, id DESC LIMIT ?`)
      .bind(...values, limit + 1)
      .all<BidRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = results.length > limit ? `${last.first_seen_at}|${last.id}` : null;
    return jsonResult({ bids: page.map(toBid), next_cursor: nextCursor });
  } catch (error) {
    return errorResult(`new_bids failed: ${errorMessage(error)}`);
  }
}
