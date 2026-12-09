import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeAddress, normalizeName } from '../ingest/normalize.js';
import { type BusinessLicenseRow, businessLicenseContacts, toBusinessLicense } from './business-licenses.js';
import { dollars, errorResult, failureResult, jsonResult, Query, samePlace } from './result.js';
import { nameSearch, type Search } from './search-business-licenses.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

type Status = 'active' | 'pending' | 'inactive' | 'expired' | 'cancelled' | 'other';

export interface RentalLicensesArgs {
  owner?: string;
  address?: string;
  city?: string;
  state_pin?: string;
  county_fips?: string;
  min_units?: number;
  status?: Status;
  limit?: number;
  cursor?: string;
}

export const rentalLicensesInput = fromJsonSchema<RentalLicensesArgs>({
  type: 'object',
  properties: {
    owner: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description:
        'Licensee, DBA or published owner, applicant or manager name. Matches the whole name or its first words; matches are possible matches.',
    },
    address: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Street address without unit or city, e.g. "100 Example Ave S"; needs city.',
    },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the license, e.g. "Minneapolis".' },
    state_pin: {
      type: 'string',
      pattern: '^27[0-9]{3}-[^\\s]+$',
      maxLength: 40,
      description: 'Statewide parcel id: county FIPS, a dash and the county PIN, e.g. "27053-1511922120055".',
    },
    county_fips: { type: 'string', pattern: '^27\\d{3}$', description: 'Minnesota county FIPS code, e.g. 27053 for Hennepin.' },
    min_units: { type: 'integer', minimum: 1, maximum: 100000, description: 'Only licenses for at least this many units.' },
    status: { type: 'string', enum: ['active', 'pending', 'inactive', 'expired', 'cancelled', 'other'], description: 'License status.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Licenses per page.' },
    cursor: { type: 'string', maxLength: 50, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

const RENTAL_SOURCES = sourcesOf('business_licenses').filter((id) => id !== 'mngeo-health-facilities');
const NOTICE =
  'Licenses matched by name or address are possible matches, not proof of the same person or business; units are dropped from addresses.';
// Most units first, licenses with no unit count last; units DESC puts NULL last and can read the (category, units, id) index.
const CURSOR = /^(\d*)\|(\d+)$/;

interface RentalRow extends BusinessLicenseRow {
  matched_by: string | null;
}

interface ParcelRow {
  state_pin: string;
  owner_name: string | null;
  taxpayer_name: string | null;
  emv_total_cents: number | null;
  tax_year: number | null;
  num_units: number | null;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
}

function after(query: Query, cursor: string): string | null {
  const match = CURSOR.exec(cursor);
  if (match === null) return 'cursor is not a next_cursor from this tool';
  const id = Number(match[2]);
  if (match[1] === '') query.add('(units IS NULL AND id < ?)', id);
  else query.add('(units < ? OR (units = ? AND id < ?) OR units IS NULL)', Number(match[1]), Number(match[1]), id);
  return null;
}

function search(args: RentalLicensesArgs): Search | string {
  const query = new Query();
  query.add("category = 'rental'");
  let found: Omit<Search, 'query'> = { matchedBy: 'NULL', matchValues: [] };
  if (args.owner !== undefined) {
    const norm = normalizeName(args.owner);
    if (norm === null) return 'owner has no letters or digits';
    found = nameSearch(query, norm);
  }
  if (args.address !== undefined) {
    if (args.city === undefined) return 'address needs city';
    const addressNorm = normalizeAddress(args.address, args.city);
    if (addressNorm === null) return 'address or city has no letters or digits';
    query.add('address_norm = ?', addressNorm);
  } else if (args.city !== undefined) {
    const place = samePlace('city_name', 'city', args.city);
    if (typeof place === 'string') return place;
    query.add(...place);
  }
  if (args.state_pin !== undefined) query.add('state_pin = ?', args.state_pin);
  if (args.county_fips !== undefined) query.add('county_fips = ?', args.county_fips);
  if (args.min_units !== undefined) query.add('units >= ?', args.min_units);
  if (args.status !== undefined) query.add('status = ?', args.status);
  if (args.cursor !== undefined) {
    const refused = after(query, args.cursor);
    if (refused !== null) return refused;
  }
  return { query, ...found };
}

async function parcels(db: D1Database, rows: RentalRow[]): Promise<Map<string, ParcelRow>> {
  const pins = [...new Set(rows.map((row) => row.state_pin).filter((pin) => pin !== null))];
  if (pins.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT state_pin, owner_name, taxpayer_name, emv_total_cents, tax_year, num_units, source_id, source_as_of, fetched_at
        FROM parcels WHERE removed_at IS NULL AND state_pin IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(pins))
    .all<ParcelRow>();
  return new Map(results.map((row) => [row.state_pin, row]));
}

function toParcel(row: ParcelRow | undefined) {
  if (row === undefined) return null;
  return {
    owner_name: row.owner_name,
    taxpayer_name: row.taxpayer_name,
    market_value_dollars: dollars(row.emv_total_cents),
    tax_year: row.tax_year,
    units: row.num_units,
    source: sourceRef(row.source_id, null, row.source_as_of ?? row.fetched_at),
  };
}

export async function rentalLicenses(db: D1Database, args: RentalLicensesArgs): Promise<CallToolResult> {
  const found = search(args);
  if (typeof found === 'string') return errorResult(found);
  const { query, matchedBy, matchValues } = found;
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(
        `SELECT *, ${matchedBy} AS matched_by FROM business_licenses
        WHERE ${query.where.join(' AND ')} ORDER BY units DESC, id DESC LIMIT ?`,
      )
      .bind(...matchValues, ...query.values, limit + 1)
      .all<RentalRow>();
    const page = results.slice(0, limit);
    const [contacts, parcelsByPin] = await Promise.all([businessLicenseContacts(db, page), parcels(db, page)]);
    const last = page[page.length - 1];
    const possible = args.owner !== undefined || args.address !== undefined;
    return jsonResult({
      ...(possible ? { notice: NOTICE } : {}),
      licenses: page.map((row) => ({
        ...(args.owner === undefined ? {} : { matched_by: row.matched_by }),
        ...toBusinessLicense(row, contacts),
        parcel: row.state_pin === null ? null : toParcel(parcelsByPin.get(row.state_pin)),
      })),
      ...(await sourceStatus(db, whenEmpty(page, RENTAL_SOURCES))),
      next_cursor: results.length > limit ? `${last.units ?? ''}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('rental_licenses', error);
  }
}
