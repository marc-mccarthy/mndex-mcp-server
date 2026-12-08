ALTER TABLE ingest_state ADD COLUMN rows_skipped INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ingest_state ADD COLUMN last_warning TEXT;
