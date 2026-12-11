-- Task 2.8.2.6.2: the database itself refuses an unsigned audit row.
-- A new row must carry hmac and hmac_version (the columns added by 0003); otherwise the insert is aborted
-- with the stable message 'audit_unsigned'.
-- Scope: INSERT only. Rows written before this migration stay as they are (unsigned legacy rows are not touched),
-- and audit_events stays append-only through the triggers of 0001.
-- Not checked here: the HMAC value itself (the key lives outside the database, verified in 2.8.3) and the
-- chain links (seq / prev_hmac, checked by the second trigger below, 2.8.2.6.3).
CREATE TRIGGER audit_events_require_signature BEFORE INSERT ON audit_events
WHEN NEW.hmac IS NULL OR NEW.hmac_version IS NULL
BEGIN SELECT RAISE(ABORT, 'audit_unsigned'); END;

-- Task 2.8.2.6.3: the database itself refuses a row that does not continue its pharmacy's chain.
-- Checked only for signed rows (unsigned rows are already refused above with audit_unsigned, so the two messages never compete):
--   seq        must be the last seq of the SAME pharmacy + 1 (1 for its first row);
--   prev_hmac  must equal the hmac of that last row (NULL for the first row, and NULL after an old unsigned row).
-- A duplicate or skipped seq, a wrong prev_hmac, or another pharmacy's hmac all end with 'audit_chain_broken'.
-- Not checked here: the HMAC value itself (the key lives outside the database, verified in 2.8.3).
CREATE TRIGGER audit_events_require_chain BEFORE INSERT ON audit_events
WHEN NEW.hmac IS NOT NULL AND NEW.hmac_version IS NOT NULL
BEGIN
  SELECT RAISE(ABORT, 'audit_chain_broken')
  WHERE NEW.seq IS NOT (SELECT COALESCE(MAX(seq), 0) + 1 FROM audit_events WHERE pharmacy_id = NEW.pharmacy_id)
     OR NEW.prev_hmac IS NOT (SELECT hmac FROM audit_events WHERE pharmacy_id = NEW.pharmacy_id ORDER BY seq DESC LIMIT 1);
END;
