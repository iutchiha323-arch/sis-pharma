// Task 4.16.1: migration 0006 (purchase requests and purchase orders, tables only). No row is inserted by the migration itself.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { currentVersion, migrate, migrations, rollbackTo, type MigrationDb } from "../src/index.ts";
import { ACCESS_POLICY } from "../src/access-policy.ts";

type Value = string | number | null;
const NEW_TABLES = ["purchase_order_items", "purchase_orders", "purchase_request_items", "purchase_requests"];
const NOW = 1_800_000_000_000;

function open() {
  const raw = new DatabaseSync(":memory:");
  raw.exec("PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON;");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  return { raw, db };
}

/** Inserts one row with the common columns filled in; returns its id. */
function put(raw: DatabaseSync, table: string, row: Record<string, Value>): string {
  const cols = (raw.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
  const full: Record<string, Value> = { id: randomUUID(), ...row };
  if (cols.includes("created_at")) full["created_at"] ??= NOW;
  if (cols.includes("updated_at")) full["updated_at"] ??= NOW;
  const keys = Object.keys(full);
  raw.prepare(`INSERT INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`).run(...keys.map((k) => full[k]!));
  return String(full["id"]);
}
const one = (raw: DatabaseSync, sql: string, ...args: Value[]) => raw.prepare(sql).get(...args) as Record<string, unknown>;
const count = (raw: DatabaseSync, table: string) => Number(one(raw, `SELECT count(*) c FROM ${table}`)["c"]);
const names = (raw: DatabaseSync, type: string, like: string) =>
  (raw.prepare("SELECT name FROM sqlite_schema WHERE type = ? AND name LIKE ? ORDER BY name").all(type, like) as { name: string }[]).map((r) => r.name);

/** A pharmacy with a user, a supplier, a product and a unit of it. */
function seed(raw: DatabaseSync, name = "P") {
  const p = put(raw, "pharmacies", { name, currency_code: "YER" });
  const add = (t: string, r: Record<string, Value>) => put(raw, t, { pharmacy_id: p, ...r });
  const user = add("users", { username: "admin", display_name: "A", password_hash: "$argon2id$test-fixture" });
  const supplier = add("suppliers", { name: "Sup" });
  const product = add("products", { sku: "S1", name: "Med", base_unit: "tab" });
  const unit = add("product_units", { product_id: product, name: "box", factor: 10 });
  const request = (no = "R1", extra: Record<string, Value> = {}) =>
    add("purchase_requests", { request_no: no, business_date: "2026-12-01", ...extra });
  const requestItem = (requestId: string, extra: Record<string, Value> = {}) =>
    add("purchase_request_items", { purchase_request_id: requestId, product_id: product, unit_quantity: 2, unit_factor: 1, quantity: 2, ...extra });
  const order = (no = "O1", extra: Record<string, Value> = {}) =>
    add("purchase_orders", { order_no: no, business_date: "2026-12-01", supplier_id: supplier, ...extra });
  const orderItem = (orderId: string, extra: Record<string, Value> = {}) =>
    add("purchase_order_items", { purchase_order_id: orderId, product_id: product, unit_quantity: 5, unit_factor: 1, quantity: 5, unit_price: 100, line_total: 500, ...extra });
  const set = (table: string, id: string, sql: string, ...args: Value[]) => raw.prepare(`UPDATE ${table} SET ${sql} WHERE id = ?`).run(...args, id);
  return { p, add, user, supplier, product, unit, request, requestItem, order, orderItem, set };
}
async function fresh() {
  const { raw, db } = open();
  await migrate(db, migrations);
  return { raw, db, s: seed(raw) };
}
const approve = (s: ReturnType<typeof seed>, table: string, id: string, status = "approved") =>
  s.set(table, id, "status = ?, approved_at = ?, approved_by = ?", status, NOW, s.user);

test("0006 follows 0005, is named purchase_orders and has a down script", () => {
  const m = migrations.find((x) => x.version === 6);
  assert.equal(m?.name, "purchase_orders");
  assert.match(m?.down ?? "", /DROP TABLE purchase_orders/);
  assert.equal(migrations[migrations.length - 1]?.version, migrations.length);
});

const INDEXES = [
  "ix_purchase_order_items_order_id", "ix_purchase_order_items_product_id", "ix_purchase_order_items_request_item_id",
  "ix_purchase_orders_request_id", "ix_purchase_orders_status", "ix_purchase_orders_supplier_id",
  "ix_purchase_request_items_product_id", "ix_purchase_request_items_request_id",
  "ix_purchase_requests_status", "ix_purchase_requests_supplier_id",
];
const TRIGGERS = [
  "purchase_order_items_draft_delete", "purchase_order_items_draft_insert", "purchase_order_items_draft_update",
  "purchase_orders_frozen", "purchase_orders_no_delete", "purchase_orders_start_draft", "purchase_orders_status_flow",
  "purchase_request_items_draft_delete", "purchase_request_items_draft_insert", "purchase_request_items_draft_update",
  "purchase_requests_frozen", "purchase_requests_no_delete", "purchase_requests_start_draft", "purchase_requests_status_flow",
];
const ownedBy = (raw: DatabaseSync, type: string) =>
  (raw.prepare("SELECT name FROM sqlite_schema WHERE type = ? AND tbl_name IN (?,?,?,?) AND name NOT LIKE 'sqlite_%' ORDER BY name").all(type, ...NEW_TABLES) as { name: string }[]).map((r) => r.name);

test("a new database has the four tables, their indexes and triggers, and no rows", async () => {
  const { raw } = await fresh();
  assert.deepEqual(ownedBy(raw, "table"), NEW_TABLES.slice().sort());
  assert.deepEqual(ownedBy(raw, "index"), INDEXES);
  assert.deepEqual(ownedBy(raw, "trigger"), TRIGGERS);
  for (const t of NEW_TABLES) assert.equal(count(raw, t), 0, t);
  assert.equal(one(raw, "PRAGMA integrity_check")["integrity_check"], "ok");
});

test("upgrading from version 5 keeps existing data and adds only the new tables", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 5));
  assert.equal(await currentVersion(db, migrations), 5);
  const s = seed(raw);
  s.add("purchases", { invoice_no: "INV-1", business_date: "2026-12-01", supplier_id: s.supplier });
  const before = ["pharmacies", "users", "suppliers", "products", "purchases"].map((t) => count(raw, t));
  assert.deepEqual(await migrate(db, migrations.slice(0, 6)), [6]);
  assert.deepEqual(["pharmacies", "users", "suppliers", "products", "purchases"].map((t) => count(raw, t)), before);
  for (const t of NEW_TABLES) assert.equal(count(raw, t), 0, t);
  assert.equal(raw.prepare("PRAGMA foreign_key_check").all().length, 0);
  assert.equal(one(raw, "PRAGMA integrity_check")["integrity_check"], "ok");
});

test("a request and an order with lines are stored, and a line can point to the request line it came from", async () => {
  const { raw, s } = await fresh();
  const r = s.request("R1", { supplier_id: s.supplier });
  const ri = s.requestItem(r, { product_unit_id: s.unit, unit_quantity: 3, unit_factor: 10, quantity: 30 });
  const o = s.order("O1", { request_id: r, expected_date: "2026-12-10", subtotal: 1000, discount: 100, tax: 50, total: 950 });
  s.orderItem(o, { request_item_id: ri, product_unit_id: s.unit, unit_quantity: 3, unit_factor: 10, quantity: 30, unit_price: 40, discount: 20, tax: 5, line_total: 105 });
  assert.equal(one(raw, "SELECT status, row_version FROM purchase_requests WHERE id = ?", r)["status"], "draft");
  assert.equal(one(raw, "SELECT row_version v FROM purchase_orders WHERE id = ?", o)["v"], 1);
  assert.equal(count(raw, "purchase_order_items"), 1);
});

test("numbers are unique inside one pharmacy only, and blank numbers are refused", async () => {
  const { raw, s } = await fresh();
  s.request("R1"); s.order("O1");
  assert.throws(() => s.request("R1"), /UNIQUE/);
  assert.throws(() => s.order("O1"), /UNIQUE/);
  assert.throws(() => s.request("  "), /CHECK/);
  assert.throws(() => s.order(""), /CHECK/);
  const other = seed(raw, "Other"); // same numbers in another pharmacy are fine
  assert.ok(other.request("R1"));
  assert.ok(other.order("O1"));
});

test("the database refuses bad values: status, dates, arithmetic, quantities", async () => {
  const { s } = await fresh();
  const r = s.request(); const o = s.order();
  assert.throws(() => s.request("R2", { status: "approved" }), /must_start_as_draft/);
  assert.throws(() => s.order("O2", { status: "received" }), /must_start_as_draft/);
  assert.throws(() => s.request("R3", { status: "bogus" }), /must_start_as_draft|CHECK/);
  assert.throws(() => s.request("R4", { business_date: "2026-13-40" }), /CHECK/);
  assert.throws(() => s.order("O3", { expected_date: "2026-11-30" }), /CHECK/); // before the order date
  assert.throws(() => s.order("O4", { subtotal: 100, discount: 0, tax: 0, total: 99 }), /CHECK/);
  assert.throws(() => s.requestItem(r, { quantity: 3 }), /CHECK/); // 2 x 1 is not 3
  assert.throws(() => s.requestItem(r, { unit_quantity: 0, quantity: 0 }), /CHECK/);
  assert.throws(() => s.orderItem(o, { line_total: 499 }), /CHECK/);
  assert.throws(() => s.orderItem(o, { unit_price: -1, line_total: -5 }), /CHECK/);
});

test("approved or cancelled records need their approval or reason", async () => {
  const { s } = await fresh();
  const r = s.request(); const o = s.order(); const r2 = s.request("R2"); const o2 = s.order("O2");
  assert.throws(() => s.set("purchase_requests", r, "status = 'approved'"), /CHECK/);
  assert.throws(() => s.set("purchase_orders", o, "status = 'approved'"), /CHECK/);
  assert.throws(() => s.set("purchase_requests", r, "status = 'cancelled'"), /CHECK/);
  assert.throws(() => s.set("purchase_orders", o, "status = 'cancelled', cancel_reason = '  '"), /CHECK/);
  s.set("purchase_requests", r2, "status = 'cancelled', cancel_reason = 'not needed'");
  s.set("purchase_orders", o2, "status = 'cancelled', cancel_reason = 'wrong supplier'");
  approve(s, "purchase_requests", r); approve(s, "purchase_orders", o);
});

test("status moves: no way back, finished records stay finished, receipt only after approval", async () => {
  const { s } = await fresh();
  const o = s.order("O1");
  assert.throws(() => s.set("purchase_orders", o, "status = 'received'"), /invalid_status_change/); // draft -> received
  assert.throws(() => s.set("purchase_orders", o, "status = 'partially_received'"), /invalid_status_change/);
  approve(s, "purchase_orders", o);
  assert.throws(() => s.set("purchase_orders", o, "status = 'draft'"), /invalid_status_change/);
  s.set("purchase_orders", o, "status = 'partially_received'");
  s.set("purchase_orders", o, "status = 'received'");
  assert.throws(() => s.set("purchase_orders", o, "status = 'cancelled', cancel_reason = 'x'"), /invalid_status_change/);
  assert.throws(() => s.set("purchase_orders", o, "status = 'received'"), /invalid_status_change/);

  const r = s.request("R1");
  assert.throws(() => s.set("purchase_requests", r, "status = 'converted', approved_at = 1, approved_by = ?", s.user), /invalid_status_change/); // draft -> converted
  approve(s, "purchase_requests", r);
  assert.throws(() => s.set("purchase_requests", r, "status = 'draft'"), /invalid_status_change/);
  s.set("purchase_requests", r, "status = 'converted'");
  assert.throws(() => s.set("purchase_requests", r, "status = 'approved'"), /invalid_status_change/);
  assert.throws(() => s.set("purchase_requests", r, "status = 'cancelled', cancel_reason = 'x'"), /invalid_status_change/);
});

test("after approval the header and the lines are frozen; a draft can still be edited", async () => {
  const { raw, s } = await fresh();
  const r = s.request(); const ri = s.requestItem(r);
  const o = s.order(); const oi = s.orderItem(o);
  s.set("purchase_requests", r, "note = 'draft note', supplier_id = ?", s.supplier); // allowed while draft
  s.set("purchase_order_items", oi, "unit_price = 120, line_total = 600");
  s.set("purchase_orders", o, "subtotal = 600, total = 600");
  approve(s, "purchase_requests", r); approve(s, "purchase_orders", o);
  assert.throws(() => s.set("purchase_requests", r, "supplier_id = NULL"), /posted_record_is_immutable/);
  assert.throws(() => s.set("purchase_requests", r, "request_no = 'X'"), /posted_record_is_immutable/);
  assert.throws(() => s.set("purchase_orders", o, "total = 1, subtotal = 1"), /posted_record_is_immutable/);
  assert.throws(() => s.set("purchase_orders", o, "expected_date = '2026-12-20'"), /posted_record_is_immutable/);
  assert.throws(() => s.set("purchase_request_items", ri, "quantity = 4, unit_quantity = 4"), /parent_not_draft/);
  assert.throws(() => s.set("purchase_order_items", oi, "unit_price = 1, line_total = 5"), /parent_not_draft/);
  assert.throws(() => s.orderItem(o), /parent_not_draft/);
  assert.throws(() => s.requestItem(r), /parent_not_draft/);
  assert.throws(() => raw.prepare("DELETE FROM purchase_order_items WHERE id = ?").run(oi), /parent_not_draft/);
  assert.throws(() => raw.prepare("DELETE FROM purchase_request_items WHERE id = ?").run(ri), /parent_not_draft/);
});
test("no physical delete of a request or an order, and draft lines can be removed", async () => {
  const { raw, s } = await fresh();
  const r = s.request(); const ri = s.requestItem(r); const o = s.order(); const oi = s.orderItem(o);
  assert.throws(() => raw.prepare("DELETE FROM purchase_requests WHERE id = ?").run(r), /no_physical_delete/);
  assert.throws(() => raw.prepare("DELETE FROM purchase_orders WHERE id = ?").run(o), /no_physical_delete/);
  assert.throws(() => raw.prepare("INSERT OR REPLACE INTO purchase_orders (id, pharmacy_id, order_no, business_date, supplier_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?)")
    .run(o, s.p, "O1", "2026-12-01", s.supplier, NOW, NOW), /no_physical_delete/);
  raw.prepare("DELETE FROM purchase_order_items WHERE id = ?").run(oi);
  raw.prepare("DELETE FROM purchase_request_items WHERE id = ?").run(ri);
  assert.equal(count(raw, "purchase_order_items") + count(raw, "purchase_request_items"), 0);
});

test("records of one pharmacy cannot point to a supplier, product, request or request line of another", async () => {
  const { raw, s } = await fresh();
  const other = seed(raw, "Other");
  assert.throws(() => s.request("RX", { supplier_id: other.supplier }), /FOREIGN KEY/);
  assert.throws(() => s.order("OX", { supplier_id: other.supplier }), /FOREIGN KEY/);
  const o = s.order("O1");
  assert.throws(() => s.orderItem(o, { product_id: other.product }), /FOREIGN KEY/);
  assert.throws(() => s.order("O2", { request_id: other.request("R9") }), /FOREIGN KEY/);
  assert.throws(() => s.orderItem(o, { request_item_id: other.requestItem(other.request("R8")) }), /FOREIGN KEY/);
  assert.throws(() => s.requestItem(s.request("R7"), { product_unit_id: other.unit }), /FOREIGN KEY/); // a unit of another product
  assert.throws(() => s.requestItem(s.request("R6"), { product_id: randomUUID() }), /FOREIGN KEY/);
});

test("rollback is refused while any request or order exists, and works when the tables are empty", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 6));
  const s = seed(raw);
  s.request();
  await assert.rejects(rollbackTo(db, migrations.slice(0, 6), 5));
  assert.equal(await currentVersion(db, migrations.slice(0, 6)), 6);
  assert.equal(count(raw, "purchase_requests"), 1);

  const empty = open();
  await migrate(empty.db, migrations.slice(0, 6));
  await rollbackTo(empty.db, migrations.slice(0, 6), 5);
  assert.equal(await currentVersion(empty.db, migrations), 5);
  for (const t of NEW_TABLES) assert.equal(names(empty.raw, "table", t).length, 0, t);
  assert.deepEqual(await migrate(empty.db, migrations.slice(0, 6)), [6]); // and it can be applied again
});

test("4.16.2: the four tables are read with purchases.view and written with purchases.create", () => {
  for (const t of NEW_TABLES) {
    assert.deepEqual(ACCESS_POLICY.get(t)?.read, ["purchases.view"], t);
    assert.ok(ACCESS_POLICY.get(t)?.write, t);
  }
});
