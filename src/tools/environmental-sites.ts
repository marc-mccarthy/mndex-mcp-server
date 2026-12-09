import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeAddress, normalizeName } from '../ingest/normalize.js';
import { errorResult, failureResult, jsonResult, likePattern, Query, samePlace, startsWithWords, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

export interface EnvironmentalSitesArgs {
  name?: string;
  address?: string;
  city?: string;
  county?: string;
  state_pin?: string;
  program?: string;
  active?: boolean;
  limit?: number;
  cursor?: string;
}

export const environmentalSitesInput = fromJsonSchema<EnvironmentalSitesArgs>({
  type: 'object',
  properties: {
    name: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'Site or facility name. Matches the whole name or its first words; matches are possible matches.',
    },
    address: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Street address without unit or city, e.g. "100 Example Ave S"; needs city.',
    },
    city: { type: 'string', minLength: 1, maxLength: 100, description: 'City of the site, e.g. "Saint Paul".' },
    county: { type: 'string', minLength: 1, maxLength: 100, description: 'County name, e.g. "Hennepin" or "St. Louis".' },
    state_pin: {
      type: 'string',
      pattern: '^27[0-9]{3}-[^\\s]+$',
      maxLength: 40,
      description: 'Statewide parcel id: county FIPS, a dash and the county PIN, e.g. "27053-1511922120055".',
    },
    program: {
      type: 'string',
      minLength: 2,
      maxLength: 100,
      description: 'Words in a program or activity name, e.g. "Air Quality", "Stormwater", "Tanks", "Leak Site" or "Superfund".',
    },
    active: { type: 'boolean', description: 'true: only sites MPCA marks active; false: only inactive ones.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Sites per page.' },
    cursor: { type: 'string', maxLength: 1000, description: 'next_cursor from the previous page.' },
  },
  additionalProperties: false,
});

const NOTICE =
  'Sites matched by name or address are possible matches, not proof of the same business or property; units are dropped from addresses.';
const CURSOR = /^([01])\|([A-Z0-9 ]*)\|(\d+)$/;
// Active sites first, then by name; rows with no name sort first among their group.
const KEYS = ['(1 - active)', "COALESCE(name_norm, '')", 'id'];

export interface SiteRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  site_id: string;
  name: string | null;
  name_norm: string | null;
  active: number;
  address: string | null;
  city_name: string | null;
  county_name: string | null;
  zip: string | null;
  activity: string | null;
  activities: string | null;
  mpca_ids: string | null;
  program_codes: string | null;
  programs: string | null;
  industry: string | null;
  institutional_control: number;
  state_pin: string | null;
  lat: number | null;
  lon: number | null;
  detail_url: string | null;
}

const jsonList = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

function filters(args: EnvironmentalSitesArgs): Query | string {
  if (args.address !== undefined && args.city === undefined) return 'address needs city';
  const query = new Query();
  if (args.name !== undefined) {
    const norm = normalizeName(args.name);
    if (norm === null) return 'name has no letters or digits';
    query.add(startsWithWords('name_norm'), ...wordPrefix(norm));
  }
  if (args.address !== undefined) {
    const addressNorm = normalizeAddress(args.address, args.city as string);
    if (addressNorm === null) return 'address or city has no letters or digits';
    query.add('address_norm = ?', addressNorm);
  } else if (args.city !== undefined) {
    const place = samePlace('city_name', 'city', args.city);
    if (typeof place === 'string') return place;
    query.add(...place);
  }
  if (args.county !== undefined) {
    const place = samePlace('county_name', 'county', args.county.replace(/\s+county\s*$/i, ''));
    if (typeof place === 'string') return place;
    query.add(...place);
  }
  if (args.state_pin !== undefined) query.add('state_pin = ?', args.state_pin);
  if (args.program !== undefined) {
    const pattern = likePattern(args.program);
    query.add("(programs LIKE ? ESCAPE '\\' OR activities LIKE ? ESCAPE '\\')", pattern, pattern);
  }
  if (args.active !== undefined) query.add('active = ?', args.active ? 1 : 0);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return 'cursor is not a next_cursor from this tool';
    query.add(`(${KEYS.join(', ')}) > (?, ?, ?)`, Number(match[1]), match[2], Number(match[3]));
  }
  return query;
}

export function toSite(row: SiteRow) {
  return {
    site_id: row.site_id,
    name: row.name,
    active: row.active === 1,
    address: row.address,
    city_name: row.city_name,
    county_name: row.county_name,
    zip: row.zip,
    activity: row.activity,
    activities: jsonList(row.activities),
    programs: jsonList(row.programs),
    program_codes: jsonList(row.program_codes),
    mpca_ids: jsonList(row.mpca_ids),
    industry: row.industry,
    institutional_control: row.institutional_control === 1,
    state_pin: row.state_pin,
    lat: row.lat,
    lon: row.lon,
    source: sourceRef(row.source_id, row.detail_url, row.source_as_of ?? row.fetched_at),
  };
}

export async function environmentalSites(db: D1Database, args: EnvironmentalSitesArgs): Promise<CallToolResult> {
  const query = filters(args);
  if (typeof query === 'string') return errorResult(query);
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(`SELECT * FROM environmental_sites WHERE ${query.where.join(' AND ')} ORDER BY ${KEYS.join(', ')} LIMIT ?`)
      .bind(...query.values, limit + 1)
      .all<SiteRow>();
    const page = results.slice(0, limit);
    const last = page[page.length - 1];
    const possible = args.name !== undefined || args.address !== undefined;
    return jsonResult({
      ...(possible ? { notice: NOTICE } : {}),
      sites: page.map(toSite),
      ...(await sourceStatus(db, whenEmpty(page, sourcesOf('environmental_sites')))),
      next_cursor: results.length > limit ? `${1 - last.active}|${last.name_norm ?? ''}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('environmental_sites', error);
  }
}
