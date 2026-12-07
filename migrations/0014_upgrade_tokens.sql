ALTER TABLE customers ADD COLUMN upgrade_token TEXT;

-- SQLite has no base64, so existing customers get the same 32 random bytes as hex; new ones get base64url.
UPDATE customers SET upgrade_token = lower(hex(randomblob(32))) WHERE upgrade_token IS NULL;

CREATE UNIQUE INDEX customers_upgrade_token ON customers (upgrade_token);
