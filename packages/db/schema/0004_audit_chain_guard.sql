-- Task 2.8.2.6.2: the database itself refuses an unsigned audit row.
-- A new row must carry hmac and hmac_version (the columns added by 0003); otherwise the insert is aborted
-- with the stable message 'audit_unsigned'.
-- Scope: INSERT only. Rows written before this migration stay as they are (unsigned legacy rows are not touched),
-- and audit_events stays append-only through the triggers of 0001.
-- Not checked here: the HMAC value itself (the key lives outside the database, verified in 2.8.3) and the
-- chain links (seq / prev_hmac, added to this file in 2.8.2.6.3).
CREATE TRIGGER audit_events_require_signature BEFORE INSERT ON audit_events
WHEN NEW.hmac IS NULL OR NEW.hmac_version IS NULL
BEGIN SELECT RAISE(ABORT, 'audit_unsigned'); END;
