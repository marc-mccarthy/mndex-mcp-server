CREATE TABLE ingest_ticks (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  finished_tick_at TEXT NOT NULL
);

ALTER TABLE watch_items ADD COLUMN pushed_at TEXT;
