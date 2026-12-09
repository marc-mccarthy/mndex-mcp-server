import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeAddress, normalizeName } from '../ingest/normalize.js';
import { dateError, errorResult, failureResult, jsonResult, Query, startsWithWords, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

export interface InspectionHistoryArgs {
  name?: string;
  license_ref?: string;
  address?: string;
  city?: string;
  state_pin?: string;
  since?: string;
  limit?: number;
  cursor?: string;
}

export const inspectionHistoryInput = fromJsonSchema<InspectionHistoryArgs>({
  type: 'object',
  properties: {
    name: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description:
        'Facility or licensee name. Matches the whole name or its first words ("Example Grill" finds "Example Grill LLC"); matches are possible matches.',
    },
    license_ref: { type: 'string', minLength: 1, maxLength: 50, description: 'City food license number, exact, e.g. "LIC421762".' },
    address: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Street address without unit or city, e.g. "100 Example Ave S".',
    },
    city: { type: 'string', minLength: 2, maxLength: 100, description: 'City of the address; needed with address.' },
    state_pin: {
      type: 'string',
      pattern: '^27[0-9]{3}-[^\\s]+$',
      maxLength: 40,
      description: 'Statewide parcel id: county FIPS, a dash and the county PIN, e.g. "27053-1511922120055".',
    },
    since: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Only inspections on or after this date (YYYY-MM-DD).' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Inspections per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

const NOTICE =
  'Inspections matched by name or address are possible matches: one name can belong to several businesses, and units are dropped from addresses.';
const CURSOR = /^(\d{4}-\d{2}-\d{2})?\|(\d+)$/;
// Undated inspections sort last.
const DATE_KEY = "COALESCE(inspected_on, '')";

interface InspectionRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  facility_name: string | null;
  facility_license_ref: string | null;
  address: string | null;
  state_pin: string | null;
  inspection_type: string | null;
  inspected_on: string | null;
  result: string | null;
  score: number | null;
  violation_count: number;
}

interface ViolationRow {
  inspection_id: number;
  code_item: string | null;
  code_text: string | null;
  priority: string | null;
  points: number | null;
  status: string | null;
  comments: string | null;
}

function refusal(args: InspectionHistoryArgs): string | null {
  if ([args.name, args.license_ref, args.address, args.state_pin].every((value) => value === undefined)) {
    return 'give at least one of name, license_ref, address or state_pin';
  }
  if ((args.address === undefined) !== (args.city === undefined)) return 'address and city go together';
  return dateError({ since: args.since });
}

function filters(args: InspectionHistoryArgs): Query | string {
  const query = new Query();
  if (args.name !== undefined) {
    const norm = normalizeName(args.name);
    if (norm === null) return 'name has no letters or digits';
    query.add(startsWithWords('facility_name_norm'), ...wordPrefix(norm));
  }
  if (args.address !== undefined) {
    const addressNorm = normalizeAddress(args.address, args.city as string);
    if (addressNorm === null) return 'address or city has no letters or digits';
    query.add('address_norm = ?', addressNorm);
  }
  if (args.license_ref !== undefined) query.add('facility_license_ref = ? COLLATE NOCASE', args.license_ref.trim());
  if (args.state_pin !== undefined) query.add('state_pin = ?', args.state_pin);
  if (args.since !== undefined) query.add('inspected_on >= ?', args.since);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return 'cursor is not a next_cursor from this tool';
    const date = match[1] ?? '';
    query.add(`(${DATE_KEY} < ? OR (${DATE_KEY} = ? AND id < ?))`, date, date, Number(match[2]));
  }
  return query;
}

async function violations(db: D1Database, inspections: InspectionRow[]): Promise<ViolationRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM inspection_violations WHERE inspection_id IN (SELECT value FROM json_each(?)) ORDER BY id')
    .bind(JSON.stringify(inspections.map((inspection) => inspection.id)))
    .all<ViolationRow>();
  return results;
}

function toInspection(row: InspectionRow, found: ViolationRow[]) {
  return {
    facility_name: row.facility_name,
    facility_license_ref: row.facility_license_ref,
    address: row.address,
    state_pin: row.state_pin,
    inspection_type: row.inspection_type,
    inspected_on: row.inspected_on,
    result: row.result,
    score: row.score,
    violation_count: row.violation_count,
    violations: found
      .filter((violation) => violation.inspection_id === row.id)
      .map(({ code_item, code_text, priority, points, status, comments }) => ({
        code_item,
        code_text,
        priority,
        points,
        status,
        comments,
      })),
    source: sourceRef(row.source_id, null, row.source_as_of ?? row.fetched_at),
  };
}

export async function inspectionHistory(db: D1Database, args: InspectionHistoryArgs): Promise<CallToolResult> {
  const refused = refusal(args);
  if (refused !== null) return errorResult(refused);
  const query = filters(args);
  if (typeof query === 'string') return errorResult(query);
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(`SELECT * FROM inspections WHERE ${query.where.join(' AND ')} ORDER BY ${DATE_KEY} DESC, id DESC LIMIT ?`)
      .bind(...query.values, limit + 1)
      .all<InspectionRow>();
    const page = results.slice(0, limit);
    const found = await violations(db, page);
    const last = page[page.length - 1];
    const nextCursor = results.length > limit ? `${last.inspected_on ?? ''}|${last.id}` : null;
    const notice = args.name === undefined && args.address === undefined ? {} : { notice: NOTICE };
    const status = await sourceStatus(db, whenEmpty(page, sourcesOf('inspections')));
    return jsonResult({ ...notice, inspections: page.map((row) => toInspection(row, found)), ...status, next_cursor: nextCursor });
  } catch (error) {
    return failureResult('inspection_history', error);
  }
}
