CREATE TABLE meetings (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  source_record_id TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  source_as_of TEXT,
  content_hash TEXT NOT NULL,
  first_seen_at TEXT NOT NULL,
  changed_at TEXT NOT NULL,
  removed_at TEXT,
  agency_id TEXT,
  body TEXT,
  chamber TEXT CHECK (chamber IN ('house', 'senate', 'joint')),
  meeting_date TEXT,
  meeting_time_text TEXT,
  title TEXT,
  location TEXT,
  chair TEXT,
  agenda_text TEXT,
  agenda_url TEXT,
  minutes_url TEXT,
  detail_url TEXT,
  media_url TEXT,
  county_fips TEXT,
  city_name TEXT,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX meetings_changed_at ON meetings (changed_at);
CREATE INDEX meetings_first_seen_at ON meetings (first_seen_at);
CREATE INDEX meetings_meeting_date ON meetings (meeting_date);
CREATE INDEX meetings_agency_date ON meetings (agency_id, meeting_date);

CREATE TABLE meeting_bills (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  meeting_id INTEGER NOT NULL REFERENCES meetings (id) ON DELETE CASCADE,
  bill TEXT NOT NULL,
  session_year INTEGER,
  author TEXT,
  title TEXT,
  status_url TEXT
);

CREATE INDEX meeting_bills_meeting_id ON meeting_bills (meeting_id);
CREATE INDEX meeting_bills_bill ON meeting_bills (bill, session_year);
