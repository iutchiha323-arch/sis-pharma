-- Reverts 0004. Only removes triggers: no business data and no audit rows are touched.
DROP TRIGGER IF EXISTS audit_events_require_chain;
DROP TRIGGER IF EXISTS audit_events_require_signature;
