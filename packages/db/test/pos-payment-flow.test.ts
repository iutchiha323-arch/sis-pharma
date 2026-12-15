// Task 4.23.5. The complete POS payment route on REAL storage: dialog drafts -> @sis/ui input -> createSale -> stored payments/cash -> returned summary.
// This repeats the decisions of PosScreen without rendering React. It proves the UI helpers, core rules, database rows, stock and drawer agree;
// it does NOT prove how the dialog looks or behaves on a real Android, web or Windows screen (see docs/POS-PAYMENTS-CHECKLIST.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createCustomer, listCustomers } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement, verifyStockBalances } from "../../core/src/stock.ts";
import { createSale, SaleError } from "../../core/src/sale-save.ts";
import { EMPTY_POS_CART, addToPosCart, cartToSaleInput, type PosCart, type PosPick } from "../../ui/src/pos-cart.ts";
import { posPaymentInputFromDrafts, posPaymentSummary } from "../../ui/src/pos-payment.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
type Row = Record<string, unknown>;
let clock = 1_700_000_000_000;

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
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const { userId: cashierId } = await createUser(deps, owner, { username: "cash1", displayName: "Cashier", password: "correct-horse-9", role: "cashier" });
  const cashier: Who = { pharmacyId, userId: cashierId };
  await openShift(store, cashier, { openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: `AMX-${clock}`, baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: `B-${clock}`, expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 100 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const cartForTen = (): PosCart => {
    const pick: PosPick = { productId, name: "Amoxil 500", unitId: null, unitName: "box", unitPrice: 100 };
    const added = addToPosCart(EMPTY_POS_CART, pick, 10);
    assert.ok(added.ok);
    return added.ok ? added.cart : EMPTY_POS_CART;
  };
  const customerFor = async (name: string) => {
    const made = await createCustomer(store, owner, { name });
    const page = await listCustomers(store, cashier, { query: name, status: "active", limit: 20 });
    const selected = page.items.find((customer) => customer.id === made.customerId);
    assert.ok(selected, "the active customer selected in the dialog is returned by the permission-checked list");
    return selected;
  };
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const counts = () => ({
    sales: count("sales"), items: count("sale_items"), payments: count("payments"),
    cash: count("cash_movements"), stockMovements: count("inventory_movements"),
  });
  const quantity = () => Number((db.prepare("SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS NULL").get(batchId) as { quantity: number }).quantity);
  const paymentRows = (saleId: string) => db.prepare("SELECT method, amount, customer_id, shift_id, status FROM payments WHERE sale_id = ? ORDER BY method").all(saleId) as Row[];
  const saleCashRows = () => db.prepare("SELECT amount, payment_id, shift_id FROM cash_movements WHERE type = 'sale'").all() as Row[];
  return { db, store, owner, cashier, productId, batchId, cartForTen, customerFor, counts, quantity, paymentRows, saleCashRows };
}

test("the split dialog flow: card plus cash with change saves exactly what stayed and the drawer matches", async () => {
  const s = await setup();
  const cart = s.cartForTen(); // core total: 1,000
  const prepared = posPaymentInputFromDrafts([
    { method: "card", amountText: "600" },
    { method: "cash", amountText: "500" },
  ]);
  assert.ok(prepared.ok);
  if (!prepared.ok) return;
  const out = await createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: null, payments: prepared.payments }, { today: TODAY });
  assert.equal(out.payment?.status, "paid");
  assert.deepEqual([out.payment?.tendered, out.payment?.paid, out.payment?.change, out.payment?.remaining], [1100, 1000, 100, 0]);
  assert.deepEqual(s.paymentRows(out.saleId).map((r) => [r["method"], r["amount"]]), [["card", 600], ["cash", 400]]);
  const paymentCash = s.paymentRows(out.saleId).find((r) => r["method"] === "cash");
  const drawer = s.saleCashRows();
  assert.equal(drawer.length, 1);
  assert.equal(drawer[0]?.["amount"], 400);
  assert.equal(drawer[0]?.["payment_id"], (s.db.prepare("SELECT id FROM payments WHERE sale_id = ? AND method = 'cash'").get(out.saleId) as { id: string }).id);
  assert.equal(drawer[0]?.["shift_id"], paymentCash?.["shift_id"]);
  assert.equal(s.quantity(), 90);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
  const summary = posPaymentSummary(out.payment, "en");
  assert.equal(summary?.statusLabel, "Paid in full");
  assert.deepEqual(summary?.rows.map((r) => [r.key, r.value]), [["tendered", "1,100"], ["paid", "1,000"], ["change", "100"]]);
  assert.deepEqual(s.counts(), { sales: 1, items: 1, payments: 2, cash: 1, stockMovements: 2 });
});

test("partial payment: the dialog's active customer is found and the core carries that customer on the payment", async () => {
  const s = await setup();
  const customer = await s.customerFor("Ali Customer");
  const cart = s.cartForTen();
  const prepared = posPaymentInputFromDrafts([{ method: "wallet", amountText: "400" }]);
  assert.ok(prepared.ok);
  if (!prepared.ok) return;
  const out = await createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: customer.id, payments: prepared.payments }, { today: TODAY });
  assert.equal(out.payment?.status, "partial");
  assert.equal(out.payment?.remaining, 600);
  const rows = s.paymentRows(out.saleId);
  assert.deepEqual(rows.map((r) => [r["method"], r["amount"], r["customer_id"]]), [["wallet", 400, customer.id]]);
  assert.equal(s.saleCashRows().length, 0, "wallet does not create cash drawer movement");
  const summary = posPaymentSummary(out.payment, "ar");
  assert.equal(summary?.statusLabel, "مدفوع جزئياً");
  assert.deepEqual(summary?.rows.map((r) => r.key), ["tendered", "paid", "remaining"]);
});

test("full on-account sale: an empty dialog draft requires the selected customer and is reflected by the core result", async () => {
  const s = await setup();
  const customer = await s.customerFor("Sara Customer");
  const cart = s.cartForTen();
  const prepared = posPaymentInputFromDrafts([]);
  assert.deepEqual(prepared, { ok: true, payments: [] });
  if (!prepared.ok) return;
  const out = await createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: customer.id, payments: prepared.payments }, { today: TODAY });
  assert.equal(out.payment?.status, "on_account");
  assert.equal(out.payment?.paid, 0);
  assert.equal(out.payment?.remaining, 1000);
  assert.equal(s.paymentRows(out.saleId).length, 0);
  assert.equal(s.saleCashRows().length, 0);
  assert.equal(s.quantity(), 90, "the completed on-account sale still deducts stock");
  assert.equal(posPaymentSummary(out.payment, "en")?.statusLabel, "On account");
});

test("invalid draft or underpayment without a customer writes nothing and leaves the immutable cart available", async () => {
  const s = await setup();
  const cart = s.cartForTen();
  const before = s.counts();
  const stockBefore = s.quantity();
  const invalid = posPaymentInputFromDrafts([{ method: "cash", amountText: "1.5" }]);
  assert.deepEqual(invalid, { ok: false, code: "not_whole", line: 0 });
  assert.equal(cart.length, 1);
  assert.equal(cart[0]?.quantity, 10);
  const underpaid = posPaymentInputFromDrafts([{ method: "cash", amountText: "400" }]);
  assert.ok(underpaid.ok);
  if (!underpaid.ok) return;
  await assert.rejects(
    () => createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: null, payments: underpaid.payments }, { today: TODAY }),
    (error: unknown) => error instanceof SaleError && error.code === "underpaid",
  );
  assert.deepEqual(s.counts(), before);
  assert.equal(s.quantity(), stockBefore);
  assert.equal(cart.length, 1, "the caller still owns the same cart after a rejected save");
  assert.equal(posPaymentSummary(null, "en"), null);
});
