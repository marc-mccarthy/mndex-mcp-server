ALTER TABLE customers ADD COLUMN alert_email TEXT;
ALTER TABLE customers ADD COLUMN alert_emailed_at TEXT;

ALTER TABLE watch_items ADD COLUMN emailed_at TEXT;
