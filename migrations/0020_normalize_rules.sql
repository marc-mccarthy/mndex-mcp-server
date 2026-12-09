-- Normalization rules changed (units dropped from addresses, ST as SAINT in places, THE, repeated business suffixes
-- and initials in names). src/ingest/renormalize.ts re-normalizes stored *_norm columns and keeps its place here; on a
-- database that held no rows yet there is nothing to redo, so the backfill starts finished.
CREATE TABLE normalize_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  step INTEGER NOT NULL DEFAULT 0,
  after_id INTEGER NOT NULL DEFAULT 0,
  finished_at TEXT
);
INSERT INTO normalize_state (id, finished_at)
SELECT 1, CASE WHEN stored THEN NULL ELSE strftime('%Y-%m-%dT%H:%M:%SZ', 'now') END
FROM (SELECT EXISTS (SELECT 1 FROM parcels) OR EXISTS (SELECT 1 FROM licenses) OR EXISTS (SELECT 1 FROM contract_awards) OR EXISTS (SELECT 1 FROM permits) OR EXISTS (SELECT 1 FROM inspections) OR EXISTS (SELECT 1 FROM business_licenses) OR EXISTS (SELECT 1 FROM environmental_sites) OR EXISTS (SELECT 1 FROM payments) OR EXISTS (SELECT 1 FROM people_index) OR EXISTS (SELECT 1 FROM watch_items) AS stored);
