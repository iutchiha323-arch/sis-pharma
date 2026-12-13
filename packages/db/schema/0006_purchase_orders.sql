-- Task 4.16.1: purchase requests and purchase orders (tables only).
-- Nothing here touches an existing table, and no row is inserted. The storage layer is 4.16.2, the status steps and the
-- request -> order conversion are 4.16.3, the link to goods receipt is 4.16.4 (it will add a column to `purchases` in 0007).
--
-- A purchase request is an internal "we need these items" note (the supplier is optional).
-- A purchase order is addressed to one supplier (it may come from a request, or stand alone).
-- Both follow the pattern of `purchases`: they start as draft, the lines can change only while the parent is draft,
-- nothing is physically deleted, and a posted record cannot be edited.
-- Order lines have no received quantity yet: partial receipt is task 4.17 and will decide how to record it.

CREATE TABLE purchase_requests (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  request_no TEXT NOT NULL CHECK (length(trim(request_no)) > 0),
  business_date TEXT NOT NULL CHECK (business_date IS date(business_date, '+0 days')),
  supplier_id TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','converted','cancelled')),
  approved_at INTEGER CHECK (approved_at IS NULL OR approved_at > 0),
  approved_by TEXT,
  cancel_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, supplier_id) REFERENCES suppliers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, approved_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, request_no),
  CHECK (status NOT IN ('approved','converted') OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)),
  CHECK (status <> 'cancelled' OR length(trim(ifnull(cancel_reason,''))) > 0)
) STRICT;

CREATE TABLE purchase_request_items (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  purchase_request_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_unit_id TEXT,
  unit_quantity INTEGER NOT NULL CHECK (unit_quantity > 0),
  unit_factor INTEGER NOT NULL CHECK (unit_factor > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  note TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, purchase_request_id) REFERENCES purchase_requests(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id, product_unit_id) REFERENCES product_units(pharmacy_id, product_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (quantity = unit_quantity * unit_factor)
) STRICT;

CREATE TABLE purchase_orders (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  order_no TEXT NOT NULL CHECK (length(trim(order_no)) > 0),
  business_date TEXT NOT NULL CHECK (business_date IS date(business_date, '+0 days')),
  expected_date TEXT CHECK (expected_date IS NULL OR (expected_date IS date(expected_date, '+0 days') AND expected_date >= business_date)),
  supplier_id TEXT NOT NULL,
  request_id TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax INTEGER NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  note TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','partially_received','received','cancelled')),
  approved_at INTEGER CHECK (approved_at IS NULL OR approved_at > 0),
  approved_by TEXT,
  cancel_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, supplier_id) REFERENCES suppliers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, request_id) REFERENCES purchase_requests(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, approved_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, order_no),
  CHECK (total = subtotal - discount + tax),
  CHECK (status NOT IN ('approved','partially_received','received') OR (approved_at IS NOT NULL AND approved_by IS NOT NULL)),
  CHECK (status <> 'cancelled' OR length(trim(ifnull(cancel_reason,''))) > 0)
) STRICT;

CREATE TABLE purchase_order_items (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  purchase_order_id TEXT NOT NULL,
  request_item_id TEXT,
  product_id TEXT NOT NULL,
  product_unit_id TEXT,
  unit_quantity INTEGER NOT NULL CHECK (unit_quantity > 0),
  unit_factor INTEGER NOT NULL CHECK (unit_factor > 0),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER NOT NULL CHECK (unit_price >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax INTEGER NOT NULL DEFAULT 0 CHECK (tax >= 0),
  line_total INTEGER NOT NULL CHECK (line_total >= 0),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, purchase_order_id) REFERENCES purchase_orders(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, request_item_id) REFERENCES purchase_request_items(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id, product_unit_id) REFERENCES product_units(pharmacy_id, product_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (quantity = unit_quantity * unit_factor),
  CHECK (line_total = unit_quantity * unit_price - discount + tax)
) STRICT;

-- Indexes on every foreign key and on the lists the screens will show.
CREATE INDEX ix_purchase_requests_supplier_id ON purchase_requests(pharmacy_id, supplier_id);
CREATE INDEX ix_purchase_requests_status ON purchase_requests(pharmacy_id, status, business_date);
CREATE INDEX ix_purchase_request_items_request_id ON purchase_request_items(pharmacy_id, purchase_request_id);
CREATE INDEX ix_purchase_request_items_product_id ON purchase_request_items(pharmacy_id, product_id);
CREATE INDEX ix_purchase_orders_supplier_id ON purchase_orders(pharmacy_id, supplier_id);
CREATE INDEX ix_purchase_orders_request_id ON purchase_orders(pharmacy_id, request_id);
CREATE INDEX ix_purchase_orders_status ON purchase_orders(pharmacy_id, status, business_date);
CREATE INDEX ix_purchase_order_items_order_id ON purchase_order_items(pharmacy_id, purchase_order_id);
CREATE INDEX ix_purchase_order_items_request_item_id ON purchase_order_items(pharmacy_id, request_item_id);
CREATE INDEX ix_purchase_order_items_product_id ON purchase_order_items(pharmacy_id, product_id);

-- No physical delete (a request or an order is cancelled with a reason, never removed).
CREATE TRIGGER purchase_requests_no_delete BEFORE DELETE ON purchase_requests
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER purchase_orders_no_delete BEFORE DELETE ON purchase_orders
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;

-- A new record always starts as a draft.
CREATE TRIGGER purchase_requests_start_draft BEFORE INSERT ON purchase_requests
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'must_start_as_draft'); END;
CREATE TRIGGER purchase_orders_start_draft BEFORE INSERT ON purchase_orders
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'must_start_as_draft'); END;

-- Only impossible moves are refused here (the full step list is task 4.16.3):
-- a finished record never changes status again, nothing goes back to draft, approval only from draft,
-- "converted" only from approved, and receipt states only from an approved order.
CREATE TRIGGER purchase_requests_status_flow BEFORE UPDATE OF status ON purchase_requests
WHEN OLD.status IN ('converted','cancelled')
  OR (NEW.status <> OLD.status AND (
    NEW.status = 'draft'
    OR (NEW.status = 'approved' AND OLD.status <> 'draft')
    OR (NEW.status = 'converted' AND OLD.status <> 'approved')))
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER purchase_orders_status_flow BEFORE UPDATE OF status ON purchase_orders
WHEN OLD.status IN ('received','cancelled')
  OR (NEW.status <> OLD.status AND (
    NEW.status = 'draft'
    OR (NEW.status = 'approved' AND OLD.status <> 'draft')
    OR (NEW.status IN ('partially_received','received') AND OLD.status NOT IN ('approved','partially_received'))))
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;

-- Once a record is no longer a draft its main fields cannot change.
CREATE TRIGGER purchase_requests_frozen BEFORE UPDATE OF id,pharmacy_id,business_date,created_at,created_by,request_no,supplier_id ON purchase_requests
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
CREATE TRIGGER purchase_orders_frozen BEFORE UPDATE OF id,pharmacy_id,business_date,expected_date,created_at,created_by,order_no,supplier_id,request_id,subtotal,discount,tax,total ON purchase_orders
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;

-- Lines can be added, changed or removed only while the parent is a draft.
CREATE TRIGGER purchase_request_items_draft_insert BEFORE INSERT ON purchase_request_items
WHEN (SELECT status FROM purchase_requests WHERE id = NEW.purchase_request_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_request_items_draft_update BEFORE UPDATE ON purchase_request_items
WHEN (SELECT status FROM purchase_requests WHERE id = OLD.purchase_request_id) <> 'draft' OR (SELECT status FROM purchase_requests WHERE id = NEW.purchase_request_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_request_items_draft_delete BEFORE DELETE ON purchase_request_items
WHEN (SELECT status FROM purchase_requests WHERE id = OLD.purchase_request_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_order_items_draft_insert BEFORE INSERT ON purchase_order_items
WHEN (SELECT status FROM purchase_orders WHERE id = NEW.purchase_order_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_order_items_draft_update BEFORE UPDATE ON purchase_order_items
WHEN (SELECT status FROM purchase_orders WHERE id = OLD.purchase_order_id) <> 'draft' OR (SELECT status FROM purchase_orders WHERE id = NEW.purchase_order_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_order_items_draft_delete BEFORE DELETE ON purchase_order_items
WHEN (SELECT status FROM purchase_orders WHERE id = OLD.purchase_order_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
