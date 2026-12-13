-- Refused while any invoice is linked to an order.
CREATE TEMP TABLE _order_link_down_guard (ok INTEGER NOT NULL CHECK (ok = 1));
INSERT INTO _order_link_down_guard SELECT CASE WHEN EXISTS (SELECT 1 FROM purchases WHERE order_id IS NOT NULL) THEN 0 ELSE 1 END;
DROP TABLE _order_link_down_guard;
DROP TRIGGER purchases_order_fixed;
DROP TRIGGER purchases_order_link;
DROP INDEX ux_purchases_order_draft;
DROP INDEX ix_purchases_order_id;
ALTER TABLE purchases DROP COLUMN order_id;
