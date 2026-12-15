// Task 4.21. Saving a sale and taking stock by FEFO, on real storage (in memory), real permission checks, real triggers and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { addProductUnit } from "../../core/src/product-units.ts";
import { createCustomer } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement, verifyStockBalances } from "../../core/src/stock.ts";
import { createSale, SaleError, type NewSale } from "../../core/src/sale-save.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_700_000_000_000;
const code = (expected: string, line?: number) => (e: unknown) => e instanceof SaleError && e.code === expected && (line === undefined || e.line === line);

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const userWith = async (role: string, username: string): Promise<Who> => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const product = async (name: string, sku: string, sellingPrice = 100) =>
    (await createProduct(store, owner, { name, sku, baseUnit: "box", categoryId: null, sellingPrice, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const location = (name: string) =>
    store.transaction(owner, (tx) => tx.insert("storage_locations", { name, kind: "shelf" }), { action: "test.location", entityType: "storage_location" });
  /** Puts stock on the shelf: a batch (made if new) and a purchase_receive movement. */
  const stockIn = (productId: string, batchNo: string, expiryDate: string, quantity: number, locationId: string | null = null) =>
    store.transaction(owner, async (tx) => {
      const found = (await tx.list("batches", { where: { product_id: productId, batch_no: batchNo, expiry_date: expiryDate }, limit: 1 }))[0];
      const batchId = found ? String(found["id"]) : await tx.insert("batches", { product_id: productId, batch_no: batchNo, expiry_date: expiryDate, unit_cost: 60, status: "active" });
      await applyStockMovement(tx, { productId, batchId, locationId, type: "purchase_receive", quantity }, { today: TODAY });
      return batchId;
    }, { action: "test.stock", entityType: "batch" });
  const cashier = await userWith("cashier", "cash1");
  await openShift(store, cashier, { openingAmount: 0 });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const counts = () => ({ sales: n("sales"), items: n("sale_items"), batches: n("sale_item_batches"), movements: n("inventory_movements") });
  const qty = (batchId: string, locationId: string | null = null) =>
    (db.prepare(`SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS ?`).get(batchId, locationId) as { quantity: number } | undefined)?.quantity;
  const auditRows = (action: string) => db.prepare(`SELECT metadata FROM audit_events WHERE action = ? ORDER BY seq`).all(action) as { metadata: string | null }[];
  const sell = (who: Who, input: NewSale, extra: { newInvoiceNo?: (t: string) => string } = {}) => createSale(store, who, input, { today: TODAY, ...extra });
  return { db, store, owner, cashier, userWith, product, location, stockIn, counts, qty, auditRows, sell };
}

test("a sale takes stock by FEFO (earliest expiry first), writes every row, and the books agree", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1", 100);
  const early = await s.stockIn(p, "A", "2027-01-01", 5);
  const late = await s.stockIn(p, "B", "2028-01-01", 10);
  const out = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 8 }] });
  assert.equal(out.totals.total, 800);
  assert.equal(out.units, 8);
  assert.deepEqual(out.lines[0]?.batches, [{ batchId: early, quantity: 5 }, { batchId: late, quantity: 3 }]);
  assert.equal(s.qty(early), 0);
  assert.equal(s.qty(late), 7);
  const sale = s.db.prepare("SELECT * FROM sales WHERE id = ?").get(out.saleId) as Record<string, unknown>;
  assert.equal(sale["status"], "completed");
  assert.equal(sale["seller_id"], s.cashier.userId);
  assert.equal(sale["business_date"], TODAY);
  assert.equal(sale["total"], 800);
  assert.equal(sale["shift_id"], out.shiftId);
  assert.match(String(sale["invoice_no"]), /^S-20260615-[A-Z0-9]{6}$/);
  const item = s.db.prepare("SELECT * FROM sale_items WHERE sale_id = ?").get(out.saleId) as Record<string, unknown>;
  assert.deepEqual([item["quantity"], item["unit_price"], item["line_total"]], [8, 100, 800]);
  const moves = s.db.prepare("SELECT type, quantity, reference_type, reference_id FROM inventory_movements WHERE reference_id = ? ORDER BY quantity").all(out.saleId) as Record<string, unknown>[];
  assert.deepEqual(moves.map((m) => [m["type"], m["quantity"], m["reference_type"]]), [["sale", -5, "sale"], ["sale", -3, "sale"]]);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
  const audit = s.auditRows("sale.create");
  assert.deepEqual(audit.map((a) => JSON.parse(a.metadata ?? "{}")), [{ lines: "1", movements: "2", units: "8" }]);
  assert.doesNotMatch(JSON.stringify(audit), /S-2026|800/);
});

test("a pack is sold at the pack price and takes factor x quantity base units", async () => {
  const s = await setup();
  const p = await s.product("Panadol", "PAN-1", 100);
  const carton = (await addProductUnit(s.store, s.owner, p, { name: "carton", factor: 12, sellingPrice: 1000 })).unitId;
  const b = await s.stockIn(p, "A", "2028-01-01", 30);
  const out = await s.sell(s.cashier, { lines: [{ productId: p, unitId: carton, unitQuantity: 2 }] });
  assert.equal(out.totals.total, 2000);
  assert.equal(s.qty(b), 6);
  const item = s.db.prepare("SELECT unit_quantity, unit_factor, quantity, unit_price FROM sale_items WHERE sale_id = ?").get(out.saleId) as Record<string, unknown>;
  assert.deepEqual([item["unit_quantity"], item["unit_factor"], item["quantity"], item["unit_price"]], [2, 12, 24, 1000]);
});

test("tax and an invoice discount (by a pharmacist) are saved exactly as 4.20 computes them", async () => {
  const s = await setup();
  const pharmacist = await s.userWith("pharmacist", "ph1");
  const second = await s.store.transaction(s.owner, (tx) => tx.insert("cash_registers", { name: "Second" }), { action: "test.register", entityType: "cash_register" });
  await openShift(s.store, pharmacist, { openingAmount: 0, cashRegisterId: second });
  const p = await s.product("Amoxil", "AMX-1", 1000);
  await s.stockIn(p, "A", "2028-01-01", 10);
  const out = await s.sell(pharmacist, { lines: [{ productId: p, unitQuantity: 1, taxRateBasisPoints: 1000 }], invoiceDiscount: { kind: "amount", amount: 100 } });
  assert.deepEqual([out.totals.subtotal, out.totals.discount, out.totals.tax, out.totals.total], [1000, 100, 90, 990]);
  const sale = s.db.prepare("SELECT subtotal, discount, tax, total FROM sales WHERE id = ?").get(out.saleId) as Record<string, unknown>;
  assert.deepEqual([sale["subtotal"], sale["discount"], sale["tax"], sale["total"]], [1000, 100, 90, 990]);
  const item = s.db.prepare("SELECT discount, tax, line_total FROM sale_items WHERE sale_id = ?").get(out.saleId) as Record<string, unknown>;
  assert.deepEqual([item["discount"], item["tax"], item["line_total"]], [0, 90, 1090]);
});

test("a discount without sales.discount is refused and nothing is written", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const b = await s.stockIn(p, "A", "2028-01-01", 10);
  const before = s.counts();
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1, discount: { kind: "percent", basisPoints: 500 } }] }), code("forbidden"));
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }], invoiceDiscount: { kind: "amount", amount: 5 } }), code("forbidden"));
  assert.deepEqual(s.counts(), before);
  assert.equal(s.qty(b), 10);
});

test("not enough valid stock refuses the WHOLE sale, naming the line; nothing is written", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const q = await s.product("Panadol", "PAN-1");
  const a = await s.stockIn(p, "A", "2028-01-01", 5);
  const b = await s.stockIn(q, "Q", "2028-01-01", 2);
  const before = s.counts();
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 5 }, { productId: q, unitQuantity: 3 }] }), code("insufficient_stock", 1));
  assert.deepEqual(s.counts(), before);
  assert.deepEqual([s.qty(a), s.qty(b)], [5, 2]);
});

test("two lines of the same product share its stock in the order given", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const b = await s.stockIn(p, "A", "2028-01-01", 5);
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 3 }, { productId: p, unitQuantity: 3 }] }), code("insufficient_stock", 1));
  assert.equal(s.qty(b), 5);
  const out = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 3 }, { productId: p, unitQuantity: 2 }] });
  assert.equal(out.units, 5);
  assert.equal(s.qty(b), 0);
});

test("an expired batch is never sold, even when it is the only one with stock (rule 12)", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const old = await s.stockIn(p, "OLD", "2026-06-14", 100);
  const fresh = await s.stockIn(p, "NEW", "2028-01-01", 3);
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 4 }] }), code("insufficient_stock", 0));
  const out = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 3 }] });
  assert.deepEqual(out.lines[0]?.batches, [{ batchId: fresh, quantity: 3 }]);
  assert.equal(s.qty(old), 100);
  const today = await s.stockIn(p, "TODAY", "2026-06-15", 2); // expires today: still sellable
  assert.ok(today);
});

test("a batch kept in two locations gives ONE sale_item_batches row and one movement per location", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const shelf = await s.location("Shelf");
  const store = await s.location("Store");
  const b = await s.stockIn(p, "A", "2028-01-01", 2, shelf);
  await s.stockIn(p, "A", "2028-01-01", 3, store);
  const out = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 4 }] });
  assert.deepEqual(out.lines[0]?.batches, [{ batchId: b, quantity: 4 }]);
  assert.equal(s.db.prepare("SELECT count(*) AS c FROM sale_item_batches WHERE batch_id = ?").get(b)?.["c"], 1);
  const moves = s.db.prepare("SELECT quantity FROM inventory_movements WHERE reference_id = ?").all(out.saleId) as { quantity: number }[];
  assert.equal(moves.length, 2);
  assert.equal(moves.reduce((sum, m) => sum + m.quantity, 0), -4);
  assert.equal((s.qty(b, shelf) ?? 0) + (s.qty(b, store) ?? 0), 1);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
});

test("refusals: no open shift, no permission, unknown/inactive product, no price, bad quantity, customer", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  await s.stockIn(p, "A", "2028-01-01", 10);
  const noShift = await s.userWith("cashier", "cash2");
  await assert.rejects(s.sell(noShift, { lines: [{ productId: p, unitQuantity: 1 }] }), code("no_open_shift"));
  const keeper = await s.userWith("storekeeper", "keep1");
  await assert.rejects(s.sell(keeper, { lines: [{ productId: p, unitQuantity: 1 }] }), code("forbidden"));
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: "00000000-0000-4000-8000-000000000000", unitQuantity: 1 }] }), code("product_not_found", 0));
  const free = await s.product("Free", "FREE-1", 0);
  await s.stockIn(free, "F", "2028-01-01", 1);
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: free, unitQuantity: 1 }] }), code("price_not_set", 0));
  for (const q of [0, -1, 1.5]) await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: q }] }), code("quantity_invalid"));
  await assert.rejects(s.sell(s.cashier, { lines: [] }), code("lines_invalid"));
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }], customerId: "nope" }), code("customer_not_found"));
  const customer = (await createCustomer(s.store, s.owner, { name: "Ali" })).customerId;
  const out = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }], customerId: customer });
  assert.equal((s.db.prepare("SELECT customer_id FROM sales WHERE id = ?").get(out.saleId) as Record<string, unknown>)["customer_id"], customer);
  await s.store.transaction(s.owner, (tx) => tx.update("products", p, { status: "inactive" }), { action: "test.status", entityType: "product" });
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }] }), code("product_inactive", 0));
});

test("invoice numbers: a given one that is taken is refused; a generated one that is taken is retried", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  await s.stockIn(p, "A", "2028-01-01", 10);
  const first = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }], invoiceNo: "MY-1" });
  assert.equal(first.invoiceNo, "MY-1");
  const before = s.counts();
  await assert.rejects(s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }], invoiceNo: "MY-1" }), code("invoice_taken"));
  assert.deepEqual(s.counts(), before);
  const numbers = ["MY-1", "MY-1", "MY-2"];
  const second = await s.sell(s.cashier, { lines: [{ productId: p, unitQuantity: 1 }] }, { newInvoiceNo: () => numbers.shift() as string });
  assert.equal(second.invoiceNo, "MY-2");
  assert.equal(s.counts().sales, before.sales + 1);
});
