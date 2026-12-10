-- Blaine permits stored before src/ingest/blaine-permits.ts read the milestone before " - " ("Issued - 180 Day
-- Extension", "Finaled - Pending Escrow"); the loader re-reads only the last 30 days, so stored rows are fixed here.
UPDATE permits SET status = 'issued' WHERE source_id = 'blaine-permits' AND status = 'other' AND lower(status_raw) LIKE 'issued - %';
UPDATE permits SET status = 'finaled' WHERE source_id = 'blaine-permits' AND status = 'other' AND lower(status_raw) LIKE 'finaled - %';
