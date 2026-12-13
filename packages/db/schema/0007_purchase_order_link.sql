-- Task 4.16.4: a purchase invoice may come from an approved purchase order.
ALTER TABLE purchases ADD COLUMN order_id TEXT;
CREATE INDEX ix_purchases_order_id ON purchases(pharmacy_id, order_id);
-- One open draft per order. Several COMPLETED invoices stay possible (partial receipt, 4.17).
CREATE UNIQUE INDEX ux_purchases_order_draft ON purchases(order_id) WHERE order_id IS NOT NULL AND status = 'draft';
CREATE TRIGGER purchases_order_link BEFORE INSERT ON purchases
WHEN NEW.order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM purchase_orders o WHERE o.id = NEW.order_id
  AND o.pharmacy_id = NEW.pharmacy_id AND o.supplier_id = NEW.supplier_id AND o.status IN ('approved','partially_received'))
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER purchases_order_fixed BEFORE UPDATE OF order_id, supplier_id ON purchases
WHEN OLD.order_id IS NOT NEW.order_id OR (OLD.order_id IS NOT NULL AND OLD.supplier_id IS NOT NEW.supplier_id)
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
