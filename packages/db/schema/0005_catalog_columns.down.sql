-- Reverts 0005. The guard below refuses the rollback (and changes nothing) while any catalog entry is inactive,
-- because dropping `status` would silently turn it back into an active one.
-- Without inactive entries only derived columns are dropped (row_version, search_text) and no entry is lost.
CREATE TEMP TABLE _catalog_down_guard (ok INTEGER NOT NULL CHECK (ok = 1));
INSERT INTO _catalog_down_guard
SELECT CASE WHEN EXISTS (SELECT 1 FROM medicine_catalog_entries WHERE status <> 'active') THEN 0 ELSE 1 END;
DROP TABLE _catalog_down_guard;

DROP TRIGGER IF EXISTS medicine_catalog_entries_no_delete;
DROP TRIGGER IF EXISTS medicine_catalog_entries_keep_fields;
DROP TRIGGER IF EXISTS medicine_catalog_entries_require_fields;
DROP INDEX IF EXISTS idx_catalog_entries_barcode;
DROP INDEX IF EXISTS idx_catalog_entries_status_brand;
DROP INDEX IF EXISTS idx_catalog_entries_brand;
ALTER TABLE medicine_catalog_entries DROP COLUMN search_text;
ALTER TABLE medicine_catalog_entries DROP COLUMN row_version;
ALTER TABLE medicine_catalog_entries DROP COLUMN status;
