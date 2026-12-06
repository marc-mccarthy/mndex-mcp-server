CREATE TABLE people_index (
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
      'facility'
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

CREATE INDEX people_index_name_norm ON people_index (name_norm);
CREATE INDEX people_index_shared_key ON people_index (shared_key);
CREATE INDEX people_index_record ON people_index (record_table, record_id);
