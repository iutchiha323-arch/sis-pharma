-- Task 2.8.1: HMAC chain columns for audit_events.
-- Columns only. Computing and writing the HMAC is task 2.8.2; verifying it is 2.8.3.
-- Rows written before this migration keep NULL (unsigned legacy rows): audit_events is
-- append-only, so they cannot be back-filled.
-- hmac / prev_hmac: lowercase hex of HMAC-SHA-256 (64 characters).
-- hmac_version: version of the signing scheme/key, so the key can be rotated later.
ALTER TABLE audit_events ADD COLUMN prev_hmac TEXT
  CHECK (prev_hmac IS NULL OR (length(prev_hmac) = 64 AND prev_hmac NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE audit_events ADD COLUMN hmac TEXT
  CHECK (hmac IS NULL OR (length(hmac) = 64 AND hmac NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE audit_events ADD COLUMN hmac_version INTEGER
  CHECK (hmac_version IS NULL OR hmac_version >= 1);
