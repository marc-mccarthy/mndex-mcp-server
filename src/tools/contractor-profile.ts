import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName } from '../ingest/normalize.js';
import { errorMessage, errorResult, jsonResult } from './result.js';
import { sourceRef } from './sources.js';

export interface ContractorProfileArgs {
  license_number?: string;
  name?: string;
  limit?: number;
}

export const contractorProfileInput = fromJsonSchema<ContractorProfileArgs>({
  type: 'object',
  properties: {
    license_number: { type: 'string', minLength: 1, maxLength: 50, description: 'DLI license number, exact, e.g. "BC123456".' },
    name: { type: 'string', minLength: 2, maxLength: 200, description: 'Contractor or business name; matches are possible matches.' },
    limit: { type: 'integer', minimum: 1, maximum: 25, default: 10, description: 'Most rows per section.' },
  },
  additionalProperties: false,
});

const NOTICE =
  'Rows matched by name, and permits matched by the license number of a license found by name, are possible matches, not proof of the same contractor. Rows matched by a license number you gave name that license.';

interface Provenance {
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
}

interface LicenseRow extends Provenance {
  license_number: string;
  holder_kind: string;
  license_type: string | null;
  license_subtype: string | null;
  name: string | null;
  dba_name: string | null;
  name_norm: string | null;
  dba_name_norm: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  zip: string | null;
  phone: string | null;
  email: string | null;
  status: string;
  status_raw: string | null;
  original_date: string | null;
  expires_on: string | null;
  enforcement_action: number;
  renewal_in_progress: number;
  removed_at: string | null;
}

interface EventRow {
  license_number: string;
  event: string;
  old_value: string | null;
  new_value: string | null;
  observed_at: string;
}

interface PermitRow extends Provenance {
  by_license: number;
  permit_number: string;
  agency_id: string | null;
  city_name: string | null;
  permit_type: string | null;
  sub_type: string | null;
  work_type: string | null;
  description: string | null;
  status: string;
  applied_on: string | null;
  issued_on: string | null;
  address: string | null;
  state_pin: string | null;
  valuation_cents: number | null;
  contractor_name: string | null;
  contractor_license_number: string | null;
  detail_url: string | null;
}

interface AwardRow extends Provenance {
  agency_id: string | null;
  title: string | null;
  contract_number: string | null;
  state_project_number: string | null;
  awardee_name: string | null;
  award_cents: number | null;
  awarded_on: string | null;
  bid_opened_on: string | null;
}

interface BidRow extends Provenance {
  bidder_name: string;
  rank: number | null;
  bid_cents: number | null;
  agency_id: string | null;
  title: string | null;
  bid_on: string | null;
  detail_url: string | null;
}

const dollars = (cents: number | null) => (cents === null ? null : cents / 100);
const asOf = (row: Provenance) => row.source_as_of ?? row.fetched_at;
const inList = (column: string) => `${column} IN (SELECT value FROM json_each(?))`;

async function rows<T>(db: D1Database, sql: string, values: unknown[], limit: number): Promise<{ items: T[]; more: boolean }> {
  const { results } = await db
    .prepare(`${sql} LIMIT ?`)
    .bind(...values, limit + 1)
    .all<T>();
  return { items: results.slice(0, limit), more: results.length > limit };
}

function findLicenses(db: D1Database, args: ContractorProfileArgs, norm: string | null, limit: number) {
  if (args.license_number !== undefined) {
    return rows<LicenseRow>(db, 'SELECT * FROM licenses WHERE license_number = ?', [args.license_number], limit);
  }
  return rows<LicenseRow>(
    db,
    `SELECT * FROM licenses WHERE name_norm = ?1 OR dba_name_norm = ?1
      ORDER BY removed_at IS NOT NULL, status <> 'issued', license_number`,
    [norm],
    limit,
  );
}

function toLicense(row: LicenseRow, matchedBy: string, events: EventRow[]) {
  return {
    matched_by: matchedBy,
    license_number: row.license_number,
    holder_kind: row.holder_kind,
    name: row.name,
    dba_name: row.dba_name,
    license_type: row.license_type,
    license_subtype: row.license_subtype,
    address: row.address,
    city: row.city,
    state: row.state,
    zip: row.zip,
    phone: row.phone,
    email: row.email,
    status: row.status,
    status_raw: row.status_raw,
    original_date: row.original_date,
    expires_on: row.expires_on,
    enforcement_action: row.enforcement_action === 1,
    renewal_in_progress: row.renewal_in_progress === 1,
    removed_at: row.removed_at,
    history: events
      .filter((event) => event.license_number === row.license_number)
      .map(({ event, old_value, new_value, observed_at }) => ({ event, old_value, new_value, observed_at })),
    source: sourceRef(row.source_id, null, asOf(row)),
  };
}

function toPermit(row: PermitRow, licenseMatch: string) {
  return {
    matched_by: row.by_license === 1 ? licenseMatch : 'name',
    permit_number: row.permit_number,
    agency_id: row.agency_id,
    city_name: row.city_name,
    permit_type: row.permit_type,
    sub_type: row.sub_type,
    work_type: row.work_type,
    description: row.description,
    status: row.status,
    applied_on: row.applied_on,
    issued_on: row.issued_on,
    address: row.address,
    state_pin: row.state_pin,
    valuation_dollars: dollars(row.valuation_cents),
    contractor_name: row.contractor_name,
    contractor_license_number: row.contractor_license_number,
    source: sourceRef(row.source_id, row.detail_url, asOf(row)),
  };
}

function toAward(row: AwardRow) {
  return {
    matched_by: 'name',
    agency_id: row.agency_id,
    title: row.title,
    contract_number: row.contract_number,
    state_project_number: row.state_project_number,
    awardee_name: row.awardee_name,
    award_dollars: dollars(row.award_cents),
    awarded_on: row.awarded_on,
    bid_opened_on: row.bid_opened_on,
    source: sourceRef(row.source_id, null, asOf(row)),
  };
}

function toBid(row: BidRow) {
  return {
    matched_by: 'name',
    bidder_name: row.bidder_name,
    rank: row.rank,
    bid_dollars: dollars(row.bid_cents),
    agency_id: row.agency_id,
    title: row.title,
    bid_on: row.bid_on,
    source: sourceRef(row.source_id, row.detail_url, asOf(row)),
  };
}

async function profile(db: D1Database, args: ContractorProfileArgs, norm: string | null, limit: number) {
  const licenses = await findLicenses(db, args, norm, limit);
  const numbers = JSON.stringify(
    args.license_number !== undefined ? [args.license_number] : licenses.items.map((license) => license.license_number),
  );
  const names = new Set<string>(norm === null ? [] : [norm]);
  if (args.license_number !== undefined) {
    for (const license of licenses.items) {
      if (license.name_norm !== null) names.add(license.name_norm);
      if (license.dba_name_norm !== null) names.add(license.dba_name_norm);
    }
  }
  const nameList = JSON.stringify([...names]);
  const [events, permits, awards, bids] = await Promise.all([
    db
      .prepare(`SELECT * FROM license_events WHERE ${inList('license_number')} ORDER BY observed_at DESC, id DESC`)
      .bind(numbers)
      .all<EventRow>(),
    rows<PermitRow>(
      db,
      `SELECT *, (${inList('contractor_license_number')}
          OR id IN (SELECT permit_id FROM permit_contacts WHERE ${inList('license_number')})) AS by_license
        FROM permits WHERE removed_at IS NULL AND (${inList('contractor_license_number')}
          OR id IN (SELECT permit_id FROM permit_contacts WHERE ${inList('license_number')})
          OR ${inList('contractor_name_norm')})
        ORDER BY COALESCE(issued_on, applied_on) DESC, id DESC`,
      [numbers, numbers, numbers, numbers, nameList],
      limit,
    ),
    rows<AwardRow>(
      db,
      `SELECT * FROM contract_awards WHERE removed_at IS NULL AND ${inList('awardee_name_norm')}
        ORDER BY COALESCE(awarded_on, bid_opened_on) DESC, id DESC`,
      [nameList],
      limit,
    ),
    rows<BidRow>(
      db,
      `SELECT b.bidder_name, b.rank, b.bid_cents, COALESCE(a.agency_id, o.agency_id) AS agency_id,
          COALESCE(a.title, o.title) AS title, COALESCE(a.bid_opened_on, a.awarded_on, o.due_at) AS bid_on,
          o.detail_url, COALESCE(a.source_id, o.source_id) AS source_id,
          COALESCE(a.source_as_of, o.source_as_of) AS source_as_of, COALESCE(a.fetched_at, o.fetched_at) AS fetched_at
        FROM award_bidders b LEFT JOIN contract_awards a ON a.id = b.award_id
          LEFT JOIN opportunities o ON o.id = b.opportunity_id
        WHERE ${inList('b.bidder_name_norm')} AND COALESCE(a.removed_at, o.removed_at) IS NULL
        ORDER BY bid_on DESC, b.id DESC`,
      [nameList],
      limit,
    ),
  ]);
  const byNumber = args.license_number !== undefined;
  const licenseMatch = byNumber ? 'license_number' : 'license_number_of_possible_match';
  return {
    notice: NOTICE,
    licenses: {
      items: licenses.items.map((row) => toLicense(row, byNumber ? 'license_number' : 'name', events.results)),
      more: licenses.more,
    },
    permits: { items: permits.items.map((row) => toPermit(row, licenseMatch)), more: permits.more },
    awards_won: { items: awards.items.map(toAward), more: awards.more },
    bids_placed: { items: bids.items.map(toBid), more: bids.more },
  };
}

export async function contractorProfile(db: D1Database, args: ContractorProfileArgs): Promise<CallToolResult> {
  if ((args.license_number === undefined) === (args.name === undefined)) {
    return errorResult('give either license_number or name, not both');
  }
  const norm = args.name === undefined ? null : normalizeName(args.name);
  if (args.name !== undefined && norm === null) return errorResult('name has no letters or digits');
  try {
    return jsonResult(await profile(db, args, norm, args.limit ?? 10));
  } catch (error) {
    return errorResult(`contractor_profile failed: ${errorMessage(error)}`);
  }
}
