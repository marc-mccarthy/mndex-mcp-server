-- Normalization rules changed (units dropped from addresses, ST as SAINT in places, THE, repeated
-- business suffixes and initials in names). Stored *_norm columns are re-normalized by src/ingest/renormalize.ts, but
-- the content_hash of a row stored before then still covers its old *_norm values. So the first time a loader rewrites
-- such a row, a new hash alone must not count as a change: each trigger below puts changed_at back when every stored
-- source column is the same. rules_changed_at is two hours after this migration runs, so rows the old code writes
-- while a deploy is under way are covered too; it is NULL, and the backfill already finished, on a database that held
-- no such rows.
CREATE TABLE normalize_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  rules_changed_at TEXT,
  step INTEGER NOT NULL DEFAULT 0,
  after_id INTEGER NOT NULL DEFAULT 0,
  finished_at TEXT
);
INSERT INTO normalize_state (id, rules_changed_at, finished_at)
SELECT 1, CASE WHEN stored THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+2 hours') END,
  CASE WHEN stored THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%SZ', 'now') END
FROM (SELECT EXISTS (SELECT 1 FROM parcels) OR EXISTS (SELECT 1 FROM licenses) OR EXISTS (SELECT 1 FROM contract_awards) OR EXISTS (SELECT 1 FROM permits) OR EXISTS (SELECT 1 FROM inspections) OR EXISTS (SELECT 1 FROM business_licenses) OR EXISTS (SELECT 1 FROM environmental_sites) OR EXISTS (SELECT 1 FROM payments) OR EXISTS (SELECT 1 FROM people_index) OR EXISTS (SELECT 1 FROM watch_items) AS stored);
CREATE TRIGGER parcels_renormalized AFTER UPDATE OF content_hash ON parcels
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.state_pin IS NEW.state_pin
  AND OLD.county_pin IS NEW.county_pin
  AND OLD.county_fips IS NEW.county_fips
  AND OLD.county_name IS NEW.county_name
  AND OLD.city_name IS NEW.city_name
  AND OLD.address IS NEW.address
  AND OLD.zip IS NEW.zip
  AND OLD.owner_name IS NEW.owner_name
  AND OLD.owner_more IS NEW.owner_more
  AND OLD.owner_address IS NEW.owner_address
  AND OLD.taxpayer_name IS NEW.taxpayer_name
  AND OLD.taxpayer_address IS NEW.taxpayer_address
  AND OLD.emv_land_cents IS NEW.emv_land_cents
  AND OLD.emv_bldg_cents IS NEW.emv_bldg_cents
  AND OLD.emv_total_cents IS NEW.emv_total_cents
  AND OLD.total_tax_cents IS NEW.total_tax_cents
  AND OLD.tax_year IS NEW.tax_year
  AND OLD.homestead IS NEW.homestead
  AND OLD.use_class IS NEW.use_class
  AND OLD.dwell_type IS NEW.dwell_type
  AND OLD.year_built IS NEW.year_built
  AND OLD.fin_sq_ft IS NEW.fin_sq_ft
  AND OLD.num_units IS NEW.num_units
  AND OLD.acres IS NEW.acres
  AND OLD.sale_date IS NEW.sale_date
  AND OLD.sale_value_cents IS NEW.sale_value_cents
  AND OLD.legal IS NEW.legal
  AND OLD.plat_name IS NEW.plat_name
  AND OLD.lot IS NEW.lot
  AND OLD.block IS NEW.block
  AND OLD.school_dst IS NEW.school_dst
  AND OLD.lat IS NEW.lat
  AND OLD.lon IS NEW.lon
BEGIN
  UPDATE parcels SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER licenses_renormalized AFTER UPDATE OF content_hash ON licenses
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.license_number IS NEW.license_number
  AND OLD.holder_kind IS NEW.holder_kind
  AND OLD.license_type IS NEW.license_type
  AND OLD.license_subtype IS NEW.license_subtype
  AND OLD.name IS NEW.name
  AND OLD.dba_name IS NEW.dba_name
  AND OLD.address IS NEW.address
  AND OLD.city IS NEW.city
  AND OLD.state IS NEW.state
  AND OLD.zip IS NEW.zip
  AND OLD.phone IS NEW.phone
  AND OLD.email IS NEW.email
  AND OLD.status IS NEW.status
  AND OLD.status_raw IS NEW.status_raw
  AND OLD.original_date IS NEW.original_date
  AND OLD.expires_on IS NEW.expires_on
  AND OLD.enforcement_action IS NEW.enforcement_action
  AND OLD.renewal_in_progress IS NEW.renewal_in_progress
BEGIN
  UPDATE licenses SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER contract_awards_renormalized AFTER UPDATE OF content_hash ON contract_awards
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.agency_id IS NEW.agency_id
  AND OLD.title IS NEW.title
  AND OLD.contract_number IS NEW.contract_number
  AND OLD.state_project_number IS NEW.state_project_number
  AND OLD.opportunity_source_record_id IS NEW.opportunity_source_record_id
  AND OLD.awardee_name IS NEW.awardee_name
  AND OLD.awardee_ref IS NEW.awardee_ref
  AND OLD.award_cents IS NEW.award_cents
  AND OLD.awarded_on IS NEW.awarded_on
  AND OLD.bid_opened_on IS NEW.bid_opened_on
  AND OLD.award_text IS NEW.award_text
  AND OLD.contract_type IS NEW.contract_type
  AND OLD.starts_on IS NEW.starts_on
  AND OLD.ends_on IS NEW.ends_on
BEGIN
  UPDATE contract_awards SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER permits_renormalized AFTER UPDATE OF content_hash ON permits
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.permit_number IS NEW.permit_number
  AND OLD.agency_id IS NEW.agency_id
  AND OLD.city_name IS NEW.city_name
  AND OLD.county_fips IS NEW.county_fips
  AND OLD.permit_type IS NEW.permit_type
  AND OLD.sub_type IS NEW.sub_type
  AND OLD.work_type IS NEW.work_type
  AND OLD.description IS NEW.description
  AND OLD.status IS NEW.status
  AND OLD.status_raw IS NEW.status_raw
  AND OLD.applied_on IS NEW.applied_on
  AND OLD.issued_on IS NEW.issued_on
  AND OLD.finaled_on IS NEW.finaled_on
  AND OLD.expires_on IS NEW.expires_on
  AND OLD.cancelled_on IS NEW.cancelled_on
  AND OLD.address IS NEW.address
  AND OLD.county_pin IS NEW.county_pin
  AND OLD.state_pin IS NEW.state_pin
  AND OLD.valuation_cents IS NEW.valuation_cents
  AND OLD.valuation_kind IS NEW.valuation_kind
  AND OLD.fees_cents IS NEW.fees_cents
  AND OLD.contractor_name IS NEW.contractor_name
  AND OLD.contractor_license_number IS NEW.contractor_license_number
  AND OLD.detail_url IS NEW.detail_url
BEGIN
  UPDATE permits SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER inspections_renormalized AFTER UPDATE OF content_hash ON inspections
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.facility_name IS NEW.facility_name
  AND OLD.facility_license_ref IS NEW.facility_license_ref
  AND OLD.address IS NEW.address
  AND OLD.county_pin IS NEW.county_pin
  AND OLD.state_pin IS NEW.state_pin
  AND OLD.inspection_type IS NEW.inspection_type
  AND OLD.inspected_on IS NEW.inspected_on
  AND OLD.result IS NEW.result
  AND OLD.score IS NEW.score
  AND OLD.violation_count IS NEW.violation_count
BEGIN
  UPDATE inspections SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER business_licenses_renormalized AFTER UPDATE OF content_hash ON business_licenses
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.license_number IS NEW.license_number
  AND OLD.agency_id IS NEW.agency_id
  AND OLD.city_name IS NEW.city_name
  AND OLD.county_fips IS NEW.county_fips
  AND OLD.category IS NEW.category
  AND OLD.license_type IS NEW.license_type
  AND OLD.license_subtype IS NEW.license_subtype
  AND OLD.name IS NEW.name
  AND OLD.dba_name IS NEW.dba_name
  AND OLD.entity_form IS NEW.entity_form
  AND OLD.status IS NEW.status
  AND OLD.status_raw IS NEW.status_raw
  AND OLD.applied_on IS NEW.applied_on
  AND OLD.issued_on IS NEW.issued_on
  AND OLD.expires_on IS NEW.expires_on
  AND OLD.source_changed_on IS NEW.source_changed_on
  AND OLD.address IS NEW.address
  AND OLD.zip IS NEW.zip
  AND OLD.county_pin IS NEW.county_pin
  AND OLD.tax_id IS NEW.tax_id
  AND OLD.business_ref IS NEW.business_ref
  AND OLD.units IS NEW.units
  AND OLD.details IS NEW.details
  AND OLD.detail_url IS NEW.detail_url
BEGIN
  UPDATE business_licenses SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER environmental_sites_renormalized AFTER UPDATE OF content_hash ON environmental_sites
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.site_id IS NEW.site_id
  AND OLD.name IS NEW.name
  AND OLD.active IS NEW.active
  AND OLD.address IS NEW.address
  AND OLD.city_name IS NEW.city_name
  AND OLD.county_name IS NEW.county_name
  AND OLD.zip IS NEW.zip
  AND OLD.activity IS NEW.activity
  AND OLD.activities IS NEW.activities
  AND OLD.mpca_ids IS NEW.mpca_ids
  AND OLD.program_codes IS NEW.program_codes
  AND OLD.programs IS NEW.programs
  AND OLD.industry IS NEW.industry
  AND OLD.institutional_control IS NEW.institutional_control
  AND OLD.lat IS NEW.lat
  AND OLD.lon IS NEW.lon
  AND OLD.detail_url IS NEW.detail_url
BEGIN
  UPDATE environmental_sites SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
CREATE TRIGGER payments_renormalized AFTER UPDATE OF content_hash ON payments
WHEN NEW.changed_at <> OLD.changed_at AND OLD.fetched_at < (SELECT rules_changed_at FROM normalize_state WHERE id = 1)
  AND OLD.payer_agency_id IS NEW.payer_agency_id
  AND OLD.payee_name IS NEW.payee_name
  AND OLD.budget_year IS NEW.budget_year
  AND OLD.amount_cents IS NEW.amount_cents
BEGIN
  UPDATE payments SET changed_at = OLD.changed_at WHERE id = NEW.id;
END;
