-- SQLite cannot change a CHECK in place, so license_contacts is rebuilt with the `other` role (rental managers and
-- other published contacts, kept with role_raw).
CREATE TABLE license_contacts_new (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  business_license_id INTEGER NOT NULL REFERENCES business_licenses (id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'applicant', 'officer', 'holder', 'administrator', 'other')),
  role_raw TEXT,
  name TEXT NOT NULL,
  name_norm TEXT,
  address TEXT
);

INSERT INTO license_contacts_new SELECT id, source_id, business_license_id, role, role_raw, name, name_norm, address
  FROM license_contacts;

DROP TABLE license_contacts;

ALTER TABLE license_contacts_new RENAME TO license_contacts;

CREATE INDEX license_contacts_business_license_id ON license_contacts (business_license_id);
CREATE INDEX license_contacts_name_norm ON license_contacts (name_norm);
