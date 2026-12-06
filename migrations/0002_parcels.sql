CREATE TABLE parcels (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  state_pin TEXT NOT NULL UNIQUE,
  county_pin TEXT NOT NULL,
  county_fips TEXT NOT NULL,
  county_name TEXT,
  city_name TEXT,
  address TEXT,
  address_norm TEXT,
  zip TEXT,
  owner_name TEXT,
  owner_more TEXT,
  owner_address TEXT,
  taxpayer_name TEXT,
  taxpayer_address TEXT,
  emv_land_cents INTEGER,
  emv_bldg_cents INTEGER,
  emv_total_cents INTEGER,
  total_tax_cents INTEGER,
  tax_year INTEGER,
  homestead TEXT,
  use_class TEXT,
  dwell_type TEXT,
  year_built INTEGER,
  fin_sq_ft INTEGER,
  num_units INTEGER,
  acres REAL,
  sale_date TEXT,
  sale_value_cents INTEGER,
  legal TEXT,
  plat_name TEXT,
  lot TEXT,
  block TEXT,
  school_dst TEXT,
  lat REAL,
  lon REAL,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX parcels_changed_at ON parcels (changed_at);
CREATE INDEX parcels_first_seen_at ON parcels (first_seen_at);
CREATE INDEX parcels_address_norm ON parcels (address_norm);
CREATE INDEX parcels_county_city ON parcels (county_fips, city_name);

CREATE TABLE parcel_sales (
  id INTEGER PRIMARY KEY,
  state_pin TEXT NOT NULL,
  sale_date TEXT NOT NULL,
  sale_value_cents INTEGER,
  source_id TEXT NOT NULL,
  source_as_of TEXT,
  UNIQUE (state_pin, sale_date)
);
