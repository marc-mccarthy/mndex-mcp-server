CREATE TABLE customers (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL,
  plan TEXT NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'pro', 'business')),
  stripe_customer_id TEXT UNIQUE,
  stripe_subscription_id TEXT,
  webhook_url TEXT,
  webhook_secret TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX customers_email ON customers (email);

CREATE TABLE api_keys (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  key_hash TEXT NOT NULL UNIQUE,
  key_prefix TEXT NOT NULL,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);

CREATE INDEX api_keys_customer ON api_keys (customer_id);

CREATE TABLE usage (
  subject TEXT NOT NULL,
  day TEXT NOT NULL,
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (subject, day)
);

CREATE TABLE watch_items (
  id INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customers (id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('license_number', 'contractor_name', 'parcel_pin', 'bid_search', 'permit_search')),
  value TEXT NOT NULL,
  county TEXT,
  city TEXT,
  created_at TEXT NOT NULL,
  checked_at TEXT
);

CREATE UNIQUE INDEX watch_items_unique ON watch_items (customer_id, kind, value, coalesce(county, ''), coalesce(city, ''));
