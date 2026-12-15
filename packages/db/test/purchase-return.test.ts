// Task 4.26 — supplier returns on real SQLite, real permissions, triggers, audit and stock balances.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createSupplier } from "../../core/src/suppliers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { createPurchaseDraft, getPurchase, type PurchaseLineInput } from "../../core/src/purchases.ts";
import { receivePurchase } from "../../core/src/purchase-receive.ts";
import { createPurchaseReturn, listPurchaseReturnAvailability, PurchaseReturnError } from "../../core/src/purchase-return.ts";
import { verifyStockBalances } from "../../core/src/stock.ts";
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
const errorCode = (code: string) => (error: unknown) => error instanceof PurchaseReturnError && error.code === code;
async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  let clock = 1_800_000_000_000;
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const productId = (await createProduct(store, owner, {
    name: "Amoxil", sku: "AMX-1", baseUnit: "box", categoryId: null,
    sellingPrice: 1000, purchasePrice: 500, minStock: 0, maxStock: null,
  })).productId;
  const supplierId = (await createSupplier(store, owner, { name: "Al Noor" })).supplierId;
  const locationId = await store.transaction(owner, (tx) => tx.insert("storage_locations", { name: "Shelf A", kind: "shelf" }), { action: "test.location", entityType: "storage_location" });
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const cashierId = (await createUser(deps, owner, { username: "cashier", displayName: "Cashier", password: "correct-horse-9", role: "cashier" })).userId;
  const cashier: Who = { pharmacyId, userId: cashierId };
  const line = (extra: Partial<PurchaseLineInput> = {}): PurchaseLineInput => ({
    productId, unitQuantity: 5, unitPrice: 500, discount: 100, batchNo: "B1", expiryDate: "2028-01-31", ...extra,
  });
  const n = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const quantity = (batchId: string) => Number((db.prepare("SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id = ?").get(batchId, locationId) as { quantity: number } | undefined)?.quantity ?? 0);
  return { db, store, owner, cashier, productId, supplierId, locationId, line, n, quantity };
}

test("partial then full supplier return uses cumulative invoice-discount arithmetic and the source batch", async () => {
  const s = await setup();
  const draft = await createPurchaseDraft(s.store, s.owner, {
    supplierId: s.supplierId, invoiceNo: "INV-426-1", invoiceDiscount: 200, lines: [s.line()],
  }, { today: TODAY });
  await receivePurchase(s.store, s.owner, draft.purchaseId, { locationId: s.locationId }, { today: TODAY });
  const purchaseBefore = await getPurchase(s.store, s.owner, draft.purchaseId, { today: TODAY });
  const itemId = purchaseBefore.lines[0]!.id;
  const batchId = purchaseBefore.lines[0]!.batchId;
  const batchCostBefore = Number((s.db.prepare("SELECT unit_cost FROM batches WHERE id = ?").get(batchId) as { unit_cost: number }).unit_cost);
  const originalReceiptCount = Number((s.db.prepare("SELECT count(*) AS c FROM inventory_movements WHERE reference_type = 'purchase' AND reference_id = ?").get(draft.purchaseId) as { c: number }).c);
  assert.equal(purchaseBefore.total, 2200);
  assert.equal(s.quantity(batchId), 5);

  const beforeAvailability = await listPurchaseReturnAvailability(s.store, s.owner, draft.purchaseId);
  assert.equal(beforeAvailability.items[0]!.availableQuantity, 5);
  const first = await createPurchaseReturn(s.store, s.owner, {
    purchaseId: draft.purchaseId, lines: [{ purchaseItemId: itemId, quantity: 2 }], reason: "Damaged outer packaging",
  }, { today: TODAY });
  assert.equal(first.total, 880);
  assert.equal(first.movementCount, 1);
  assert.equal(s.quantity(batchId), 3);
  const firstItem = s.db.prepare("SELECT id, purchase_item_id, quantity, amount FROM purchase_return_items WHERE purchase_return_id = ?").get(first.purchaseReturnId) as Record<string, unknown>;
  assert.equal(firstItem["purchase_item_id"], itemId);
  assert.equal(firstItem["quantity"], 2);
  assert.equal(firstItem["amount"], 880);
  const move = s.db.prepare("SELECT type, quantity, reference_type, reference_id, batch_id, location_id FROM inventory_movements WHERE reference_id = ?").get(firstItem["id"]) as Record<string, unknown>;
  assert.equal(move["type"], "return_out");
  assert.equal(move["quantity"], -2);
  assert.equal(move["reference_type"], "purchase_return_item");
  assert.equal(move["batch_id"], batchId);
  assert.equal(move["location_id"], s.locationId);

  const availableAfterFirst = await listPurchaseReturnAvailability(s.store, s.owner, draft.purchaseId);
  assert.equal(availableAfterFirst.items[0]!.returnedQuantity, 2);
  assert.equal(availableAfterFirst.items[0]!.availableQuantity, 3);
  assert.equal(availableAfterFirst.items[0]!.returnedAmount, 880);
  const second = await createPurchaseReturn(s.store, s.owner, {
    purchaseId: draft.purchaseId, lines: [{ purchaseItemId: itemId, quantity: 3 }], reason: "Remaining quantity returned",
  }, { today: TODAY });
  assert.equal(second.total, 1320);
  assert.equal(s.quantity(batchId), 0);
  assert.equal(first.total + second.total, purchaseBefore.total);
  assert.equal((await getPurchase(s.store, s.owner, draft.purchaseId, { today: TODAY })).total, purchaseBefore.total);
  assert.equal((await getPurchase(s.store, s.owner, draft.purchaseId, { today: TODAY })).status, "completed");
  assert.equal(Number((s.db.prepare("SELECT unit_cost FROM batches WHERE id = ?").get(batchId) as { unit_cost: number }).unit_cost), batchCostBefore);
  assert.equal(Number((s.db.prepare("SELECT count(*) AS c FROM inventory_movements WHERE reference_type = 'purchase' AND reference_id = ?").get(draft.purchaseId) as { c: number }).c), originalReceiptCount);
  assert.equal(Number((s.db.prepare("SELECT count(*) AS c FROM audit_events WHERE action = 'purchase.return'").get() as { c: number }).c), 2);
  assert.equal(s.n("payments"), 0);
  assert.equal(s.n("cash_movements"), 0);
  assert.equal(s.db.prepare("SELECT count(*) AS c FROM purchase_returns WHERE purchase_id = ? AND status = 'completed'").get(draft.purchaseId)?.["c"], 2);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
});

test("over-return and a user without purchases.return write nothing", async () => {
  const s = await setup();
  const draft = await createPurchaseDraft(s.store, s.owner, {
    supplierId: s.supplierId, invoiceNo: "INV-426-2", lines: [s.line({ batchNo: "B2", discount: 0 })],
  }, { today: TODAY });
  await receivePurchase(s.store, s.owner, draft.purchaseId, { locationId: s.locationId }, { today: TODAY });
  const purchase = await getPurchase(s.store, s.owner, draft.purchaseId, { today: TODAY });
  const itemId = purchase.lines[0]!.id;
  const batchId = purchase.lines[0]!.batchId;
  const before = { returns: s.n("purchase_returns"), items: s.n("purchase_return_items"), movements: s.n("inventory_movements"), quantity: s.quantity(batchId) };
  await assert.rejects(createPurchaseReturn(s.store, s.owner, {
    purchaseId: draft.purchaseId, lines: [{ purchaseItemId: itemId, quantity: 6 }], reason: "Too many",
  }, { today: TODAY }), errorCode("quantity_exceeds_available"));
  await assert.rejects(createPurchaseReturn(s.store, s.cashier, {
    purchaseId: draft.purchaseId, lines: [{ purchaseItemId: itemId, quantity: 1 }], reason: "No permission",
  }, { today: TODAY }), errorCode("forbidden"));
  assert.deepEqual({ returns: s.n("purchase_returns"), items: s.n("purchase_return_items"), movements: s.n("inventory_movements"), quantity: s.quantity(batchId) }, before);
});

 test("a return cannot remove more stock than is currently on hand", async () => {
  const s = await setup();
  const draft = await createPurchaseDraft(s.store, s.owner, {
    supplierId: s.supplierId, invoiceNo: "INV-426-3", lines: [s.line({ batchNo: "B3", discount: 0 })],
  }, { today: TODAY });
  await receivePurchase(s.store, s.owner, draft.purchaseId, { locationId: s.locationId }, { today: TODAY });
  const purchase = await getPurchase(s.store, s.owner, draft.purchaseId, { today: TODAY });
  const itemId = purchase.lines[0]!.id;
  const batchId = purchase.lines[0]!.batchId;
  // Simulate four base units already leaving the batch through the normal stock gate.
  await s.store.transaction(s.owner, async (tx) => {
    const { applyStockMovement } = await import("../../core/src/stock.ts");
    await applyStockMovement(tx, { productId: s.productId, batchId, locationId: s.locationId, type: "sale", quantity: -4, referenceType: "test_sale", referenceId: "return-stock-test" }, { today: TODAY });
  }, { action: "test.stock", entityType: "inventory_movement" });
  const before = { returns: s.n("purchase_returns"), items: s.n("purchase_return_items"), movements: s.n("inventory_movements"), quantity: s.quantity(batchId) };
  await assert.rejects(createPurchaseReturn(s.store, s.owner, {
    purchaseId: draft.purchaseId, lines: [{ purchaseItemId: itemId, quantity: 2 }], reason: "Not enough stock left",
  }, { today: TODAY }), errorCode("stock_unavailable"));
  assert.deepEqual({ returns: s.n("purchase_returns"), items: s.n("purchase_return_items"), movements: s.n("inventory_movements"), quantity: s.quantity(batchId) }, before);
});
