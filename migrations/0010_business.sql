CREATE TABLE business_licenses (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  license_number TEXT,
  agency_id TEXT,
  city_name TEXT,
  county_fips TEXT,
  category TEXT NOT NULL CHECK (category IN ('liquor', 'rental', 'food', 'tobacco', 'trade_card', 'health_facility', 'other')),
  license_type TEXT,
  license_subtype TEXT,
  name TEXT,
  name_norm TEXT,
  dba_name TEXT,
  dba_name_norm TEXT,
  entity_form TEXT,
  status TEXT NOT NULL CHECK (status IN ('active', 'pending', 'inactive', 'expired', 'cancelled', 'other')),
  status_raw TEXT,
  applied_on TEXT,
  issued_on TEXT,
  expires_on TEXT,
  source_changed_on TEXT,
  address TEXT,
  address_norm TEXT,
  zip TEXT,
  county_pin TEXT,
  state_pin TEXT,
  tax_id TEXT,
  business_ref TEXT,
  units INTEGER,
  details TEXT,
  detail_url TEXT,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX business_licenses_changed_at ON business_licenses (changed_at);
CREATE INDEX business_licenses_first_seen_at ON business_licenses (first_seen_at);
CREATE INDEX business_licenses_name_norm ON business_licenses (name_norm);
CREATE INDEX business_licenses_dba_name_norm ON business_licenses (dba_name_norm);
CREATE INDEX business_licenses_state_pin ON business_licenses (state_pin);
CREATE INDEX business_licenses_address_norm ON business_licenses (address_norm);
CREATE INDEX business_licenses_category_issued ON business_licenses (category, issued_on);
CREATE INDEX business_licenses_agency_category ON business_licenses (agency_id, category);

CREATE TABLE license_contacts (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  business_license_id INTEGER NOT NULL REFERENCES business_licenses (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'applicant', 'officer', 'holder', 'administrator')),
  role_raw TEXT,
  name TEXT NOT NULL,
  name_norm TEXT,
  address TEXT
);

CREATE INDEX license_contacts_business_license_id ON license_contacts (business_license_id);
CREATE INDEX license_contacts_name_norm ON license_contacts (name_norm);

CREATE TABLE environmental_sites (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  site_id TEXT NOT NULL,
  name TEXT,
  name_norm TEXT,
  active INTEGER NOT NULL DEFAULT 0 CHECK (active IN (0, 1)),
  address TEXT,
  address_norm TEXT,
  city_name TEXT,
  county_name TEXT,
  zip TEXT,
  activity TEXT,
  activities TEXT,
  mpca_ids TEXT,
  program_codes TEXT,
  programs TEXT,
  industry TEXT,
  institutional_control INTEGER NOT NULL DEFAULT 0 CHECK (institutional_control IN (0, 1)),
  state_pin TEXT,
  lat REAL,
  lon REAL,
  detail_url TEXT,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX environmental_sites_changed_at ON environmental_sites (changed_at);
CREATE INDEX environmental_sites_first_seen_at ON environmental_sites (first_seen_at);
CREATE INDEX environmental_sites_name_norm ON environmental_sites (name_norm);
CREATE INDEX environmental_sites_address_norm ON environmental_sites (address_norm);
CREATE INDEX environmental_sites_state_pin ON environmental_sites (state_pin);
CREATE INDEX environmental_sites_county_city ON environmental_sites (county_name, city_name);

CREATE TABLE payments (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  payer_agency_id TEXT NOT NULL,
  payee_name TEXT NOT NULL,
  payee_name_norm TEXT,
  budget_year INTEGER NOT NULL,
  amount_cents INTEGER,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX payments_changed_at ON payments (changed_at);
CREATE INDEX payments_first_seen_at ON payments (first_seen_at);
CREATE INDEX payments_payee_name_norm ON payments (payee_name_norm);
CREATE INDEX payments_budget_year ON payments (budget_year);

ALTER TABLE contract_awards ADD COLUMN contract_type TEXT;
ALTER TABLE contract_awards ADD COLUMN starts_on TEXT;
ALTER TABLE contract_awards ADD COLUMN ends_on TEXT;

CREATE INDEX contract_awards_ends_on ON contract_awards (ends_on);

-- SQLite cannot change a CHECK in place, so people_index is rebuilt with the Part 2 roles.
CREATE TABLE people_index_new (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  name_norm TEXT NOT NULL,
  entity_kind TEXT NOT NULL CHECK (entity_kind IN ('person', 'business', 'unknown')),
  role TEXT NOT NULL CHECK (
    role IN (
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
      'case_party'
    )
  ),
  record_table TEXT NOT NULL,
  record_id INTEGER NOT NULL,
  shared_key TEXT,
  source_id TEXT NOT NULL,
  source_as_of TEXT,
  first_seen_at TEXT NOT NULL,
  removed_at TEXT
);

INSERT INTO people_index_new SELECT id, name, name_norm, entity_kind, role, record_table, record_id, shared_key, source_id,
  source_as_of, first_seen_at, removed_at FROM people_index;

DROP TABLE people_index;

ALTER TABLE people_index_new RENAME TO people_index;

CREATE INDEX people_index_name_norm ON people_index (name_norm);
CREATE INDEX people_index_shared_key ON people_index (shared_key);
CREATE INDEX people_index_record ON people_index (record_table, record_id);
