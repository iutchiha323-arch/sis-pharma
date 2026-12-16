-- Reverts only derived concurrency counters; pharmacy identity and setting values remain intact.
ALTER TABLE settings DROP COLUMN row_version;
ALTER TABLE pharmacies DROP COLUMN row_version;
