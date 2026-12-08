import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const sql = readFileSync(new URL("../schema/0001_initial.sql", import.meta.url), "utf8");
const NOW = Date.parse("2026-12-08T10:00:00Z");
const TODAY = "2026-12-08";

function open(path = ":memory:") {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys=ON; PRAGMA recursive_triggers=ON;");
  return db;
}

function insert(db, table, row, verb = "INSERT") {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  const full = { id: randomUUID(), ...row };
  if (cols.includes("created_at")) full.created_at ??= NOW;
  if (cols.includes("updated_at")) full.updated_at ??= NOW;
  const keys = Object.keys(full);
  db.prepare(`${verb} INTO ${table} (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`)
    .run(...keys.map((k) => full[k]));
  return full.id;
}

function seed(db = open()) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='pharmacies'").get()) db.exec(sql);
  const p = insert(db, "pharmacies", { name: "P", currency_code: "YER" });
  const add = (t, r, verb) => insert(db, t, { pharmacy_id: p, ...r }, verb);
  const user = add("users", { username: "admin", display_name: "A", password_hash: "$argon2id$test-fixture" });
  const product = add("products", { sku: "S1", name: "Med", base_unit: "tab" });
  const batch = add("batches", { product_id: product, batch_no: "B1", expiry_date: "2027-01-01" });
  const supplier = add("suppliers", { name: "Sup" });
  const sale = (no = "1") => add("sales", { invoice_no: no, business_date: TODAY, seller_id: user, subtotal: 500, total: 500 });
  const item = (s) => add("sale_items", { sale_id: s, product_id: product, unit_quantity: 5, unit_factor: 1, quantity: 5, unit_price: 100, line_total: 500 });
  const status = (t, id, s) => db.prepare(`UPDATE ${t} SET status=? WHERE id=?`).run(s, id);
  return { db, p, add, user, product, batch, supplier, sale, item, status };
}

function completedSale(s) {
  const sale = s.sale();
  const item = s.item(sale);
  const alloc = s.add("sale_item_batches", { sale_item_id: item, batch_id: s.batch, quantity: 5 });
  s.status("sales", sale, "completed");
  return { sale, item, alloc };
}

test("schema: all A+B+C tables exist and integrity checks pass", () => {
  const { db } = seed();
  const names = db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map((r) => r.name);
  const expected = `schema_migrations pharmacies devices users roles permissions role_permissions user_roles user_sessions
    login_attempts audit_events settings medicine_catalog_entries categories products product_units product_barcodes
    storage_locations batches inventory_balances inventory_movements suppliers customers cash_registers shifts sales
    sale_items sale_item_batches sale_returns sale_return_items purchases purchase_items purchase_returns
    purchase_return_items payments cash_movements`.split(/\s+/);
  assert.deepEqual(names.sort(), expected.sort());
  assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("duplicates, floats, bad dates and plaintext passwords are rejected", () => {
  const s = seed();
  assert.throws(() => s.add("products", { sku: "S1", name: "x", base_unit: "t" }), /UNIQUE/);
  assert.throws(() => s.add("products", { sku: "S2", name: "x", base_unit: "t", selling_price: 1.5 }), /cannot store REAL/);
  assert.throws(() => s.add("batches", { product_id: s.product, batch_no: "B2", expiry_date: "2027-02-30" }), /CHECK/);
  assert.throws(() => s.add("users", { username: "u2", display_name: "x", password_hash: "123456" }), /CHECK/);
  assert.throws(() => s.add("users", { username: "ADMIN", display_name: "x", password_hash: "$argon2id$x" }), /UNIQUE/);
  s.add("product_barcodes", { product_id: s.product, barcode: "111" });
  assert.throws(() => s.add("product_barcodes", { product_id: s.product, barcode: "111" }), /UNIQUE/);
});

test("rows cannot reference another pharmacy's data", () => {
  const a = seed();
  const b = seed(a.db);
  assert.throws(() => b.add("batches", { product_id: a.product, batch_no: "X", expiry_date: "2027-01-01" }), /FOREIGN KEY/);
  assert.throws(() => b.add("sales", { invoice_no: "9", business_date: TODAY, seller_id: a.user }), /FOREIGN KEY/);
});

test("stock cannot go negative; movements and audit are append-only", () => {
  const s = seed();
  const row = { product_id: s.product, batch_id: s.batch };
  assert.throws(() => s.add("inventory_balances", { ...row, quantity: -1 }), /CHECK/);
  const m = s.add("inventory_movements", { ...row, type: "purchase_receive", quantity: 10 });
  assert.throws(() => s.db.exec("UPDATE inventory_movements SET quantity=1"), /append_only/);
  assert.throws(() => s.db.exec("DELETE FROM inventory_movements"), /append_only/);
  assert.throws(() => s.add("inventory_movements", { id: m, ...row, type: "purchase_receive", quantity: 99 }, "INSERT OR REPLACE"), /append_only/);
  s.add("audit_events", { seq: 1, action: "test", outcome: "success" });
  assert.throws(() => s.db.exec("DELETE FROM audit_events"), /append_only/);
});

test("sales: expired batch refused, incomplete lines refused, posted sale frozen", () => {
  const s = seed();
  const sale = s.sale("2");
  const item = s.item(sale);
  const old = s.add("batches", { product_id: s.product, batch_no: "OLD", expiry_date: "2026-12-07" });
  assert.throws(() => s.add("sale_item_batches", { sale_item_id: item, batch_id: old, quantity: 5 }), /batch_expired/);
  assert.throws(() => s.status("sales", sale, "completed"), /sale_lines_incomplete/);

  const done = completedSale(s);
  assert.throws(() => s.db.prepare("UPDATE sales SET total=0, subtotal=0 WHERE id=?").run(done.sale), /immutable/);
  assert.throws(() => s.db.prepare("DELETE FROM sale_items WHERE id=?").run(done.item), /parent_not_draft/);
  assert.throws(() => s.db.prepare("DELETE FROM sales WHERE id=?").run(done.sale), /no_physical_delete/);
  assert.throws(() => s.status("sales", done.sale, "draft"), /invalid_status_change/);
});

test("returns cannot exceed the sold quantity", () => {
  const s = seed();
  const { sale, alloc } = completedSale(s);
  const ret = (qty) => {
    const r = s.add("sale_returns", { sale_id: sale, business_date: TODAY, reason: "r" });
    s.add("sale_return_items", { sale_return_id: r, sale_item_batch_id: alloc, quantity: qty, amount: qty * 100 });
    s.status("sale_returns", r, "completed");
  };
  ret(3);
  assert.throws(() => ret(3), /invalid_return/);
  ret(2);
});

test("purchase returns cannot exceed the purchased quantity", () => {
  const s = seed();
  const pur = s.add("purchases", { invoice_no: "P1", business_date: TODAY, supplier_id: s.supplier, subtotal: 100, total: 100 });
  const line = s.add("purchase_items", { purchase_id: pur, product_id: s.product, batch_id: s.batch, unit_quantity: 1, unit_factor: 10, quantity: 10, unit_price: 100, line_total: 100 });
  s.status("purchases", pur, "completed");
  const r = s.add("purchase_returns", { purchase_id: pur, business_date: TODAY, reason: "r" });
  s.add("purchase_return_items", { purchase_return_id: r, purchase_item_id: line, quantity: 11, amount: 1 });
  assert.throws(() => s.status("purchase_returns", r, "completed"), /invalid_return/);
});

test("failed transaction leaves nothing; data survives reopening the file", () => {
  const dir = mkdtempSync(join(tmpdir(), "sis-"));
  const path = join(dir, "t.db");
  try {
    const s = seed(open(path));
    s.db.exec("BEGIN IMMEDIATE");
    s.sale("7");
    assert.throws(() => s.sale("7"), /UNIQUE/);
    s.db.exec("ROLLBACK");
    s.db.close();
    const db = open(path);
    assert.equal(db.prepare("SELECT count(*) n FROM sales").get().n, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM products").get().n, 1);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
