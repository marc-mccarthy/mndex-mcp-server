CREATE TABLE opportunities (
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
  department TEXT,
  title TEXT NOT NULL,
  description TEXT,
  solicitation_type TEXT CHECK (solicitation_type IN ('bid', 'rfp', 'rfq', 'rfi', 'loi', 'other')),
  category TEXT,
  agency_number TEXT,
  questcdn_id TEXT,
  state_project_number TEXT,
  status TEXT NOT NULL CHECK (status IN ('open', 'closed', 'awarded', 'cancelled', 'unknown')),
  status_raw TEXT,
  posted_at TEXT,
  due_at TEXT,
  due_text TEXT,
  prebid_at TEXT,
  city_name TEXT,
  county_fips TEXT,
  estimate_cents INTEGER,
  contact TEXT,
  detail_url TEXT,
  documents TEXT,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX opportunities_changed_at ON opportunities (changed_at);
CREATE INDEX opportunities_first_seen_at ON opportunities (first_seen_at);
CREATE INDEX opportunities_due_at ON opportunities (due_at);
CREATE INDEX opportunities_status_due ON opportunities (status, due_at);
CREATE INDEX opportunities_agency_id ON opportunities (agency_id);
CREATE INDEX opportunities_questcdn_id ON opportunities (questcdn_id);

CREATE TABLE contract_awards (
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
  title TEXT,
  contract_number TEXT,
  state_project_number TEXT,
  opportunity_source_record_id TEXT,
  awardee_name TEXT,
  awardee_name_norm TEXT,
  awardee_ref TEXT,
  award_cents INTEGER,
  awarded_on TEXT,
  bid_opened_on TEXT,
  award_text TEXT,
  UNIQUE (source_id, source_record_id)
);

CREATE INDEX contract_awards_changed_at ON contract_awards (changed_at);
CREATE INDEX contract_awards_first_seen_at ON contract_awards (first_seen_at);
CREATE INDEX contract_awards_awardee_name_norm ON contract_awards (awardee_name_norm);
CREATE INDEX contract_awards_awarded_on ON contract_awards (awarded_on);

CREATE TABLE award_bidders (
  id INTEGER PRIMARY KEY,
  source_id TEXT NOT NULL,
  award_id INTEGER REFERENCES contract_awards (id) ON DELETE CASCADE,
  opportunity_id INTEGER REFERENCES opportunities (id) ON DELETE CASCADE,
  rank INTEGER,
  bidder_name TEXT NOT NULL,
  bidder_name_norm TEXT,
  bidder_ref TEXT,
  bid_cents INTEGER,
  CHECK ((award_id IS NULL) != (opportunity_id IS NULL))
);

CREATE INDEX award_bidders_award_id ON award_bidders (award_id);
CREATE INDEX award_bidders_opportunity_id ON award_bidders (opportunity_id);
CREATE INDEX award_bidders_bidder_name_norm ON award_bidders (bidder_name_norm);
