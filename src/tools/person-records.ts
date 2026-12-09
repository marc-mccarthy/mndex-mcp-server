import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName } from '../ingest/normalize.js';
import { errorResult, failureResult, jsonResult, Query, startsWithWords, wordPrefix } from './result.js';
import { sourceRef, sourceStatus, sourcesOf, whenEmpty } from './sources.js';

const ROLES = [
  'parcel_owner',
  'parcel_taxpayer',
  'license_holder',
  'license_dba',
  'permit_owner',
  'permit_applicant',
  'permit_contractor',
  'awardee',
  'bidder',
  'facility',
  'business_licensee',
  'business_dba',
  'license_owner',
  'license_officer',
  'license_applicant',
  'card_holder',
  'facility_administrator',
  'contract_payee',
  'payment_payee',
  'environmental_site',
] as const;

export interface PersonRecordsArgs {
  name: string;
  role?: (typeof ROLES)[number];
  limit?: number;
  cursor?: string;
}

export const personRecordsInput = fromJsonSchema<PersonRecordsArgs>({
  type: 'object',
  properties: {
    name: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description:
        'Person or business name as records publish it, e.g. "Jane Sample" or "Sample Jane" for parcel owners. Matches the whole name or its first words; state contract and payment payees also with the last word first.',
    },
    role: { type: 'string', enum: [...ROLES], description: 'Only records where the name appears in this role.' },
    limit: { type: 'integer', minimum: 1, maximum: 100, default: 25, description: 'Matches per page.' },
    cursor: { type: 'string', maxLength: 300, description: 'next_cursor from the previous page.' },
  },
  required: ['name'],
  additionalProperties: false,
});

// people_index holds names from these record tables.
const PEOPLE_SOURCES = sourcesOf(
  'parcels',
  'licenses',
  'permits',
  'contract_awards',
  'inspections',
  'business_licenses',
  'payments',
  'environmental_sites',
);
const NOTICE =
  'These are possible matches on a published name, not proof of the same person or business. Only records with the same shared_key (a license number, parcel PIN, vendor id or business id) name the same license, parcel, vendor or business.';
const CURSOR = /^([A-Z0-9 ]+)\|(\d+)$/;
const IDS = 'IN (SELECT value FROM json_each(?))';
// SWIFT publishes a person payee as LAST FIRST, so payee rows also match the given name with its last word first.
const PAYEE_ROLES = "role IN ('contract_payee', 'payment_payee')";

const DETAILS: Record<string, string> = {
  licenses: `SELECT id, license_number, license_type, license_subtype, status, city, expires_on, NULL AS link
    FROM licenses WHERE id ${IDS}`,
  parcels: `SELECT id, state_pin, county_name, city_name, address, owner_name, taxpayer_name,
      emv_total_cents / 100.0 AS market_value_dollars, tax_year, NULL AS link
    FROM parcels WHERE id ${IDS}`,
  permits: `SELECT id, permit_number, city_name, permit_type, status, issued_on, address, state_pin, contractor_name,
      contractor_license_number, detail_url AS link
    FROM permits WHERE id ${IDS}`,
  contract_awards: `SELECT id, agency_id, title, contract_number, awardee_name, award_cents / 100.0 AS award_dollars,
      COALESCE(awarded_on, bid_opened_on) AS awarded_on, contract_type, starts_on, ends_on, NULL AS link
    FROM contract_awards WHERE id ${IDS}`,
  award_bidders: `SELECT b.id, a.agency_id, a.title, a.awardee_name, b.rank, b.bid_cents / 100.0 AS bid_dollars,
      COALESCE(a.awarded_on, a.bid_opened_on) AS awarded_on, NULL AS link
    FROM award_bidders b JOIN contract_awards a ON a.id = b.award_id WHERE b.id ${IDS}`,
  inspections: `SELECT id, facility_license_ref, address, state_pin, inspection_type, inspected_on, score, violation_count,
      NULL AS link
    FROM inspections WHERE id ${IDS}`,
  business_licenses: `SELECT id, license_number, city_name, category, license_type, license_subtype, name, dba_name, status,
      issued_on, expires_on, address, state_pin, detail_url AS link
    FROM business_licenses WHERE id ${IDS}`,
  payments: `SELECT id, payer_agency_id, payee_name, budget_year, amount_cents / 100.0 AS amount_dollars, NULL AS link
    FROM payments WHERE id ${IDS}`,
  environmental_sites: `SELECT id, site_id, name, active, address, city_name, county_name, activity, state_pin,
      detail_url AS link
    FROM environmental_sites WHERE id ${IDS}`,
};

interface MatchRow {
  id: number;
  name: string;
  name_norm: string;
  entity_kind: string;
  role: string;
  record_table: string;
  record_id: number;
  shared_key: string | null;
  source_id: string;
  source_as_of: string | null;
  first_seen_at: string;
}

interface DetailRow extends Record<string, unknown> {
  id: number;
  link: string | null;
}

async function details(db: D1Database, matches: MatchRow[]): Promise<Map<string, DetailRow>> {
  const tables = [...new Set(matches.map((match) => match.record_table))].filter((table) => table in DETAILS);
  const found = new Map<string, DetailRow>();
  await Promise.all(
    tables.map(async (table) => {
      const ids = matches.filter((match) => match.record_table === table).map((match) => match.record_id);
      const { results } = await db.prepare(DETAILS[table]).bind(JSON.stringify(ids)).all<DetailRow>();
      for (const row of results) found.set(`${table}:${row.id}`, row);
    }),
  );
  return found;
}

function lastWordFirst(norm: string): string | null {
  const words = norm.split(' ');
  return words.length < 2 ? null : [words[words.length - 1], ...words.slice(0, -1)].join(' ');
}

function addName(query: Query, norm: string): void {
  const other = lastWordFirst(norm);
  if (other === null) {
    query.add(startsWithWords('name_norm'), ...wordPrefix(norm));
    return;
  }
  query.add(
    `(${startsWithWords('name_norm')} OR (${PAYEE_ROLES} AND ${startsWithWords('name_norm')}))`,
    ...wordPrefix(norm),
    ...wordPrefix(other),
  );
}

const startsWith = (norm: string, given: string) => norm === given || norm.startsWith(`${given} `);

function toMatch(match: MatchRow, detail: DetailRow | undefined, norm: string) {
  const record = detail === undefined ? null : Object.fromEntries(Object.entries(detail).filter(([key]) => key !== 'id' && key !== 'link'));
  return {
    name: match.name,
    matched_by: startsWith(match.name_norm, norm) ? 'name' : 'name_last_word_first',
    entity_kind: match.entity_kind,
    role: match.role,
    shared_key: match.shared_key,
    record_table: match.record_table,
    record,
    source: sourceRef(match.source_id, detail?.link ?? null, match.source_as_of ?? match.first_seen_at),
  };
}

export async function personRecords(db: D1Database, args: PersonRecordsArgs): Promise<CallToolResult> {
  const norm = normalizeName(args.name);
  if (norm === null) return errorResult('name has no letters or digits');
  const query = new Query();
  addName(query, norm);
  if (args.role !== undefined) query.add('role = ?', args.role);
  if (args.cursor !== undefined) {
    const match = CURSOR.exec(args.cursor);
    if (match === null) return errorResult('cursor is not a next_cursor from this tool');
    query.add('(name_norm > ? OR (name_norm = ? AND id > ?))', match[1], match[1], Number(match[2]));
  }
  const limit = args.limit ?? 25;
  try {
    const { results } = await db
      .prepare(`SELECT * FROM people_index WHERE ${query.where.join(' AND ')} ORDER BY name_norm, id LIMIT ?`)
      .bind(...query.values, limit + 1)
      .all<MatchRow>();
    const page = results.slice(0, limit);
    const found = await details(db, page);
    const last = page[page.length - 1];
    return jsonResult({
      notice: NOTICE,
      matches: page.map((match) => toMatch(match, found.get(`${match.record_table}:${match.record_id}`), norm)),
      ...(await sourceStatus(db, whenEmpty(page, PEOPLE_SOURCES))),
      next_cursor: results.length > limit ? `${last.name_norm}|${last.id}` : null,
    });
  } catch (error) {
    return failureResult('person_records', error);
  }
}
