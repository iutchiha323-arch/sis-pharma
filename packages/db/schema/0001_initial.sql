-- SIS PHARMA — Stage 2.2 initial schema (groups A+B+C).
-- Required on EVERY connection: PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON;
-- (without recursive_triggers, INSERT OR REPLACE bypasses the no-delete triggers).

CREATE TABLE schema_migrations (
  version INTEGER NOT NULL PRIMARY KEY CHECK (version > 0),
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL
) STRICT;

CREATE TABLE pharmacies (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  currency_code TEXT NOT NULL CHECK (currency_code GLOB '[A-Z][A-Z][A-Z]'),
  address TEXT,
  phone TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at)
) STRICT;

CREATE TABLE devices (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('android','windows','web')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE users (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  username TEXT NOT NULL COLLATE NOCASE CHECK (length(trim(username)) > 0),
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL CHECK (password_hash GLOB '$argon2id$*'),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled','locked')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, username)
) STRICT;

CREATE TABLE roles (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL,
  description TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, name)
) STRICT;

CREATE TABLE permissions (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  code TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at)
) STRICT;

CREATE TABLE role_permissions (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  role_id TEXT NOT NULL,
  permission_id TEXT NOT NULL REFERENCES permissions(id),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  created_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, role_id) REFERENCES roles(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (role_id, permission_id)
) STRICT;

CREATE TABLE user_roles (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  user_id TEXT NOT NULL,
  role_id TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  created_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, user_id) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, role_id) REFERENCES roles(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (user_id, role_id)
) STRICT;

CREATE TABLE user_sessions (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  user_id TEXT NOT NULL,
  device_id TEXT,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, user_id) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, device_id) REFERENCES devices(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (expires_at > created_at)
) STRICT;

CREATE TABLE login_attempts (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  user_id TEXT,
  username TEXT NOT NULL,
  succeeded INTEGER NOT NULL CHECK (succeeded IN (0,1)),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  created_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, user_id) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE audit_events (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  seq INTEGER NOT NULL CHECK (seq > 0),
  user_id TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('success','failure','denied')),
  metadata TEXT CHECK (metadata IS NULL OR json_valid(metadata)),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  created_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, user_id) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, seq)
) STRICT;

CREATE TABLE settings (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, key)
) STRICT;

CREATE TABLE medicine_catalog_entries (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  brand_name TEXT NOT NULL,
  generic_name TEXT,
  active_ingredient TEXT,
  strength TEXT,
  dosage_form TEXT,
  package_size TEXT,
  manufacturer TEXT,
  country TEXT,
  barcode TEXT,
  classification TEXT,
  source TEXT NOT NULL,
  source_updated_at INTEGER,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at)
) STRICT;

CREATE TABLE categories (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, name)
) STRICT;

CREATE TABLE products (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  catalog_entry_id TEXT REFERENCES medicine_catalog_entries(id),
  category_id TEXT,
  is_custom INTEGER NOT NULL DEFAULT 0 CHECK (is_custom IN (0,1)),
  sku TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  base_unit TEXT NOT NULL,
  purchase_price INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price >= 0),
  selling_price INTEGER NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  min_stock INTEGER NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  max_stock INTEGER CHECK (max_stock IS NULL OR max_stock >= min_stock),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, category_id) REFERENCES categories(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, sku)
) STRICT;

CREATE TABLE product_units (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  product_id TEXT NOT NULL,
  name TEXT NOT NULL,
  factor INTEGER NOT NULL CHECK (factor > 0),
  selling_price INTEGER NOT NULL DEFAULT 0 CHECK (selling_price >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (product_id, name),
  UNIQUE (pharmacy_id, product_id, id)
) STRICT;

CREATE TABLE product_barcodes (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  product_id TEXT NOT NULL,
  product_unit_id TEXT,
  barcode TEXT NOT NULL CHECK (length(barcode) > 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id, product_unit_id) REFERENCES product_units(pharmacy_id, product_id, id)
) STRICT;

CREATE TABLE storage_locations (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('shelf','cabinet','section','drawer','storage')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, name)
) STRICT;

CREATE TABLE batches (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  product_id TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  expiry_date TEXT NOT NULL CHECK (expiry_date IS date(expiry_date, '+0 days')),
  unit_cost INTEGER NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, product_id, batch_no, expiry_date),
  UNIQUE (pharmacy_id, product_id, id)
) STRICT;

CREATE TABLE inventory_balances (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  product_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  location_id TEXT,
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, location_id) REFERENCES storage_locations(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id, batch_id) REFERENCES batches(pharmacy_id, product_id, id)
) STRICT;

CREATE TABLE inventory_movements (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  product_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  location_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('sale','purchase_receive','return_in','return_out','adjustment','expiry_writeoff','transfer')),
  quantity INTEGER NOT NULL CHECK (quantity <> 0),
  reference_type TEXT,
  reference_id TEXT,
  reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  created_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, location_id) REFERENCES storage_locations(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id, batch_id) REFERENCES batches(pharmacy_id, product_id, id),
  CHECK (type NOT IN ('purchase_receive','return_in') OR quantity > 0),
  CHECK (type NOT IN ('sale','return_out','expiry_writeoff') OR quantity < 0),
  CHECK (type NOT IN ('adjustment','expiry_writeoff') OR length(trim(ifnull(reason,''))) > 0)
) STRICT;

CREATE TABLE suppliers (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone TEXT,
  address TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE customers (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  phone TEXT,
  address TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE cash_registers (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (pharmacy_id, name)
) STRICT;

CREATE TABLE shifts (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  cash_register_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  opening_amount INTEGER NOT NULL DEFAULT 0 CHECK (opening_amount >= 0),
  closing_amount INTEGER CHECK (closing_amount >= 0),
  closed_at INTEGER,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, cash_register_id) REFERENCES cash_registers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, user_id) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK ((status = 'closed') = (closed_at IS NOT NULL AND closing_amount IS NOT NULL))
) STRICT;

CREATE TABLE sales (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  invoice_no TEXT NOT NULL,
  business_date TEXT NOT NULL CHECK (business_date IS date(business_date, '+0 days')),
  customer_id TEXT,
  seller_id TEXT NOT NULL,
  shift_id TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax INTEGER NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed','void')),
  void_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, customer_id) REFERENCES customers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, seller_id) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, shift_id) REFERENCES shifts(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (total = subtotal - discount + tax),
  CHECK (status <> 'void' OR length(trim(ifnull(void_reason,''))) > 0),
  UNIQUE (pharmacy_id, invoice_no)
) STRICT;

CREATE TABLE sale_items (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  sale_id TEXT NOT NULL,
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
  FOREIGN KEY (pharmacy_id, sale_id) REFERENCES sales(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (quantity = unit_quantity * unit_factor),
  CHECK (line_total = unit_quantity * unit_price - discount + tax),
  FOREIGN KEY (pharmacy_id, product_id, product_unit_id) REFERENCES product_units(pharmacy_id, product_id, id)
) STRICT;

CREATE TABLE sale_item_batches (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  sale_item_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, sale_item_id) REFERENCES sale_items(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, batch_id) REFERENCES batches(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  UNIQUE (sale_item_id, batch_id)
) STRICT;

CREATE TABLE sale_returns (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  sale_id TEXT NOT NULL,
  shift_id TEXT,
  business_date TEXT NOT NULL CHECK (business_date IS date(business_date, '+0 days')),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed','void')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  void_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, sale_id) REFERENCES sales(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, shift_id) REFERENCES shifts(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE sale_return_items (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  sale_return_id TEXT NOT NULL,
  sale_item_batch_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, sale_return_id) REFERENCES sale_returns(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, sale_item_batch_id) REFERENCES sale_item_batches(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE purchases (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  invoice_no TEXT NOT NULL,
  business_date TEXT NOT NULL CHECK (business_date IS date(business_date, '+0 days')),
  supplier_id TEXT NOT NULL,
  subtotal INTEGER NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount INTEGER NOT NULL DEFAULT 0 CHECK (discount >= 0),
  tax INTEGER NOT NULL DEFAULT 0 CHECK (tax >= 0),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed','void')),
  void_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, supplier_id) REFERENCES suppliers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (total = subtotal - discount + tax),
  CHECK (status <> 'void' OR length(trim(ifnull(void_reason,''))) > 0),
  UNIQUE (pharmacy_id, supplier_id, invoice_no)
) STRICT;

CREATE TABLE purchase_items (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  purchase_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  product_unit_id TEXT,
  batch_id TEXT NOT NULL,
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
  FOREIGN KEY (pharmacy_id, purchase_id) REFERENCES purchases(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, product_id) REFERENCES products(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (quantity = unit_quantity * unit_factor),
  CHECK (line_total = unit_quantity * unit_price - discount + tax),
  FOREIGN KEY (pharmacy_id, product_id, product_unit_id) REFERENCES product_units(pharmacy_id, product_id, id),
  FOREIGN KEY (pharmacy_id, product_id, batch_id) REFERENCES batches(pharmacy_id, product_id, id)
) STRICT;

CREATE TABLE purchase_returns (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  purchase_id TEXT NOT NULL,
  business_date TEXT NOT NULL CHECK (business_date IS date(business_date, '+0 days')),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','completed','void')),
  reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
  void_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, purchase_id) REFERENCES purchases(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE purchase_return_items (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  purchase_return_id TEXT NOT NULL,
  purchase_item_id TEXT NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  amount INTEGER NOT NULL CHECK (amount >= 0),
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, purchase_return_id) REFERENCES purchase_returns(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, purchase_item_id) REFERENCES purchase_items(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

CREATE TABLE payments (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  method TEXT NOT NULL CHECK (method IN ('cash','card','bank_transfer','wallet','other')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  sale_id TEXT,
  purchase_id TEXT,
  customer_id TEXT,
  supplier_id TEXT,
  shift_id TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted','void')),
  void_reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at),
  created_by TEXT,
  updated_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, sale_id) REFERENCES sales(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, purchase_id) REFERENCES purchases(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, customer_id) REFERENCES customers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, supplier_id) REFERENCES suppliers(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, shift_id) REFERENCES shifts(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, updated_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id),
  CHECK (coalesce(sale_id, purchase_id, customer_id, supplier_id) IS NOT NULL),
  CHECK (sale_id IS NULL OR purchase_id IS NULL),
  CHECK (customer_id IS NULL OR supplier_id IS NULL),
  CHECK (status <> 'void' OR length(trim(ifnull(void_reason,''))) > 0)
) STRICT;

CREATE TABLE cash_movements (
  id TEXT NOT NULL PRIMARY KEY CHECK (length(id) = 36),
  pharmacy_id TEXT NOT NULL REFERENCES pharmacies(id),
  shift_id TEXT NOT NULL,
  payment_id TEXT,
  type TEXT NOT NULL CHECK (type IN ('sale','refund','purchase','expense','deposit','withdrawal','correction')),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  reason TEXT,
  created_at INTEGER NOT NULL CHECK (created_at > 0),
  created_by TEXT,
  row_version INTEGER NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  origin_device_id TEXT,
  FOREIGN KEY (pharmacy_id, shift_id) REFERENCES shifts(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, payment_id) REFERENCES payments(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, created_by) REFERENCES users(pharmacy_id, id),
  FOREIGN KEY (pharmacy_id, origin_device_id) REFERENCES devices(pharmacy_id, id),
  UNIQUE (pharmacy_id, id)
) STRICT;

-- Indexes
CREATE INDEX ix_role_permissions_role_id ON role_permissions(pharmacy_id, role_id);
CREATE INDEX ix_user_roles_user_id ON user_roles(pharmacy_id, user_id);
CREATE INDEX ix_user_roles_role_id ON user_roles(pharmacy_id, role_id);
CREATE INDEX ix_user_sessions_user_id ON user_sessions(pharmacy_id, user_id);
CREATE INDEX ix_user_sessions_device_id ON user_sessions(pharmacy_id, device_id);
CREATE INDEX ix_login_attempts_user_id ON login_attempts(pharmacy_id, user_id);
CREATE INDEX ix_audit_events_user_id ON audit_events(pharmacy_id, user_id);
CREATE INDEX ix_products_category_id ON products(pharmacy_id, category_id);
CREATE INDEX ix_product_units_product_id ON product_units(pharmacy_id, product_id);
CREATE INDEX ix_product_barcodes_product_id ON product_barcodes(pharmacy_id, product_id);
CREATE INDEX ix_batches_product_id ON batches(pharmacy_id, product_id);
CREATE INDEX ix_inventory_balances_location_id ON inventory_balances(pharmacy_id, location_id);
CREATE INDEX ix_inventory_movements_location_id ON inventory_movements(pharmacy_id, location_id);
CREATE INDEX ix_shifts_cash_register_id ON shifts(pharmacy_id, cash_register_id);
CREATE INDEX ix_shifts_user_id ON shifts(pharmacy_id, user_id);
CREATE INDEX ix_sales_customer_id ON sales(pharmacy_id, customer_id);
CREATE INDEX ix_sales_seller_id ON sales(pharmacy_id, seller_id);
CREATE INDEX ix_sales_shift_id ON sales(pharmacy_id, shift_id);
CREATE INDEX ix_sale_items_sale_id ON sale_items(pharmacy_id, sale_id);
CREATE INDEX ix_sale_items_product_id ON sale_items(pharmacy_id, product_id);
CREATE INDEX ix_sale_item_batches_sale_item_id ON sale_item_batches(pharmacy_id, sale_item_id);
CREATE INDEX ix_sale_item_batches_batch_id ON sale_item_batches(pharmacy_id, batch_id);
CREATE INDEX ix_sale_returns_sale_id ON sale_returns(pharmacy_id, sale_id);
CREATE INDEX ix_sale_returns_shift_id ON sale_returns(pharmacy_id, shift_id);
CREATE INDEX ix_sale_return_items_sale_return_id ON sale_return_items(pharmacy_id, sale_return_id);
CREATE INDEX ix_sale_return_items_sale_item_batch_id ON sale_return_items(pharmacy_id, sale_item_batch_id);
CREATE INDEX ix_purchases_supplier_id ON purchases(pharmacy_id, supplier_id);
CREATE INDEX ix_purchase_items_purchase_id ON purchase_items(pharmacy_id, purchase_id);
CREATE INDEX ix_purchase_items_product_id ON purchase_items(pharmacy_id, product_id);
CREATE INDEX ix_purchase_returns_purchase_id ON purchase_returns(pharmacy_id, purchase_id);
CREATE INDEX ix_purchase_return_items_purchase_return_id ON purchase_return_items(pharmacy_id, purchase_return_id);
CREATE INDEX ix_purchase_return_items_purchase_item_id ON purchase_return_items(pharmacy_id, purchase_item_id);
CREATE INDEX ix_payments_sale_id ON payments(pharmacy_id, sale_id);
CREATE INDEX ix_payments_purchase_id ON payments(pharmacy_id, purchase_id);
CREATE INDEX ix_payments_customer_id ON payments(pharmacy_id, customer_id);
CREATE INDEX ix_payments_supplier_id ON payments(pharmacy_id, supplier_id);
CREATE INDEX ix_payments_shift_id ON payments(pharmacy_id, shift_id);
CREATE INDEX ix_cash_movements_shift_id ON cash_movements(pharmacy_id, shift_id);
CREATE INDEX ix_cash_movements_payment_id ON cash_movements(pharmacy_id, payment_id);
CREATE UNIQUE INDEX ux_barcode_active ON product_barcodes(pharmacy_id, barcode) WHERE status = 'active';
CREATE UNIQUE INDEX ux_balance ON inventory_balances(batch_id, ifnull(location_id, ''));
CREATE UNIQUE INDEX ux_shift_open ON shifts(cash_register_id) WHERE status = 'open';
CREATE INDEX ix_products_name ON products(pharmacy_id, name);
CREATE INDEX ix_batches_fefo ON batches(pharmacy_id, product_id, expiry_date);
CREATE INDEX ix_movements_product_time ON inventory_movements(pharmacy_id, product_id, created_at);
CREATE INDEX ix_sales_time ON sales(pharmacy_id, created_at);
CREATE INDEX ix_audit_time ON audit_events(pharmacy_id, created_at);

-- Integrity triggers
CREATE TRIGGER inventory_movements_no_update BEFORE UPDATE ON inventory_movements
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER inventory_movements_no_delete BEFORE DELETE ON inventory_movements
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER audit_events_no_update BEFORE UPDATE ON audit_events
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER audit_events_no_delete BEFORE DELETE ON audit_events
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER cash_movements_no_update BEFORE UPDATE ON cash_movements
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER cash_movements_no_delete BEFORE DELETE ON cash_movements
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER login_attempts_no_update BEFORE UPDATE ON login_attempts
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER login_attempts_no_delete BEFORE DELETE ON login_attempts
BEGIN SELECT RAISE(ABORT, 'append_only'); END;
CREATE TRIGGER batches_no_delete BEFORE DELETE ON batches
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER products_no_delete BEFORE DELETE ON products
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER sales_no_delete BEFORE DELETE ON sales
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER sale_returns_no_delete BEFORE DELETE ON sale_returns
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER purchases_no_delete BEFORE DELETE ON purchases
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER purchase_returns_no_delete BEFORE DELETE ON purchase_returns
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER payments_no_delete BEFORE DELETE ON payments
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER shifts_no_delete BEFORE DELETE ON shifts
BEGIN SELECT RAISE(ABORT, 'no_physical_delete'); END;
CREATE TRIGGER sales_start_draft BEFORE INSERT ON sales
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'must_start_as_draft'); END;
CREATE TRIGGER sales_status_flow BEFORE UPDATE OF status ON sales
WHEN OLD.status = 'void' OR (OLD.status = 'completed' AND NEW.status = 'draft')
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER sale_returns_start_draft BEFORE INSERT ON sale_returns
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'must_start_as_draft'); END;
CREATE TRIGGER sale_returns_status_flow BEFORE UPDATE OF status ON sale_returns
WHEN OLD.status = 'void' OR (OLD.status = 'completed' AND NEW.status = 'draft')
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER purchases_start_draft BEFORE INSERT ON purchases
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'must_start_as_draft'); END;
CREATE TRIGGER purchases_status_flow BEFORE UPDATE OF status ON purchases
WHEN OLD.status = 'void' OR (OLD.status = 'completed' AND NEW.status = 'draft')
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER purchase_returns_start_draft BEFORE INSERT ON purchase_returns
WHEN NEW.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'must_start_as_draft'); END;
CREATE TRIGGER purchase_returns_status_flow BEFORE UPDATE OF status ON purchase_returns
WHEN OLD.status = 'void' OR (OLD.status = 'completed' AND NEW.status = 'draft')
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER sales_frozen BEFORE UPDATE OF id,pharmacy_id,business_date,total,created_at,created_by,invoice_no,customer_id,seller_id,shift_id,subtotal,discount,tax ON sales
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
CREATE TRIGGER purchases_frozen BEFORE UPDATE OF id,pharmacy_id,business_date,total,created_at,created_by,invoice_no,supplier_id,subtotal,discount,tax ON purchases
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
CREATE TRIGGER sale_returns_frozen BEFORE UPDATE OF id,pharmacy_id,business_date,total,created_at,created_by,sale_id,shift_id,reason ON sale_returns
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
CREATE TRIGGER purchase_returns_frozen BEFORE UPDATE OF id,pharmacy_id,business_date,total,created_at,created_by,purchase_id,reason ON purchase_returns
WHEN OLD.status <> 'draft'
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
CREATE TRIGGER payments_frozen BEFORE UPDATE OF id,pharmacy_id,direction,method,amount,sale_id,purchase_id,customer_id,supplier_id,shift_id,created_at,created_by ON payments
BEGIN SELECT RAISE(ABORT, 'posted_record_is_immutable'); END;
CREATE TRIGGER payments_void_final BEFORE UPDATE OF status ON payments
WHEN OLD.status = 'void'
BEGIN SELECT RAISE(ABORT, 'invalid_status_change'); END;
CREATE TRIGGER sale_items_draft_insert BEFORE INSERT ON sale_items
WHEN (SELECT status FROM sales WHERE id = NEW.sale_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_items_draft_update BEFORE UPDATE ON sale_items
WHEN (SELECT status FROM sales WHERE id = OLD.sale_id) <> 'draft' OR (SELECT status FROM sales WHERE id = NEW.sale_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_items_draft_delete BEFORE DELETE ON sale_items
WHEN (SELECT status FROM sales WHERE id = OLD.sale_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_items_draft_insert BEFORE INSERT ON purchase_items
WHEN (SELECT status FROM purchases WHERE id = NEW.purchase_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_items_draft_update BEFORE UPDATE ON purchase_items
WHEN (SELECT status FROM purchases WHERE id = OLD.purchase_id) <> 'draft' OR (SELECT status FROM purchases WHERE id = NEW.purchase_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_items_draft_delete BEFORE DELETE ON purchase_items
WHEN (SELECT status FROM purchases WHERE id = OLD.purchase_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_return_items_draft_insert BEFORE INSERT ON sale_return_items
WHEN (SELECT status FROM sale_returns WHERE id = NEW.sale_return_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_return_items_draft_update BEFORE UPDATE ON sale_return_items
WHEN (SELECT status FROM sale_returns WHERE id = OLD.sale_return_id) <> 'draft' OR (SELECT status FROM sale_returns WHERE id = NEW.sale_return_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_return_items_draft_delete BEFORE DELETE ON sale_return_items
WHEN (SELECT status FROM sale_returns WHERE id = OLD.sale_return_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_return_items_draft_insert BEFORE INSERT ON purchase_return_items
WHEN (SELECT status FROM purchase_returns WHERE id = NEW.purchase_return_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_return_items_draft_update BEFORE UPDATE ON purchase_return_items
WHEN (SELECT status FROM purchase_returns WHERE id = OLD.purchase_return_id) <> 'draft' OR (SELECT status FROM purchase_returns WHERE id = NEW.purchase_return_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER purchase_return_items_draft_delete BEFORE DELETE ON purchase_return_items
WHEN (SELECT status FROM purchase_returns WHERE id = OLD.purchase_return_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_item_batches_draft_insert BEFORE INSERT ON sale_item_batches
WHEN (SELECT s.status FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.id = NEW.sale_item_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_item_batches_draft_update BEFORE UPDATE ON sale_item_batches
WHEN (SELECT s.status FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.id = OLD.sale_item_id) <> 'draft' OR (SELECT s.status FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.id = NEW.sale_item_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sale_item_batches_draft_delete BEFORE DELETE ON sale_item_batches
WHEN (SELECT s.status FROM sale_items i JOIN sales s ON s.id = i.sale_id WHERE i.id = OLD.sale_item_id) <> 'draft'
BEGIN SELECT RAISE(ABORT, 'parent_not_draft'); END;
CREATE TRIGGER sib_product_insert BEFORE INSERT ON sale_item_batches
WHEN (SELECT product_id FROM batches WHERE id = NEW.batch_id) IS NOT (SELECT product_id FROM sale_items WHERE id = NEW.sale_item_id)
BEGIN SELECT RAISE(ABORT, 'batch_product_mismatch'); END;
CREATE TRIGGER sib_expired_insert BEFORE INSERT ON sale_item_batches
WHEN EXISTS (SELECT 1 FROM batches b, sale_items i JOIN sales s ON s.id = i.sale_id
  WHERE b.id = NEW.batch_id AND i.id = NEW.sale_item_id
  AND (b.status <> 'active' OR b.expiry_date < max(s.business_date, date(s.created_at / 1000, 'unixepoch'))))
BEGIN SELECT RAISE(ABORT, 'batch_expired_or_inactive'); END;
CREATE TRIGGER sib_product_update BEFORE UPDATE ON sale_item_batches
WHEN (SELECT product_id FROM batches WHERE id = NEW.batch_id) IS NOT (SELECT product_id FROM sale_items WHERE id = NEW.sale_item_id)
BEGIN SELECT RAISE(ABORT, 'batch_product_mismatch'); END;
CREATE TRIGGER sib_expired_update BEFORE UPDATE ON sale_item_batches
WHEN EXISTS (SELECT 1 FROM batches b, sale_items i JOIN sales s ON s.id = i.sale_id
  WHERE b.id = NEW.batch_id AND i.id = NEW.sale_item_id
  AND (b.status <> 'active' OR b.expiry_date < max(s.business_date, date(s.created_at / 1000, 'unixepoch'))))
BEGIN SELECT RAISE(ABORT, 'batch_expired_or_inactive'); END;
CREATE TRIGGER sales_complete_lines BEFORE UPDATE OF status ON sales
WHEN NEW.status = 'completed' AND OLD.status = 'draft' AND (
  NOT EXISTS (SELECT 1 FROM sale_items WHERE sale_id = NEW.id)
  OR EXISTS (SELECT 1 FROM sale_items i WHERE i.sale_id = NEW.id
    AND i.quantity <> (SELECT ifnull(sum(quantity), 0) FROM sale_item_batches WHERE sale_item_id = i.id)))
BEGIN SELECT RAISE(ABORT, 'sale_lines_incomplete'); END;
CREATE TRIGGER sales_complete_expiry BEFORE UPDATE OF status ON sales
WHEN NEW.status = 'completed' AND OLD.status = 'draft' AND EXISTS (
  SELECT 1 FROM sale_items i JOIN sale_item_batches a ON a.sale_item_id = i.id JOIN batches b ON b.id = a.batch_id
  WHERE i.sale_id = NEW.id AND (b.product_id <> i.product_id OR b.status <> 'active' OR b.expiry_date < max(NEW.business_date, date(NEW.created_at / 1000, 'unixepoch'))))
BEGIN SELECT RAISE(ABORT, 'batch_expired_or_inactive'); END;
CREATE TRIGGER sale_returns_complete_check BEFORE UPDATE OF status ON sale_returns
WHEN NEW.status = 'completed' AND OLD.status = 'draft' AND (
  NOT EXISTS (SELECT 1 FROM sale_return_items WHERE sale_return_id = NEW.id)
  OR (SELECT status FROM sales WHERE id = NEW.sale_id) <> 'completed'
  OR EXISTS (SELECT 1 FROM sale_return_items r WHERE r.sale_return_id = NEW.id AND (
    (SELECT i.sale_id FROM sale_item_batches a JOIN sale_items i ON i.id = a.sale_item_id WHERE a.id = r.sale_item_batch_id) <> NEW.sale_id
    OR (SELECT sum(x.quantity) FROM sale_return_items x JOIN sale_returns h ON h.id = x.sale_return_id
        WHERE x.sale_item_batch_id = r.sale_item_batch_id AND (h.status = 'completed' OR h.id = NEW.id))
       > (SELECT quantity FROM sale_item_batches WHERE id = r.sale_item_batch_id))))
BEGIN SELECT RAISE(ABORT, 'invalid_return'); END;
CREATE TRIGGER purchase_returns_complete_check BEFORE UPDATE OF status ON purchase_returns
WHEN NEW.status = 'completed' AND OLD.status = 'draft' AND (
  NOT EXISTS (SELECT 1 FROM purchase_return_items WHERE purchase_return_id = NEW.id)
  OR (SELECT status FROM purchases WHERE id = NEW.purchase_id) <> 'completed'
  OR EXISTS (SELECT 1 FROM purchase_return_items r WHERE r.purchase_return_id = NEW.id AND (
    (SELECT purchase_id FROM purchase_items WHERE id = r.purchase_item_id) <> NEW.purchase_id
    OR (SELECT sum(x.quantity) FROM purchase_return_items x JOIN purchase_returns h ON h.id = x.purchase_return_id
        WHERE x.purchase_item_id = r.purchase_item_id AND (h.status = 'completed' OR h.id = NEW.id))
       > (SELECT quantity FROM purchase_items WHERE id = r.purchase_item_id))))
BEGIN SELECT RAISE(ABORT, 'invalid_return'); END;
