-- Reverts 0006. The guard below refuses the rollback (and changes nothing) while any request or order exists,
-- because dropping the tables would destroy business data. On a database with no such rows it only removes what 0006 added.
CREATE TEMP TABLE _purchase_orders_down_guard (ok INTEGER NOT NULL CHECK (ok = 1));
INSERT INTO _purchase_orders_down_guard
SELECT CASE WHEN
  EXISTS (SELECT 1 FROM purchase_requests) OR EXISTS (SELECT 1 FROM purchase_request_items) OR
  EXISTS (SELECT 1 FROM purchase_orders) OR EXISTS (SELECT 1 FROM purchase_order_items)
THEN 0 ELSE 1 END;
DROP TABLE _purchase_orders_down_guard;

DROP TABLE purchase_order_items;
DROP TABLE purchase_orders;
DROP TABLE purchase_request_items;
DROP TABLE purchase_requests;
