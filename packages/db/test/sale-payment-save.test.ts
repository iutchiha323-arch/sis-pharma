// Task 4.23.2. Saving the payments of a sale and the cash of the drawer INSIDE createSale, on real storage (in memory), real permission checks, real triggers and the
// real audit chain. The rules themselves (change, split, remainder) are tested in sale-payment.test.ts; here: what is written, what is not, and that it is all or nothing.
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

type Row = Record<string, unknown>;
const pays = (s: Awaited<ReturnType<typeof setup>>, saleId: string) => s.db.prepare("SELECT * FROM payments WHERE sale_id = ? ORDER BY created_at, id").all(saleId) as Row[];
const cashRows = (s: Awaited<ReturnType<typeof setup>>) => s.db.prepare("SELECT * FROM cash_movements WHERE type = 'sale' ORDER BY created_at, id").all() as Row[];
const rowCounts = (s: Awaited<ReturnType<typeof setup>>) => ({ ...s.counts(), payments: Number((s.db.prepare("SELECT count(*) AS c FROM payments").get() as { c: number }).c), cash: Number((s.db.prepare("SELECT count(*) AS c FROM cash_movements").get() as { c: number }).c) });
const pay = (method: string, amount: number) => ({ method, amount });

async function stocked() {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1", 100);
  const batch = await s.stockIn(p, "A", "2028-01-01", 100);
  return { ...s, p, batch };
}

test("cash that is exact: one payment row and one cash movement of the same amount, tied together, on the shift", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("cash", 500)] });
  assert.equal(out.payment?.status, "paid");
  const rows = pays(s, out.saleId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.["direction"], "in");
  assert.equal(rows[0]?.["method"], "cash");
  assert.equal(rows[0]?.["amount"], 500);
  assert.equal(rows[0]?.["status"], "posted");
  assert.equal(rows[0]?.["shift_id"], out.shiftId);
  assert.equal(rows[0]?.["customer_id"], null);
  const cash = cashRows(s);
  assert.equal(cash.length, 1);
  assert.equal(cash[0]?.["amount"], 500);
  assert.equal(cash[0]?.["payment_id"], rows[0]?.["id"]);
  assert.equal(cash[0]?.["shift_id"], out.shiftId);
});

test("cash with change: only what stayed is recorded, in the payment and in the drawer; the result says the change", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("cash", 1000)] });
  assert.equal(out.payment?.tendered, 1000);
  assert.equal(out.payment?.change, 500);
  assert.equal(pays(s, out.saleId)[0]?.["amount"], 500);
  assert.equal(cashRows(s)[0]?.["amount"], 500);
});

test("a split payment: one row per method; only the cash row touches the drawer, and the rows add up to the total", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 10 }], payments: [pay("card", 600), pay("cash", 500)] });
  const rows = pays(s, out.saleId);
  assert.deepEqual(rows.map((r) => [r["method"], r["amount"]]), [["card", 600], ["cash", 400]]);
  assert.equal(rows.reduce((sum, r) => sum + Number(r["amount"]), 0), out.totals.total);
  const cash = cashRows(s);
  assert.equal(cash.length, 1);
  assert.equal(cash[0]?.["amount"], 400);
  assert.equal(cash[0]?.["payment_id"], rows[1]?.["id"]);
  assert.equal(out.payment?.change, 100);
});

test("a payment with no cash writes no cash movement", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 3 }], payments: [pay("wallet", 300)] });
  assert.equal(pays(s, out.saleId).length, 1);
  assert.equal(cashRows(s).length, 0);
});

test("the drawer of the shift adds up over several sales", async () => {
  const s = await stocked();
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 2 }], payments: [pay("cash", 200)] });
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 3 }], payments: [pay("cash", 400)] });
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 1 }], payments: [pay("card", 100)] });
  const sum = (s.db.prepare("SELECT sum(amount) AS t FROM cash_movements WHERE type = 'sale'").get() as { t: number }).t;
  assert.equal(sum, 500);
});

test("without payments the old behaviour stays: no payment rows, no cash, payment is null, and the audit has no payments count", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 2 }] });
  assert.equal(out.payment, null);
  const after = rowCounts(s);
  assert.equal(after.payments, before.payments);
  assert.equal(after.cash, before.cash);
  assert.equal(after.sales, before.sales + 1);
  const meta = JSON.parse(String(s.auditRows("sale.create").at(-1)?.metadata)) as Record<string, string>;
  assert.equal("payments" in meta, false);
});

test("without a customer the total must be covered: underpaid and payment_required refuse the WHOLE sale and write nothing", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  const stockBefore = s.qty(s.batch);
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("cash", 499)] }), code("underpaid"));
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [] }), code("payment_required"));
  assert.deepEqual(rowCounts(s), before);
  assert.equal(s.qty(s.batch), stockBefore);
});

test("change that cash cannot give, and malformed payments, are refused with nothing written and no cart line named", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  const lines = [{ productId: s.p, unitQuantity: 5 }];
  await assert.rejects(() => s.sell(s.cashier, { lines, payments: [pay("card", 700)] }), code("change_not_cash"));
  for (const bad of [[pay("credit", 500)], [pay("cash", 0)], [pay("cash", 1.5)], [pay("cash", 100), null as never], "cash" as never, null as never]) {
    await assert.rejects(() => s.sell(s.cashier, { lines, payments: bad }), (e: unknown) => e instanceof SaleError && e.code === "payment_invalid" && e.line === undefined);
  }
  assert.deepEqual(rowCounts(s), before);
});

test("a sale on account: with a customer the remainder is allowed; the payment row carries the customer; nothing is written for the remainder", async () => {
  const s = await stocked();
  const customer = (await createCustomer(s.store, s.owner, { name: "Ali" })).customerId;
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 10 }], customerId: customer, payments: [pay("cash", 400)] });
  assert.equal(out.payment?.status, "partial");
  assert.equal(out.payment?.remaining, 600);
  const rows = pays(s, out.saleId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.["amount"], 400);
  assert.equal(rows[0]?.["customer_id"], customer);
  assert.equal(cashRows(s)[0]?.["amount"], 400);
  const sale = s.db.prepare("SELECT status, total FROM sales WHERE id = ?").get(out.saleId) as Row;
  assert.equal(sale["status"], "completed");
  assert.equal(sale["total"], 1000);
});

test("a sale fully on account: a customer and no payment lines write no payment and no cash, and the sale is saved", async () => {
  const s = await stocked();
  const customer = (await createCustomer(s.store, s.owner, { name: "Sara" })).customerId;
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 4 }], customerId: customer, payments: [] });
  assert.equal(out.payment?.status, "on_account");
  assert.equal(out.payment?.remaining, 400);
  assert.equal(pays(s, out.saleId).length, 0);
  assert.equal(cashRows(s).length, 0);
  assert.equal(s.qty(s.batch), 96);
});

test("a customer does not allow change from a card", async () => {
  const s = await stocked();
  const customer = (await createCustomer(s.store, s.owner, { name: "Omar" })).customerId;
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 1 }], customerId: customer, payments: [pay("card", 150)] }), code("change_not_cash"));
});

test("a payment error comes before the stock: a short sale with a bad payment says the payment, and nothing moves", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("nope", 5)] }), code("payment_invalid"));
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 500 }], payments: [pay("cash", 50000)] }), code("insufficient_stock", 0));
  assert.deepEqual(rowCounts(s), before);
});

test("the audit event holds only the number of payment rows: no method, no amount, no customer", async () => {
  const s = await stocked();
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 10 }], payments: [pay("card", 600), pay("cash", 400)] });
  const raw = String(s.auditRows("sale.create").at(-1)?.metadata);
  const meta = JSON.parse(raw) as Record<string, string>;
  assert.equal(meta["payments"], "2");
  for (const leaked of ["card", "cash", "600", "400", "1000"]) assert.equal(raw.includes(leaked), false, `the audit must not hold ${leaked}`);
});

test("a person without sales.create (a storekeeper) cannot sell or pay, and nothing is written", async () => {
  const s = await stocked();
  const keeper = await s.userWith("storekeeper", "keep1");
  const before = rowCounts(s);
  await assert.rejects(() => s.sell(keeper, { lines: [{ productId: s.p, unitQuantity: 1 }], payments: [pay("cash", 100)] }), code("forbidden"));
  assert.deepEqual(rowCounts(s), before);
});

test("the books agree: after a real sale the stock, the payments and the drawer all follow from the same documents", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 7 }], payments: [pay("cash", 1000)] });
  assert.equal(s.qty(s.batch), 93);
  const paid = (s.db.prepare("SELECT sum(amount) AS t FROM payments WHERE sale_id = ? AND status = 'posted'").get(out.saleId) as { t: number }).t;
  assert.equal(paid, out.totals.total);
  const verify = await verifyStockBalances(s.store, s.owner);
  assert.equal(verify.consistent, true);
});
