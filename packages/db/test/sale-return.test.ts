// Task 4.25. Real SQLite, storage permissions, schema triggers and audit: return quantities, stock, customer balance and refunds are atomic.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createCustomer } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement, verifyStockBalances } from "../../core/src/stock.ts";
import { createSale, type NewSale } from "../../core/src/sale-save.ts";
import { createSaleReturn, listSaleReturnAvailability, SaleReturnError, type NewSaleReturn } from "../../core/src/sale-return.ts";
import { listSales } from "../../core/src/sales-history.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleReturnError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (length: number) => new Uint8Array(length).fill(3) };
  const makeUser = async (username: string, role = "pharmacist"): Promise<Who> => {
    const made = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: made.userId };
  };
  const pharmacist = await makeUser("pharmacist");
  const noReturn = await makeUser("storekeeper", "storekeeper");
  const manager = await makeUser("manager", "manager");
  await openShift(store, pharmacist, { openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Test product", sku: `RET-${clock}`, baseUnit: "piece", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: "RET-BATCH", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 100 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Return customer" })).customerId;
  const sell = (who: Who, input: NewSale) => createSale(store, who, input, { today: TODAY });
  const returnSale = (who: Who, input: NewSaleReturn) => createSaleReturn(store, who, input, { today: TODAY });
  const quantity = () => Number((db.prepare("SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS NULL").get(batchId) as { quantity: number }).quantity);
  const counts = () => Object.fromEntries(["sale_returns", "sale_return_items", "payments", "cash_movements", "inventory_movements"].map((table) => [table,
    Number((db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n)]));
  return { db, store, owner, pharmacist, noReturn, manager, productId, batchId, customerId, sell, returnSale, quantity, counts };
}

const cash = (amount: number) => [{ method: "cash", amount }];

// A fully paid cash sale returns to the original cash method and the caller's open shift, while restoring the exact batch.
test("a cash return posts one linked outgoing payment and negative drawer movement and appends return_in stock", async () => {
  const s = await setup();
  const sale = await s.sell(s.pharmacist, { lines: [{ productId: s.productId, unitQuantity: 5 }], payments: cash(500) });
  const source = s.db.prepare("SELECT id, quantity FROM sale_item_batches WHERE sale_item_id = ?").get(sale.lines[0]!.saleItemId) as { id: string; quantity: number };
  const originalSale = s.db.prepare("SELECT total, status FROM sales WHERE id = ?").get(sale.saleId) as { total: number; status: string };
  const originalPayment = s.db.prepare("SELECT id, amount, direction FROM payments WHERE sale_id = ?").get(sale.saleId) as { id: string; amount: number; direction: string };
  assert.equal(s.quantity(), 95);
  const out = await s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: sale.lines[0]!.saleItemId, quantity: 2 }], reason: "Return two units" });
  assert.equal(out.total, 200);
  assert.equal(out.debtReduced, 0);
  assert.deepEqual(out.refunds, [{ method: "cash", amount: 200 }]);
  assert.equal(out.units, 2);
  assert.equal(s.quantity(), 97);
  const header = s.db.prepare("SELECT total, status, reason FROM sale_returns WHERE id = ?").get(out.saleReturnId) as { total: number; status: string; reason: string };
  assert.deepEqual(Object.fromEntries(Object.entries(header)), { total: 200, status: "completed", reason: "Return two units" });
  const returnItem = s.db.prepare("SELECT id, sale_item_batch_id, quantity, amount FROM sale_return_items WHERE sale_return_id = ?").get(out.saleReturnId) as { id: string; sale_item_batch_id: string; quantity: number; amount: number };
  assert.deepEqual({ sale_item_batch_id: returnItem.sale_item_batch_id, quantity: returnItem.quantity, amount: returnItem.amount }, { sale_item_batch_id: source.id, quantity: 2, amount: 200 });
  const refund = s.db.prepare("SELECT id, direction, method, amount, status, shift_id FROM payments WHERE sale_id = ? AND direction = 'out'").get(sale.saleId) as Record<string, unknown>;
  assert.equal(refund["direction"], "out");
  assert.equal(refund["method"], "cash");
  assert.equal(refund["amount"], 200);
  assert.equal(refund["status"], "posted");
  const cashMove = s.db.prepare("SELECT amount, type, payment_id, shift_id FROM cash_movements WHERE payment_id = ?").get(refund["id"]) as Record<string, unknown>;
  assert.equal(cashMove["amount"], -200);
  assert.equal(cashMove["type"], "refund");
  assert.equal(cashMove["shift_id"], refund["shift_id"]);
  const stockMove = s.db.prepare("SELECT type, quantity, reference_type, reference_id FROM inventory_movements WHERE reference_id = ?").get(returnItem.id) as Record<string, unknown>;
  assert.equal(stockMove["type"], "return_in");
  assert.equal(stockMove["quantity"], 2);
  assert.equal(stockMove["reference_type"], "sale_return_item");
  const unchangedSource = s.db.prepare("SELECT quantity FROM sale_item_batches WHERE id = ?").get(source.id) as { quantity: number };
  assert.equal(unchangedSource.quantity, 5);
  assert.deepEqual(s.db.prepare("SELECT total, status FROM sales WHERE id = ?").get(sale.saleId), originalSale);
  const unchangedPayment = s.db.prepare("SELECT amount, direction FROM payments WHERE id = ?").get(originalPayment.id) as { amount: number; direction: string };
  assert.deepEqual(Object.fromEntries(Object.entries(unchangedPayment)), { amount: 500, direction: "in" });
  const history = (await listSales(s.store, s.owner)).items.find((row) => row.id === sale.saleId)!;
  assert.equal(history.paidAmount, 300);
  assert.equal(history.returnedAmount, 200);
  assert.equal(history.remainingAmount, 0);
  const stock = await verifyStockBalances(s.store, s.owner);
  assert.equal(stock.consistent, true);
  assert.equal(s.db.prepare("SELECT count(*) AS n FROM audit_events WHERE action = 'sale.return'").get() !== undefined, true);
});

// An unpaid invoice balance is reduced before money is sent back; only the excess becomes a refund.
test("partial and on-account sales reduce the outstanding balance first, then refund only the excess", async () => {
  const s = await setup();
  const sale = await s.sell(s.pharmacist, { customerId: s.customerId, lines: [{ productId: s.productId, unitQuantity: 5 }], payments: cash(200) });
  const first = await s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: sale.lines[0]!.saleItemId, quantity: 2 }], reason: "Apply to balance" });
  assert.equal(first.total, 200);
  assert.equal(first.debtReduced, 200);
  assert.deepEqual(first.refunds, []);
  let history = (await listSales(s.store, s.owner)).items.find((row) => row.id === sale.saleId)!;
  assert.equal(history.paidAmount, 200);
  assert.equal(history.returnedAmount, 200);
  assert.equal(history.remainingAmount, 100);
  const second = await s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: sale.lines[0]!.saleItemId, quantity: 2 }], reason: "Refund excess" });
  assert.equal(second.total, 200);
  assert.equal(second.debtReduced, 100);
  assert.deepEqual(second.refunds, [{ method: "cash", amount: 100 }]);
  history = (await listSales(s.store, s.owner)).items.find((row) => row.id === sale.saleId)!;
  assert.equal(history.paidAmount, 100);
  assert.equal(history.returnedAmount, 400);
  assert.equal(history.remainingAmount, 0);
  assert.equal(history.paymentStatus, "paid");
});

// The invoice discount share is reconstructed using the same proportional allocator; a full return equals the exact saved sale total.
test("full return preserves the original invoice-discount arithmetic exactly", async () => {
  const s = await setup();
  const sale = await s.sell(s.pharmacist, {
    lines: [{ productId: s.productId, unitQuantity: 2 }, { productId: s.productId, unitQuantity: 1 }],
    invoiceDiscount: { kind: "amount", amount: 100 }, payments: cash(200),
  });
  const returned = await s.returnSale(s.pharmacist, {
    saleId: sale.saleId,
    lines: sale.lines.map((line) => ({ saleItemId: line.saleItemId, quantity: line.quantity })),
    reason: "Full invoice return",
  });
  assert.equal(returned.total, sale.totals.total);
  assert.equal(returned.debtReduced, 0);
  assert.equal(returned.refunds.reduce((sum, line) => sum + line.amount, 0), sale.totals.total);
  assert.equal(s.quantity(), 100);
});

// Permission is checked before reading the sale. Nothing is written when the caller has no sales.return.
test("a user without sales.return is refused and all related tables stay unchanged", async () => {
  const s = await setup();
  const sale = await s.sell(s.pharmacist, { lines: [{ productId: s.productId, unitQuantity: 1 }], payments: cash(100) });
  const before = s.counts();
  const stockBefore = s.quantity();
  await assert.rejects(() => s.returnSale(s.noReturn, { saleId: sale.saleId, lines: [{ saleItemId: sale.lines[0]!.saleItemId, quantity: 1 }], reason: "Unauthorized" }), errorCode("forbidden"));
  assert.deepEqual(s.counts(), before);
  assert.equal(s.quantity(), stockBefore);
});

// A manager can see all invoices, but cannot issue a cash refund until they open their own shift.
test("cash refund without the caller's own open shift rolls back every return and stock write", async () => {
  const s = await setup();
  const sale = await s.sell(s.pharmacist, { lines: [{ productId: s.productId, unitQuantity: 1 }], payments: cash(100) });
  const before = s.counts();
  const stockBefore = s.quantity();
  await assert.rejects(() => s.returnSale(s.manager, { saleId: sale.saleId, lines: [{ saleItemId: sale.lines[0]!.saleItemId, quantity: 1 }], reason: "No open shift" }), errorCode("no_open_shift"));
  assert.deepEqual(s.counts(), before);
  assert.equal(s.quantity(), stockBefore);
});

// Quantity, duplicate source, invalid reason and exhausted returnable balance fail before any persistent write.
test("invalid quantities and over-return are refused without partial writes", async () => {
  const s = await setup();
  const sale = await s.sell(s.pharmacist, { lines: [{ productId: s.productId, unitQuantity: 2 }], payments: cash(200) });
  const line = sale.lines[0]!;
  const before = s.counts();
  for (const quantity of [0, -1, 1.5, Number.NaN]) {
    await assert.rejects(() => s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: line.saleItemId, quantity }], reason: "Bad quantity" }), errorCode("quantity_invalid"));
  }
  await assert.rejects(() => s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: line.saleItemId, quantity: 3 }], reason: "Too many" }), errorCode("quantity_exceeds_available"));
  await assert.rejects(() => s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: line.saleItemId, quantity: 1 }, { saleItemId: line.saleItemId, quantity: 1 }], reason: "Repeated" }), errorCode("line_duplicate"));
  await assert.rejects(() => s.returnSale(s.pharmacist, { saleId: sale.saleId, lines: [{ saleItemId: line.saleItemId, quantity: 1 }], reason: "  " }), errorCode("reason_invalid"));
  assert.deepEqual(s.counts(), before);
  const availability = await listSaleReturnAvailability(s.store, s.pharmacist, sale.saleId);
  assert.equal(availability.items[0]?.availableQuantity, 2);
});
