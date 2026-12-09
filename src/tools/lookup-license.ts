import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName, normalizePlace } from '../ingest/normalize.js';
import { type LicenseRow, licenseFields, licenseKey } from './licenses.js';
import { errorResult, failureResult, jsonResult, placeSql, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

export interface LookupLicenseArgs {
  license_number?: string;
  name?: string;
  license_type?: string;
  status?: 'issued' | 'expired' | 'terminated' | 'revoked' | 'suspended';
  city?: string;
  include_removed?: boolean;
  limit?: number;
  cursor?: string;
}

export const lookupLicenseInput = fromJsonSchema<LookupLicenseArgs>({
  type: 'object',
  properties: {
    license_number: { type: 'string', minLength: 1, maxLength: 50, description: 'DLI license number, e.g. "BC123456".' },
    name: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description:
        'Holder or DBA name. Matches the whole name or its first words ("Acme Builders" finds "Acme Builders of MN LLC"); matches are possible matches.',
    },
    license_type: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'License type, exact, e.g. "Residential Contractors" or "Electrical".',
    },
    status: { type: 'string', enum: ['issued', 'expired', 'terminated', 'revoked', 'suspended'], description: 'License status.' },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the holder\'s address, e.g. "St. Paul".' },
    include_removed: {
      type: 'boolean',
      default: false,
      description: 'Also list licenses dropped from the DLI export. A lookup by license number always includes them.',
    },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Licenses per page.' },
    cursor: { type: 'string', maxLength: 50, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

const NOTICE = 'Licenses matched by name are possible matches, not proof of the same person or business.';

interface MatchRow extends LicenseRow {
  matched_by: string;
}

interface Search {
  where: string[];
  values: unknown[];
  matchedBy: string;
}

function nameSearch(norm: string): Search {
  const words = (column: string) => `(${column} = ?1 OR (${column} >= ?2 AND ${column} < ?3))`;
  return {
    where: [`(${words('name_norm')} OR ${words('dba_name_norm')})`],
    values: wordPrefix(norm),
    matchedBy: `CASE WHEN ${words('name_norm')} THEN 'name' ELSE 'dba_name' END`,
  };
}

function search(args: LookupLicenseArgs, norm: string | null): Search {
  const found: Search =
    norm !== null
      ? nameSearch(norm)
      : args.license_number !== undefined
        ? { where: ['license_number = ?1'], values: [licenseKey(args.license_number)], matchedBy: "'license_number'" }
        : { where: [], values: [], matchedBy: "'filters'" };
  const add = (clause: string, value: unknown) => {
    found.values.push(value);
    found.where.push(clause.replace('?', `?${found.values.length}`));
  };
  if (args.license_type !== undefined) add('license_type = ? COLLATE NOCASE', args.license_type);
  if (args.status !== undefined) add('status = ?', args.status);
  if (args.city !== undefined) add(`${placeSql('city')} = ?`, normalizePlace(args.city));
  if (args.cursor !== undefined) add('license_number > ?', args.cursor);
  if (args.license_number === undefined && args.include_removed !== true) found.where.push('removed_at IS NULL');
  return found;
}

function toLicense(row: MatchRow) {
  return {
    matched_by: row.matched_by,
    ...licenseFields(row),
    source: sourceRef(row.source_id, null, row.source_as_of ?? row.fetched_at),
  };
}

function refusal(args: LookupLicenseArgs): string | null {
  if (args.license_number !== undefined && args.name !== undefined) return 'give license_number or name, not both';
  const filters = [args.license_number, args.name, args.license_type, args.status, args.city];
  if (filters.every((value) => value === undefined)) {
    return 'give license_number, or at least one of name, license_type, status or city';
  }
  if (args.city !== undefined && normalizePlace(args.city) === null) return 'city has no letters or digits';
  return null;
}

export async function lookupLicense(db: D1Database, args: LookupLicenseArgs): Promise<CallToolResult> {
  const refused = refusal(args);
  if (refused !== null) return errorResult(refused);
  const norm = args.name === undefined ? null : normalizeName(args.name);
  if (args.name !== undefined && norm === null) return errorResult('name has no letters or digits');
  const limit = args.limit ?? 25;
  const { where, values, matchedBy } = search(args, norm);
  try {
    const { results } = await db
      .prepare(
        `SELECT *, ${matchedBy} AS matched_by FROM licenses WHERE ${where.join(' AND ')}
        ORDER BY license_number LIMIT ?${values.length + 1}`,
      )
      .bind(...values, limit + 1)
      .all<MatchRow>();
    const page = results.slice(0, limit);
    const nextCursor = results.length > limit ? page[page.length - 1].license_number : null;
    return jsonResult({
      ...(norm === null ? {} : { notice: NOTICE }),
      licenses: page.map(toLicense),
      ...(await sourceStatus(db, whenEmpty(page, sourcesOf('licenses')))),
      next_cursor: nextCursor,
    });
  } catch (error) {
    return failureResult('lookup_license', error);
  }
}
