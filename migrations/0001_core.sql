CREATE TABLE agencies (
  agency_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('state', 'county', 'city', 'district', 'regional')),
  county_fips TEXT,
  city_name TEXT
);

CREATE TABLE ingest_state (
  source_id TEXT PRIMARY KEY,
  cursor TEXT,
  next_due_at TEXT,
  last_success_at TEXT,
  last_error TEXT,
  rows_changed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE live_cache (
  key TEXT PRIMARY KEY,
  body TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE INDEX live_cache_expires_at ON live_cache (expires_at);
