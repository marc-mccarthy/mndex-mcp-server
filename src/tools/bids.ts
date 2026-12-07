import { agencyId } from '../ingest/normalize.js';
import { likePattern } from './result.js';
import { sourceRef } from './sources.js';

type SolicitationType = 'bid' | 'rfp' | 'rfq' | 'rfi' | 'loi' | 'other';

export interface BidFilterArgs {
  agency?: string;
  county_fips?: string;
  city?: string;
  category?: string;
  type?: SolicitationType;
  keyword?: string;
  limit?: number;
  cursor?: string;
}

export const DATE_OR_TIME = '^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}:\\d{2}Z)?$';

export const BID_FILTER_PROPERTIES = {
  agency: { type: 'string', minLength: 1, maxLength: 200, description: 'Agency name, e.g. "Anoka County" or "City of Bloomington".' },
  county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code of the work, e.g. 27053 for Hennepin.' },
  city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the work, exact name, e.g. "Blaine".' },
  category: { type: 'string', minLength: 1, maxLength: 200, description: 'Words in the category the agency gives.' },
  type: { type: 'string', enum: ['bid', 'rfp', 'rfq', 'rfi', 'loi', 'other'], description: 'Solicitation type.' },
  keyword: { type: 'string', minLength: 1, maxLength: 200, description: 'Words in the title or description.' },
  limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Bids per page.' },
  cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
} as const;

export interface BidRow {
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

class Query {
  readonly where: string[] = ['removed_at IS NULL'];
  readonly values: unknown[] = [];

  add(clause: string, ...params: unknown[]): void {
    this.where.push(clause);
    this.values.push(...params);
  }
}

export function bidFilters(args: BidFilterArgs): Query {
  const query = new Query();
  if (args.agency !== undefined) query.add('agency_id = ?', agencyId(args.agency));
  if (args.county_fips !== undefined) query.add('county_fips = ?', args.county_fips);
  if (args.city !== undefined) query.add('city_name = ? COLLATE NOCASE', args.city);
  if (args.category !== undefined) query.add("category LIKE ? ESCAPE '\\'", likePattern(args.category));
  if (args.type !== undefined) query.add('solicitation_type = ?', args.type);
  if (args.keyword !== undefined) {
    const pattern = likePattern(args.keyword);
    query.add("(title LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  return query;
}

export function toBid(row: BidRow) {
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
