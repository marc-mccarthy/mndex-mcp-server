import { type CallToolResult, fromJsonSchema } from '@modelcontextprotocol/server';
import { normalizeName } from '../ingest/normalize.js';
import { type LicenseRow, licenseFields } from './licenses.js';
import { dollars, errorMessage, errorResult, jsonResult, startsWithWords, wordPrefix } from './result.js';
import { sourceRef } from './sources.js';

export interface BusinessProfileArgs {
  name: string;
  limit?: number;
}

export const businessProfileInput = fromJsonSchema<BusinessProfileArgs>({
  type: 'object',
  properties: {
    name: {
      type: 'string',
      minLength: 2,
      maxLength: 200,
      description: 'Business name, e.g. "Acme Builders". Matches the whole name or its first words; matches are possible matches.',
    },
    limit: { type: 'integer', minimum: 1, maximum: 25, default: 10, description: 'Most rows per section.' },
  },
  required: ['name'],
  additionalProperties: false,
});

const NOTICE =
  'Every row is a possible match on a published name, not proof of the same business. Only rows with the same source id (business_ref, license number, site id) name the same business, license or site.';

interface Provenance {
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
}

interface BusinessLicenseRow extends Provenance {
  id: number;
  matched_by: string;
  license_number: string | null;
  agency_id: string | null;
  city_name: string | null;
  category: string;
  license_type: string | null;
  license_subtype: string | null;
  name: string | null;
  dba_name: string | null;
  entity_form: string | null;
  status: string;
  status_raw: string | null;
  applied_on: string | null;
  issued_on: string | null;
  expires_on: string | null;
  address: string | null;
  zip: string | null;
  state_pin: string | null;
  business_ref: string | null;
  units: number | null;
  detail_url: string | null;
}

interface ContactRow {
  business_license_id: number;
  role: string;
  role_raw: string | null;
  name: string;
  address: string | null;
}

interface ContractRow extends Provenance {
  agency_id: string | null;
  title: string | null;
  contract_number: string | null;
  contract_type: string | null;
  awardee_name: string | null;
  award_cents: number | null;
  awarded_on: string | null;
  bid_opened_on: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

interface PaymentRow extends Provenance {
  payer_agency_id: string;
  payee_name: string;
  budget_year: number;
  amount_cents: number | null;
}

interface SiteRow extends Provenance {
  site_id: string;
  name: string | null;
  active: number;
  address: string | null;
  city_name: string | null;
  county_name: string | null;
  zip: string | null;
  programs: string | null;
  industry: string | null;
  state_pin: string | null;
  detail_url: string | null;
}

interface PermitRow extends Provenance {
  permit_number: string;
  city_name: string | null;
  permit_type: string | null;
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

const asOf = (row: Provenance) => row.source_as_of ?? row.fetched_at;
const jsonList = (text: string | null): unknown => (text === null ? null : JSON.parse(text));

async function rows<T>(db: D1Database, sql: string, values: unknown[], limit: number): Promise<{ items: T[]; more: boolean }> {
  const { results } = await db
    .prepare(`${sql} LIMIT ?`)
    .bind(...values, limit + 1)
    .all<T>();
  return { items: results.slice(0, limit), more: results.length > limit };
}

function businessLicenses(db: D1Database, words: string[], limit: number) {
  const name = startsWithWords('name_norm');
  const dba = startsWithWords('dba_name_norm');
  const contact = `id IN (SELECT business_license_id FROM license_contacts WHERE ${startsWithWords('name_norm')})`;
  return rows<BusinessLicenseRow>(
    db,
    `SELECT *, CASE WHEN ${name} THEN 'name' WHEN ${dba} THEN 'dba' ELSE 'contact' END AS matched_by
      FROM business_licenses WHERE removed_at IS NULL AND (${name} OR ${dba} OR ${contact})
      ORDER BY status <> 'active', COALESCE(issued_on, applied_on) DESC, id DESC`,
    [...words, ...words, ...words, ...words, ...words],
    limit,
  );
}

async function contactsOf(db: D1Database, licenses: BusinessLicenseRow[]): Promise<ContactRow[]> {
  if (licenses.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT business_license_id, role, role_raw, name, address FROM license_contacts
        WHERE business_license_id IN (SELECT value FROM json_each(?)) ORDER BY id`,
    )
    .bind(JSON.stringify(licenses.map((license) => license.id)))
    .all<ContactRow>();
  return results;
}

function toBusinessLicense(row: BusinessLicenseRow, contacts: ContactRow[]) {
  return {
    matched_by: row.matched_by,
    license_number: row.license_number,
    business_ref: row.business_ref,
    agency_id: row.agency_id,
    city_name: row.city_name,
    category: row.category,
    license_type: row.license_type,
    license_subtype: row.license_subtype,
    name: row.name,
    dba_name: row.dba_name,
    entity_form: row.entity_form,
    status: row.status,
    status_raw: row.status_raw,
    applied_on: row.applied_on,
    issued_on: row.issued_on,
    expires_on: row.expires_on,
    address: row.address,
    zip: row.zip,
    state_pin: row.state_pin,
    units: row.units,
    contacts: contacts
      .filter((contact) => contact.business_license_id === row.id)
      .map(({ role, role_raw, name, address }) => ({ role, role_raw, name, address })),
    source: sourceRef(row.source_id, row.detail_url, asOf(row)),
  };
}

function toContract(row: ContractRow) {
  return {
    agency_id: row.agency_id,
    title: row.title,
    contract_number: row.contract_number,
    contract_type: row.contract_type,
    awardee_name: row.awardee_name,
    award_dollars: dollars(row.award_cents),
    awarded_on: row.awarded_on,
    bid_opened_on: row.bid_opened_on,
    starts_on: row.starts_on,
    ends_on: row.ends_on,
    source: sourceRef(row.source_id, null, asOf(row)),
  };
}

function toPayment(row: PaymentRow) {
  return {
    payer_agency_id: row.payer_agency_id,
    payee_name: row.payee_name,
    budget_year: row.budget_year,
    amount_dollars: dollars(row.amount_cents),
    source: sourceRef(row.source_id, null, asOf(row)),
  };
}

function toSite(row: SiteRow) {
  return {
    site_id: row.site_id,
    name: row.name,
    active: row.active === 1,
    address: row.address,
    city_name: row.city_name,
    county_name: row.county_name,
    zip: row.zip,
    programs: jsonList(row.programs),
    industry: row.industry,
    state_pin: row.state_pin,
    source: sourceRef(row.source_id, row.detail_url, asOf(row)),
  };
}

function toPermit(row: PermitRow) {
  return {
    permit_number: row.permit_number,
    city_name: row.city_name,
    permit_type: row.permit_type,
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

const toDliLicense = (row: LicenseRow) => ({ ...licenseFields(row), source: sourceRef(row.source_id, null, asOf(row)) });

async function profile(db: D1Database, words: string[], limit: number) {
  const [licenses, contracts, payments, dli, sites, permits] = await Promise.all([
    businessLicenses(db, words, limit),
    rows<ContractRow>(
      db,
      `SELECT * FROM contract_awards WHERE removed_at IS NULL AND ${startsWithWords('awardee_name_norm')}
        ORDER BY COALESCE(awarded_on, starts_on, bid_opened_on) DESC, id DESC`,
      words,
      limit,
    ),
    rows<PaymentRow>(
      db,
      `SELECT * FROM payments WHERE removed_at IS NULL AND ${startsWithWords('payee_name_norm')}
        ORDER BY budget_year DESC, amount_cents DESC, id`,
      words,
      limit,
    ),
    rows<LicenseRow>(
      db,
      `SELECT * FROM licenses WHERE ${startsWithWords('name_norm')} OR ${startsWithWords('dba_name_norm')}
        ORDER BY removed_at IS NOT NULL, status <> 'issued', license_number`,
      [...words, ...words],
      limit,
    ),
    rows<SiteRow>(
      db,
      `SELECT * FROM environmental_sites WHERE removed_at IS NULL AND ${startsWithWords('name_norm')}
        ORDER BY active DESC, name_norm, id`,
      words,
      limit,
    ),
    rows<PermitRow>(
      db,
      `SELECT * FROM permits WHERE removed_at IS NULL AND ${startsWithWords('contractor_name_norm')}
        ORDER BY COALESCE(issued_on, applied_on) DESC, id DESC`,
      words,
      limit,
    ),
  ]);
  const contacts = await contactsOf(db, licenses.items);
  return {
    notice: NOTICE,
    business_licenses: { items: licenses.items.map((row) => toBusinessLicense(row, contacts)), more: licenses.more },
    contracts: { items: contracts.items.map(toContract), more: contracts.more },
    payments: { items: payments.items.map(toPayment), more: payments.more },
    dli_licenses: { items: dli.items.map(toDliLicense), more: dli.more },
    environmental_sites: { items: sites.items.map(toSite), more: sites.more },
    permits: { items: permits.items.map(toPermit), more: permits.more },
  };
}

export async function businessProfile(db: D1Database, args: BusinessProfileArgs): Promise<CallToolResult> {
  const norm = normalizeName(args.name);
  if (norm === null) return errorResult('name has no letters or digits');
  try {
    return jsonResult(await profile(db, wordPrefix(norm), args.limit ?? 10));
  } catch (error) {
    return errorResult(`business_profile failed: ${errorMessage(error)}`);
  }
}
