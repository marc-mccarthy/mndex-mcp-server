import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeAddress, normalizeName } from '../ingest/normalize.js';
import { addTypeWords, type BusinessLicenseRow, businessLicenseContacts, toBusinessLicense } from './business-licenses.js';
import { errorResult, failureResult, jsonResult, Query, samePlace, startsWithWords, wordPrefix } from './result.js';
import { sourceStatus, sourcesOf, whenEmpty } from './sources.js';

type Category = 'liquor' | 'rental' | 'food' | 'tobacco' | 'trade_card' | 'health_facility' | 'other';
type Status = 'active' | 'pending' | 'inactive' | 'expired' | 'cancelled' | 'other';

export interface SearchBusinessLicensesArgs {
  name?: string;
  license_number?: string;
  address?: string;
  city?: string;
  state_pin?: string;
  county_fips?: string;
  category?: Category;
  type?: string;
  status?: Status;
  limit?: number;
  cursor?: string;
}

export const searchBusinessLicensesInput = fromJsonSchema<SearchBusinessLicensesArgs>({
  type: 'object',
  properties: {
    name: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description:
        'Licensee, DBA or published contact (owner, officer, applicant, card holder) name. Matches the whole name or its first words; matches are possible matches.',
    },
    license_number: {
      type: 'string',
      minLength: 1,
      maxLength: 50,
      description: 'License number as the source publishes it; case is ignored.',
    },
    address: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Street address without unit or city, e.g. "100 Example Ave S"; needs city.',
    },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the license, e.g. "Shakopee".' },
    state_pin: {
      type: 'string',
      pattern: '^27[0-9]{3}-[^\\s]+$',
      maxLength: 40,
      description: 'Statewide parcel id: county FIPS, a dash and the county PIN, e.g. "27053-1511922120055".',
    },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code, e.g. 27139 for Scott.' },
    category: {
      type: 'string',
      enum: ['liquor', 'rental', 'food', 'tobacco', 'trade_card', 'health_facility', 'other'],
      description: 'License category.',
    },
    type: { type: 'string', minLength: 1, maxLength: 100, description: 'Words in the license type or subtype, e.g. "on sale".' },
    status: { type: 'string', enum: ['active', 'pending', 'inactive', 'expired', 'cancelled', 'other'], description: 'License status.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Licenses per page.' },
    cursor: { type: 'string', maxLength: 50, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

const NOTICE =
  'Licenses matched by name or address are possible matches, not proof of the same person or business; units are dropped from addresses.';
const CURSOR = /^([01])\|(\d+)$/;
// Active licenses first, then in load order.
const INACTIVE = "(status <> 'active')";

interface MatchRow extends BusinessLicenseRow {
  matched_by: string | null;
  inactive: number;
}

export interface Search {
  query: Query;
  matchedBy: string;
  matchValues: unknown[];
}

function refusal(args: SearchBusinessLicensesArgs): string | null {
  const filters = [
    args.name,
    args.license_number,
    args.address,
    args.city,
    args.state_pin,
    args.county_fips,
    args.category,
    args.type,
    args.status,
  ];
  if (filters.every((value) => value === undefined)) {
    return 'give at least one of name, license_number, address with city, city, state_pin, county_fips, category, type or status';
  }
  if (args.address !== undefined && args.city === undefined) return 'address needs city';
  return null;
}

export function nameSearch(query: Query, norm: string): Omit<Search, 'query'> {
  const words = wordPrefix(norm);
  const name = startsWithWords('name_norm');
  const dba = startsWithWords('dba_name_norm');
  const contact = `id IN (SELECT business_license_id FROM license_contacts WHERE ${startsWithWords('name_norm')})`;
  query.add(`(${name} OR ${dba} OR ${contact})`, ...words, ...words, ...words);
  return { matchedBy: `CASE WHEN ${name} THEN 'name' WHEN ${dba} THEN 'dba' ELSE 'contact' END`, matchValues: [...words, ...words] };
}

function search(args: SearchBusinessLicensesArgs): Search | string {
  const query = new Query();
  let found: Omit<Search, 'query'> = { matchedBy: 'NULL', matchValues: [] };
  if (args.name !== undefined) {
    const norm = normalizeName(args.name);
    if (norm === null) return 'name has no letters or digits';
    found = nameSearch(query, norm);
  }
  if (args.license_number !== undefined) query.add('license_number = ? COLLATE NOCASE', args.license_number.trim());
  if (args.address !== undefined) {
    const addressNorm = normalizeAddress(args.address, args.city as string);
    if (addressNorm === null) return 'address or city has no letters or digits';
    query.add('address_norm = ?', addressNorm);
  } else if (args.city !== undefined) {
    const place = samePlace('city_name', 'city', args.city);
    if (typeof place === 'string') return place;
    query.add(...place);
  }
  if (args.state_pin !== undefined) query.add('state_pin = ?', args.state_pin);
  if (args.county_fips !== undefined) query.add('county_fips = ?', args.county_fips);
  if (args.category !== undefined) query.add('category = ?', args.category);
  if (args.type !== undefined) addTypeWords(query, args.type);
  if (args.status !== undefined) query.add('status = ?', args.status);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return 'cursor is not a next_cursor from this tool';
    const inactive = Number(match[1]);
    query.add(`(${INACTIVE} > ? OR (${INACTIVE} = ? AND id > ?))`, inactive, inactive, Number(match[2]));
  }
  return { query, ...found };
}

export async function searchBusinessLicenses(db: D1Database, args: SearchBusinessLicensesArgs): Promise<CallToolResult> {
  const refused = refusal(args);
  if (refused !== null) return errorResult(refused);
  const found = search(args);
  if (typeof found === 'string') return errorResult(found);
  const { query, matchedBy, matchValues } = found;
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(
        `SELECT *, ${matchedBy} AS matched_by, ${INACTIVE} AS inactive FROM business_licenses
        WHERE ${query.where.join(' AND ')} ORDER BY ${INACTIVE}, id LIMIT ?`,
      )
      .bind(...matchValues, ...query.values, limit + 1)
      .all<MatchRow>();
    const page = results.slice(0, limit);
    const contacts = await businessLicenseContacts(db, page);
    const last = page[page.length - 1];
    const possible = args.name !== undefined || args.address !== undefined;
    return jsonResult({
      ...(possible ? { notice: NOTICE } : {}),
      licenses: page.map((row) => ({
        ...(args.name === undefined ? {} : { matched_by: row.matched_by }),
        ...toBusinessLicense(row, contacts),
      })),
      ...(await sourceStatus(db, whenEmpty(page, sourcesOf('business_licenses')))),
      next_cursor: results.length > limit ? `${last.inactive}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('search_business_licenses', error);
  }
}
