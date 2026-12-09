import { likePattern, type Query } from './result.js';
import { sourceRef } from './sources.js';

const spaced = (column: string) => `replace(replace(${column}, '-', ' '), '/', ' ')`;

// Words in the license type or subtype, hyphens and slashes read as spaces on both sides, so "on-sale" finds "On Sale".
export function addTypeWords(query: Query, type: string): void {
  const pattern = likePattern(type.replace(/[-/]/g, ' '));
  query.add(`(${spaced('license_type')} LIKE ? ESCAPE '\\' OR ${spaced('license_subtype')} LIKE ? ESCAPE '\\')`, pattern, pattern);
}

export interface BusinessLicenseRow {
  id: number;
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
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

export async function businessLicenseContacts(db: D1Database, licenses: BusinessLicenseRow[]): Promise<ContactRow[]> {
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

export function toBusinessLicense(row: BusinessLicenseRow, contacts: ContactRow[]) {
  return {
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
    source: sourceRef(row.source_id, row.detail_url, row.source_as_of ?? row.fetched_at),
  };
}
