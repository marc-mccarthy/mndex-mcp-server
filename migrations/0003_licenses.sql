CREATE TABLE licenses (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  license_number TEXT NOT NULL UNIQUE,
  holder_kind TEXT NOT NULL CHECK (holder_kind IN ('business', 'person')),
  license_type TEXT,
  license_subtype TEXT,
  name TEXT,
  dba_name TEXT,
  name_norm TEXT,
  dba_name_norm TEXT,
  address TEXT,
  city TEXT,
  state TEXT,
  zip TEXT,
  phone TEXT,
  email TEXT,
  status TEXT NOT NULL CHECK (status IN ('issued', 'expired', 'terminated', 'revoked', 'suspended')),
  status_raw TEXT,
  original_date TEXT,
  expires_on TEXT,
  enforcement_action INTEGER NOT NULL DEFAULT 0 CHECK (enforcement_action IN (0, 1)),
  renewal_in_progress INTEGER NOT NULL DEFAULT 0 CHECK (renewal_in_progress IN (0, 1)),
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX licenses_changed_at ON licenses (changed_at);
CREATE INDEX licenses_first_seen_at ON licenses (first_seen_at);
CREATE INDEX licenses_name_norm ON licenses (name_norm);
CREATE INDEX licenses_dba_name_norm ON licenses (dba_name_norm);
CREATE INDEX licenses_status_expires ON licenses (status, expires_on);

CREATE TABLE license_events (
  id INTEGER PRIMARY KEY,
  license_number TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN ('added', 'status_changed', 'expiry_changed', 'enforcement_flagged', 'removed')),
  old_value TEXT,
  new_value TEXT,
  observed_at TEXT NOT NULL
);

CREATE INDEX license_events_observed_at ON license_events (observed_at);
CREATE INDEX license_events_license_number ON license_events (license_number);
