-- Task 4.7.1: foundation of the global medicine catalog (medicine_catalog_entries).
-- The catalog stays global (no pharmacy_id) and fully separate from stock. This migration only adds what the
-- catalog operations of 4.7.2-4.7.4 need; it adds NO medicine data (rule 7: never invent medicine data).
--
-- New columns (existing rows, if any, get the defaults):
--   status       'active' | 'inactive'. An entry is never deleted, only made inactive.
--   row_version  starts at 1; an edit made on a stale copy is refused by the core (task 4.7.3).
--   search_text  the normalized text the search looks at. Written by the core (same normalization as product search, 4.4).
--                Old rows are backfilled below with a simple lower-case copy; the core rewrites it on the next edit.
ALTER TABLE medicine_catalog_entries ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive'));
ALTER TABLE medicine_catalog_entries ADD COLUMN row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1);
ALTER TABLE medicine_catalog_entries ADD COLUMN search_text TEXT NOT NULL DEFAULT '';

UPDATE medicine_catalog_entries
SET search_text = lower(
  brand_name || COALESCE(' ' || generic_name, '') || COALESCE(' ' || active_ingredient, '') ||
  COALESCE(' ' || manufacturer, '') || COALESCE(' ' || barcode, '')
);

CREATE INDEX idx_catalog_entries_brand ON medicine_catalog_entries (brand_name);
CREATE INDEX idx_catalog_entries_status_brand ON medicine_catalog_entries (status, brand_name);
CREATE INDEX idx_catalog_entries_barcode ON medicine_catalog_entries (barcode) WHERE barcode IS NOT NULL;

-- The database itself refuses an entry without a brand name or without a source (the source must always be known).
CREATE TRIGGER medicine_catalog_entries_require_fields BEFORE INSERT ON medicine_catalog_entries
WHEN length(trim(NEW.brand_name)) = 0 OR length(trim(NEW.source)) = 0
BEGIN SELECT RAISE(ABORT, 'catalog_entry_invalid'); END;
CREATE TRIGGER medicine_catalog_entries_keep_fields BEFORE UPDATE OF brand_name, source ON medicine_catalog_entries
WHEN length(trim(NEW.brand_name)) = 0 OR length(trim(NEW.source)) = 0
BEGIN SELECT RAISE(ABORT, 'catalog_entry_invalid'); END;

-- Like products: no physical delete. Make the entry inactive instead.
CREATE TRIGGER medicine_catalog_entries_no_delete BEFORE DELETE ON medicine_catalog_entries
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
