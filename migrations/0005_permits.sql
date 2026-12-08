CREATE TABLE permits (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  permit_number TEXT NOT NULL,
  agency_id TEXT,
  city_name TEXT,
  county_fips TEXT,
  permit_type TEXT,
  sub_type TEXT,
  work_type TEXT,
  description TEXT,
  status TEXT NOT NULL CHECK (status IN ('applied', 'issued', 'finaled', 'expired', 'cancelled', 'other')),
  status_raw TEXT,
  applied_on TEXT,
  issued_on TEXT,
  finaled_on TEXT,
  expires_on TEXT,
  cancelled_on TEXT,
  address TEXT,
  address_norm TEXT,
  county_pin TEXT,
  state_pin TEXT,
  valuation_cents INTEGER,
  valuation_kind TEXT,
  fees_cents INTEGER,
  contractor_name TEXT,
  contractor_name_norm TEXT,
  contractor_license_number TEXT,
  detail_url TEXT,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX permits_changed_at ON permits (changed_at);
CREATE INDEX permits_first_seen_at ON permits (first_seen_at);
CREATE INDEX permits_state_pin ON permits (state_pin);
CREATE INDEX permits_address_norm ON permits (address_norm);
CREATE INDEX permits_contractor_name_norm ON permits (contractor_name_norm);
CREATE INDEX permits_contractor_license_number ON permits (contractor_license_number);
CREATE INDEX permits_issued_on ON permits (issued_on);
CREATE INDEX permits_agency_issued ON permits (agency_id, issued_on);

CREATE TABLE permit_contacts (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  permit_id INTEGER NOT NULL REFERENCES permits (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'applicant', 'contractor', 'licensed_professional', 'tenant', 'other')),
  role_raw TEXT,
  name TEXT NOT NULL,
  name_norm TEXT,
  license_number TEXT,
  address TEXT,
  entity_ref TEXT
);

CREATE INDEX permit_contacts_permit_id ON permit_contacts (permit_id);
CREATE INDEX permit_contacts_name_norm ON permit_contacts (name_norm);
CREATE INDEX permit_contacts_license_number ON permit_contacts (license_number);

CREATE TABLE inspections (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  facility_name TEXT,
  facility_name_norm TEXT,
  facility_license_ref TEXT,
  address TEXT,
  address_norm TEXT,
  county_pin TEXT,
  state_pin TEXT,
  inspection_type TEXT,
  inspected_on TEXT,
  result TEXT,
  score INTEGER,
  violation_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX inspections_changed_at ON inspections (changed_at);
CREATE INDEX inspections_first_seen_at ON inspections (first_seen_at);
CREATE INDEX inspections_state_pin ON inspections (state_pin);
CREATE INDEX inspections_facility_name_norm ON inspections (facility_name_norm);
CREATE INDEX inspections_inspected_on ON inspections (inspected_on);

CREATE TABLE inspection_violations (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  inspection_id INTEGER NOT NULL REFERENCES inspections (id) ON DELETE CASCADE,
  code_item TEXT,
  code_text TEXT,
  priority TEXT,
  points INTEGER,
  status TEXT,
  comments TEXT
);

CREATE INDEX inspection_violations_inspection_id ON inspection_violations (inspection_id);
