import { dollars } from './result.js';
import { sourceRef } from './sources.js';

export interface PermitRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
  permit_number: string;
  agency_id: string | null;
  city_name: string | null;
  county_fips: string | null;
  permit_type: string | null;
  sub_type: string | null;
  work_type: string | null;
  description: string | null;
  status: string;
  status_raw: string | null;
  applied_on: string | null;
  issued_on: string | null;
  finaled_on: string | null;
  address: string | null;
  state_pin: string | null;
  valuation_cents: number | null;
  contractor_name: string | null;
  contractor_license_number: string | null;
  detail_url: string | null;
}

interface ContactRow {
  permit_id: number;
  role: string;
  name: string;
  license_number: string | null;
  address: string | null;
}

export async function permitContacts(db: D1Database, permits: PermitRow[]): Promise<ContactRow[]> {
  const { results } = await db
    .prepare('SELECT * FROM permit_contacts WHERE permit_id IN (SELECT value FROM json_each(?)) ORDER BY id')
    .bind(JSON.stringify(permits.map((permit) => permit.id)))
    .all<ContactRow>();
  return results;
}

export function toPermit(row: PermitRow, contacts: ContactRow[]) {
  return {
    permit_number: row.permit_number,
    agency_id: row.agency_id,
    city_name: row.city_name,
    county_fips: row.county_fips,
    permit_type: row.permit_type,
    sub_type: row.sub_type,
    work_type: row.work_type,
    description: row.description,
    status: row.status,
    status_raw: row.status_raw,
    applied_on: row.applied_on,
    issued_on: row.issued_on,
    finaled_on: row.finaled_on,
    address: row.address,
    state_pin: row.state_pin,
    valuation_dollars: dollars(row.valuation_cents),
    contractor_name: row.contractor_name,
    contractor_license_number: row.contractor_license_number,
    contacts: contacts
      .filter((contact) => contact.permit_id === row.id)
      .map(({ role, name, license_number, address }) => ({ role, name, license_number, address })),
    source: sourceRef(row.source_id, row.detail_url, row.source_as_of ?? row.fetched_at),
  };
}
