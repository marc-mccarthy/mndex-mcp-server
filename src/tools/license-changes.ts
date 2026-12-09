import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { DATE_OR_TIME } from './bids.js';
import { dateError, errorResult, failureResult, jsonResult, samePlace } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

type LicenseEvent = 'added' | 'status_changed' | 'expiry_changed' | 'enforcement_flagged' | 'removed';
type LicenseStatus = 'issued' | 'expired' | 'terminated' | 'revoked' | 'suspended';

export interface LicenseChangesArgs {
  since: string;
  event?: LicenseEvent;
  new_status?: LicenseStatus;
  license_type?: string;
  license_subtype?: string;
  city?: string;
  zip?: string;
  limit?: number;
  cursor?: string;
}

const STATUSES = ['issued', 'expired', 'terminated', 'revoked', 'suspended'];

export const licenseChangesInput = fromJsonSchema<LicenseChangesArgs>({
  type: 'object',
  properties: {
    since: {
      type: 'string',
      pattern: DATE_OR_TIME,
      description: 'List changes MNdex saw on or after this date (YYYY-MM-DD) or UTC time (YYYY-MM-DDTHH:MM:SSZ).',
    },
    event: {
      type: 'string',
      enum: ['added', 'status_changed', 'expiry_changed', 'enforcement_flagged', 'removed'],
      description:
        'Kind of change: a new license, a status change, a new expiry date, an enforcement flag set or cleared, or a license dropped from the source.',
    },
    new_status: {
      type: 'string',
      enum: STATUSES,
      description: 'Only status changes to this status, e.g. "expired" for lapsed licenses or "revoked".',
    },
    license_type: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'License type, exact, e.g. "Residential Contractors".',
    },
    license_subtype: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'License subtype, exact, e.g. "Residential Building Contractor".',
    },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the holder\'s address, e.g. "St. Paul".' },
    zip: { type: 'string', pattern: '^\\d{5}$', description: "Five-digit ZIP code of the holder's address." },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Changes per page.' },
    cursor: { type: 'string', maxLength: 100, description: 'next_cursor from the previous page.' },
  },
  required: ['since'],
  additionalProperties: false,
});

interface ChangeRow {
  event_id: number;
  event: string;
  old_value: string | null;
  new_value: string | null;
  observed_at: string;
  license_number: string;
  holder_kind: string;
  license_type: string | null;
  license_subtype: string | null;
  name: string | null;
  dba_name: string | null;
  city: string | null;
  zip: string | null;
  status: string;
  status_raw: string | null;
  expires_on: string | null;
  enforcement_action: number;
  removed_at: string | null;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
}

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z)\|(\d+)$/;

function filters(args: LicenseChangesArgs): { where: string[]; values: unknown[] } | string {
  const where = ['e.observed_at >= ?'];
  const values: unknown[] = [args.since];
  const add = (clause: string, ...params: unknown[]) => {
    where.push(clause);
    values.push(...params);
  };
  if (args.event !== undefined) add('e.event = ?', args.event);
  if (args.new_status !== undefined) add("e.event = 'status_changed' AND e.new_value = ?", args.new_status);
  if (args.license_type !== undefined) add('l.license_type = ? COLLATE NOCASE', args.license_type);
  if (args.license_subtype !== undefined) add('l.license_subtype = ? COLLATE NOCASE', args.license_subtype);
  if (args.city !== undefined) {
    const place = samePlace('l.city', 'city', args.city);
    if (typeof place === 'string') return place;
    add(...place);
  }
  if (args.zip !== undefined) add('substr(l.zip, 1, 5) = ?', args.zip);
  return { where, values };
}

function toChange(row: ChangeRow) {
  return {
    event: row.event,
    old_value: row.old_value,
    new_value: row.new_value,
    observed_at: row.observed_at,
    license: {
      license_number: row.license_number,
      holder_kind: row.holder_kind,
      name: row.name,
      dba_name: row.dba_name,
      license_type: row.license_type,
      license_subtype: row.license_subtype,
      city: row.city,
      zip: row.zip,
      status: row.status,
      status_raw: row.status_raw,
      expires_on: row.expires_on,
      enforcement_action: row.enforcement_action === 1,
      removed_at: row.removed_at,
    },
    source: sourceRef(row.source_id, null, row.source_as_of ?? row.fetched_at),
  };
}

export async function licenseChanges(db: D1Database, args: LicenseChangesArgs): Promise<CallToolResult> {
  const badDate = dateError({ since: args.since });
  if (badDate !== null) return errorResult(badDate);
  const limit = args.limit ?? 25;
  const found = filters(args);
  if (typeof found === 'string') return errorResult(found);
  const { where, values } = found;
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return errorResult('cursor is not a next_cursor from this tool');
    where.push('(e.observed_at < ? OR (e.observed_at = ? AND e.id < ?))');
    values.push(match[1], match[1], Number(match[2]));
  }
  try {
    const { results } = await db
      .prepare(
        `SELECT e.id AS event_id, e.event, e.old_value, e.new_value, e.observed_at, l.license_number, l.holder_kind,
          l.license_type, l.license_subtype, l.name, l.dba_name, l.city, l.zip, l.status, l.status_raw, l.expires_on,
          l.enforcement_action, l.removed_at, l.source_id, l.source_as_of, l.fetched_at
        FROM license_events e JOIN licenses l ON l.license_number = e.license_number
        WHERE ${where.join(' AND ')} ORDER BY e.observed_at DESC, e.id DESC LIMIT ?`,
      )
      .bind(...values, limit + 1)
      .all<ChangeRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = results.length > limit ? `${last.observed_at}|${last.event_id}` : null;
    const status = await sourceStatus(db, whenEmpty(page, sourcesOf('licenses')));
    return jsonResult({ changes: page.map(toChange), ...status, next_cursor: nextCursor });
  } catch (error) {
    return failureResult('license_changes', error);
  }
}
