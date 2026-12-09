// A DLI license number as DLI writes it, so " bc001 " finds BC001.
export const licenseKey = (number: string) => number.trim().toUpperCase();

export interface LicenseRow {
  source_id: string;
  source_as_of: string | null;
  fetched_at: string;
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

export function licenseFields(row: LicenseRow) {
  return {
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
  };
}
