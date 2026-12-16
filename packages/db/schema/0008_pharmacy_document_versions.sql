-- Task 5.1: optimistic edit versions for pharmacy identity and document-template settings.
-- The values themselves already live in pharmacies/settings; these columns only prevent stale edits.
ALTER TABLE pharmacies ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1);
ALTER TABLE settings ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1);
