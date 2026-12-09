import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeAddress } from '../ingest/normalize.js';
import { type BusinessLicenseRow, businessLicenseContacts, toBusinessLicense } from './business-licenses.js';
import { type SiteRow, toSite } from './environmental-sites.js';
import { type PermitRow, permitContacts, toPermit } from './permits.js';
import { dollars, errorResult, failureResult, jsonResult } from './result.js';
import { emptySectionSources, sourceRef, sourceStatus } from './sources.js';

export interface PropertyProfileArgs {
  state_pin?: string;
  address?: string;
  city?: string;
  limit?: number;
}

export const propertyProfileInput = fromJsonSchema<PropertyProfileArgs>({
  type: 'object',
  properties: {
    state_pin: {
      type: 'string',
      pattern: '^27[0-9]{3}-[^\\s]+$',
      maxLength: 40,
      description: 'Statewide parcel id: county FIPS, a dash and the county PIN, e.g. "27053-1511922120055".',
    },
    address: {
      type: 'string',
      minLength: 1,
      maxLength: 200,
      description: 'Street address without unit or city, e.g. "10390 Ranier Lane N".',
    },
    city: { type: 'string', minLength: 2, maxLength: 100, description: 'City of the address; needed with address.' },
    limit: { type: 'integer', minimum: 1, maximum: 25, default: 10, description: 'Most rows per section.' },
  },
  additionalProperties: false,
});

const NOTICE =
  'Rows matched by address are possible matches: units are dropped from addresses, so one address can cover several units, parcels or buildings. Rows matched by a state_pin you gave name that parcel; rows matched by the state_pin of a parcel found by address are possible matches too.';

interface Provenance {
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
}

interface ParcelRow extends Provenance {
  state_pin: string;
  county_pin: string;
  county_fips: string;
  county_name: string | null;
  city_name: string | null;
  address: string | null;
  address_norm: string | null;
  zip: string | null;
  owner_name: string | null;
  owner_more: string | null;
  owner_address: string | null;
  taxpayer_name: string | null;
  taxpayer_address: string | null;
  emv_land_cents: number | null;
  emv_bldg_cents: number | null;
  emv_total_cents: number | null;
  total_tax_cents: number | null;
  tax_year: number | null;
  homestead: string | null;
  use_class: string | null;
  dwell_type: string | null;
  year_built: number | null;
  fin_sq_ft: number | null;
  num_units: number | null;
  acres: number | null;
  legal: string | null;
  plat_name: string | null;
  lot: string | null;
  block: string | null;
  school_dst: string | null;
  lat: number | null;
  lon: number | null;
  removed_at: string | null;
}

interface SaleRow {
  state_pin: string;
  sale_date: string;
  sale_value_cents: number | null;
  source_id: string;
  source_as_of: string | null;
}

interface MatchedPermitRow extends PermitRow {
  by_pin: number;
}

interface MatchedLicenseRow extends BusinessLicenseRow {
  by_pin: number;
}

interface MatchedSiteRow extends SiteRow {
  by_pin: number;
}

interface InspectionRow extends Provenance {
  by_pin: number;
  facility_name: string | null;
  address: string | null;
  state_pin: string | null;
  inspection_type: string | null;
  inspected_on: string | null;
  result: string | null;
  score: number | null;
  violation_count: number;
}

const asOf = (row: Provenance) => row.source_as_of ?? row.fetched_at;
const inList = (column: string) => `${column} IN (SELECT value FROM json_each(?))`;
const matchedBy = (row: { by_pin: number }, pinMatch: string) => (row.by_pin === 1 ? pinMatch : 'address');

async function rows<T>(db: D1Database, sql: string, values: unknown[], limit: number): Promise<{ items: T[]; more: boolean }> {
  const { results } = await db
    .prepare(`${sql} LIMIT ?`)
    .bind(...values, limit + 1)
    .all<T>();
  return { items: results.slice(0, limit), more: results.length > limit };
}

function findParcels(db: D1Database, args: PropertyProfileArgs, addressNorm: string | null, limit: number) {
  const [column, value] = args.state_pin !== undefined ? ['state_pin', args.state_pin] : ['address_norm', addressNorm];
  return rows<ParcelRow>(db, `SELECT * FROM parcels WHERE ${column} = ? ORDER BY removed_at IS NOT NULL, state_pin`, [value], limit);
}

function toParcel(row: ParcelRow, matched: string, sales: SaleRow[]) {
  return {
    matched_by: matched,
    state_pin: row.state_pin,
    county_pin: row.county_pin,
    county_fips: row.county_fips,
    county_name: row.county_name,
    city_name: row.city_name,
    address: row.address,
    zip: row.zip,
    owner_name: row.owner_name,
    owner_more: row.owner_more,
    owner_address: row.owner_address,
    taxpayer_name: row.taxpayer_name,
    taxpayer_address: row.taxpayer_address,
    land_value_dollars: dollars(row.emv_land_cents),
    building_value_dollars: dollars(row.emv_bldg_cents),
    total_value_dollars: dollars(row.emv_total_cents),
    total_tax_dollars: dollars(row.total_tax_cents),
    tax_year: row.tax_year,
    homestead: row.homestead,
    use_class: row.use_class,
    dwell_type: row.dwell_type,
    year_built: row.year_built,
    finished_sq_ft: row.fin_sq_ft,
    units: row.num_units,
    acres: row.acres,
    legal: row.legal,
    plat_name: row.plat_name,
    lot: row.lot,
    block: row.block,
    school_district: row.school_dst,
    lat: row.lat,
    lon: row.lon,
    removed_at: row.removed_at,
    sales: sales
      .filter((sale) => sale.state_pin === row.state_pin)
      .map((sale) => ({
        sale_date: sale.sale_date,
        sale_dollars: dollars(sale.sale_value_cents),
        source: sourceRef(sale.source_id, null, sale.source_as_of ?? asOf(row)),
      })),
    source: sourceRef(row.source_id, null, asOf(row)),
  };
}

function toInspection(row: InspectionRow, pinMatch: string) {
  return {
    matched_by: matchedBy(row, pinMatch),
    facility_name: row.facility_name,
    address: row.address,
    state_pin: row.state_pin,
    inspection_type: row.inspection_type,
    inspected_on: row.inspected_on,
    result: row.result,
    score: row.score,
    violation_count: row.violation_count,
    source: sourceRef(row.source_id, null, asOf(row)),
  };
}

async function profile(db: D1Database, args: PropertyProfileArgs, addressNorm: string | null, limit: number) {
  const parcels = await findParcels(db, args, addressNorm, limit);
  const byPin = args.state_pin !== undefined;
  const pins = JSON.stringify(byPin ? [args.state_pin] : parcels.items.map((parcel) => parcel.state_pin));
  const addresses = new Set<string>(addressNorm === null ? [] : [addressNorm]);
  for (const parcel of parcels.items) if (parcel.address_norm !== null) addresses.add(parcel.address_norm);
  const addressList = JSON.stringify([...addresses]);
  const where = `removed_at IS NULL AND (${inList('state_pin')} OR ${inList('address_norm')})`;
  const [sales, permits, inspections, licenses, sites] = await Promise.all([
    db
      .prepare(`SELECT * FROM parcel_sales WHERE ${inList('state_pin')} ORDER BY sale_date DESC`)
      .bind(pins)
      .all<SaleRow>(),
    rows<MatchedPermitRow>(
      db,
      `SELECT *, ${inList('state_pin')} AS by_pin FROM permits WHERE ${where}
        ORDER BY COALESCE(issued_on, applied_on) DESC, id DESC`,
      [pins, pins, addressList],
      limit,
    ),
    rows<InspectionRow>(
      db,
      `SELECT *, ${inList('state_pin')} AS by_pin FROM inspections WHERE ${where} ORDER BY inspected_on DESC, id DESC`,
      [pins, pins, addressList],
      limit,
    ),
    rows<MatchedLicenseRow>(
      db,
      `SELECT *, ${inList('state_pin')} AS by_pin FROM business_licenses WHERE ${where}
        ORDER BY status <> 'active', COALESCE(issued_on, applied_on) DESC, id DESC`,
      [pins, pins, addressList],
      limit,
    ),
    rows<MatchedSiteRow>(
      db,
      `SELECT *, ${inList('state_pin')} AS by_pin FROM environmental_sites WHERE ${where} ORDER BY active DESC, name_norm, id`,
      [pins, pins, addressList],
      limit,
    ),
  ]);
  const [contacts, holders] = await Promise.all([permitContacts(db, permits.items), businessLicenseContacts(db, licenses.items)]);
  const pinMatch = byPin ? 'state_pin' : 'state_pin_of_possible_match';
  const status = await sourceStatus(
    db,
    emptySectionSources([
      [parcels, ['parcels']],
      [permits, ['permits']],
      [inspections, ['inspections']],
      [licenses, ['business_licenses']],
      [sites, ['environmental_sites']],
    ]),
  );
  return {
    notice: NOTICE,
    ...status,
    parcels: { items: parcels.items.map((row) => toParcel(row, byPin ? 'state_pin' : 'address', sales.results)), more: parcels.more },
    permits: {
      items: permits.items.map((row) => ({ matched_by: matchedBy(row, pinMatch), ...toPermit(row, contacts) })),
      more: permits.more,
    },
    inspections: { items: inspections.items.map((row) => toInspection(row, pinMatch)), more: inspections.more },
    business_licenses: {
      items: licenses.items.map((row) => ({ matched_by: matchedBy(row, pinMatch), ...toBusinessLicense(row, holders) })),
      more: licenses.more,
    },
    environmental_sites: {
      items: sites.items.map((row) => ({ matched_by: matchedBy(row, pinMatch), ...toSite(row) })),
      more: sites.more,
    },
  };
}

export async function propertyProfile(db: D1Database, args: PropertyProfileArgs): Promise<CallToolResult> {
  if (args.state_pin === undefined && args.address === undefined) return errorResult('give state_pin, or address with city');
  if (args.state_pin !== undefined && args.address !== undefined) return errorResult('give either state_pin or address, not both');
  if ((args.address === undefined) !== (args.city === undefined)) return errorResult('address and city go together');
  const addressNorm = args.address === undefined || args.city === undefined ? null : normalizeAddress(args.address, args.city);
  if (args.address !== undefined && addressNorm === null) return errorResult('address or city has no letters or digits');
  try {
    return jsonResult(await profile(db, args, addressNorm, args.limit ?? 10));
  } catch (error) {
    return failureResult('property_profile', error);
  }
}
