// Task 4.17: receiving a purchase order in parts. Several invoices for one order, the order moves approved -> partially_received -> received,
// what arrived is read from the completed invoices, and the discount and tax of the order add up exactly over the deliveries.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createSupplier } from "../../core/src/suppliers.ts";
import { createUser } from "../../core/src/user-management.ts";
import * as po from "../../core/src/purchase-orders.ts";
import { createPurchaseDraftFromOrder, updatePurchaseDraft, PurchaseError } from "../../core/src/purchases.ts";
import { receivePurchase, PurchaseReceiveError } from "../../core/src/purchase-receive.ts";
import { invoiceDiscountShare, proportionalShare, type OrderLineProgress } from "../../core/src/purchase-order-receiving.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const day = { today: "2026-12-14" };
const failsWith = (c: string) => (e: unknown) => (e instanceof PurchaseError || e instanceof PurchaseReceiveError || e instanceof po.PurchaseOrderError) && e.code === c;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  const owner = { pharmacyId, userId };
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const cashier = { pharmacyId, userId: (await createUser(deps, owner, { username: "cashier1", displayName: "c", password: "correct-horse-9", role: "cashier" })).userId };
  const a = (await createProduct(store, owner, { name: "MedA", sku: "S1", baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const b = (await createProduct(store, owner, { name: "MedB", sku: "S2", baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const { supplierId } = await createSupplier(store, owner, { name: "Sup" });
  const n = (sql: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${sql}`).get() as { c: number }).c);
  const sum = (column: string, from: string) => Number((db.prepare(`SELECT ifnull(sum(${column}),0) AS c FROM ${from}`).get() as { c: number }).c);
  return { db, store, owner, cashier, a, b, supplierId, n, sum };
}

/** An approved order: 10 x A at 500 (line discount 100, tax 40), 6 x B at 200; an extra discount of 90 on the whole order. */
async function approved() {
  const s = await setup();
  const o = await po.createPurchaseOrder(s.store, s.owner, {
    supplierId: s.supplierId, invoiceDiscount: 90,
    lines: [{ productId: s.a, unitQuantity: 10, unitPrice: 500, discount: 100, tax: 40 }, { productId: s.b, unitQuantity: 6, unitPrice: 200 }],
  }, day);
  const view = await po.getPurchaseOrder(s.store, s.owner, o.id);
  const itemOf = (productId: string) => String(view.lines.find((l) => l["product_id"] === productId)!["id"]);
  await po.approvePurchaseOrder(s.store, s.owner, o.id);
  const status = async () => (await po.getPurchaseOrder(s.store, s.owner, o.id)).header["status"];
  const progress = () => po.getPurchaseOrderReceiving(s.store, s.owner, o.id);
  const pick = (productId: string, batchNo: string, unitQuantity?: number) => ({ orderItemId: itemOf(productId), batchNo, expiryDate: "2028-01-31", ...(unitQuantity === undefined ? {} : { unitQuantity }) });
  return { ...s, orderId: o.id, header: view.header, itemOf, status, progress, pick };
}

test("an order arrives in three deliveries: partially_received, partially_received, received; the invoices add up to the order", async () => {
  const s = await approved();
  const first = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 4)] }, day);
  await receivePurchase(s.store, s.owner, first.purchaseId, {}, day);
  assert.equal(await s.status(), "partially_received");
  let p = await s.progress();
  assert.equal(p.complete, false);
  assert.equal(p.receivedQuantity, 4);
  assert.equal(p.orderedQuantity, 16);
  // the lines are created in the same millisecond, so their order is not fixed: compare them by product, not by position
  assert.deepEqual(p.lines.map((l) => [l.productId === s.a ? "A" : "B", l.receivedQuantity, l.remainingQuantity]).sort(), [["A", 4, 6], ["B", 0, 6]]);

  // a second draft may be opened once the first was received; with no count it takes everything still waiting for the chosen line
  const second = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.a, "A2", 3), s.pick(s.b, "B1")] }, day);
  await receivePurchase(s.store, s.owner, second.purchaseId, {}, day);
  assert.equal(await s.status(), "partially_received");
  p = await s.progress();
  assert.deepEqual(p.lines.map((l) => [l.productId === s.a ? "A" : "B", l.remainingQuantity]).sort(), [["A", 3], ["B", 0]]);

  const third = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-3", batches: [s.pick(s.a, "A3")] }, day);
  await receivePurchase(s.store, s.owner, third.purchaseId, {}, day);
  assert.equal(await s.status(), "received");
  p = await s.progress();
  assert.equal(p.complete, true);
  assert.equal(p.receivedQuantity, 16);

  // exactly the order: discount, tax and total of the three invoices add up to the order, to the last unit
  const order = s.header;
  assert.equal(s.sum("total", "purchases WHERE status = 'completed'"), Number(order["total"]));
  assert.equal(s.sum("tax", "purchases WHERE status = 'completed'"), Number(order["tax"]));
  assert.equal(s.sum("discount", "purchases WHERE status = 'completed'"), Number(order["discount"]));
  assert.equal(s.n("inventory_movements"), 4);
  assert.equal(s.sum("quantity", "inventory_movements"), 16);
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-4", batches: [s.pick(s.a, "A4")] }, day), failsWith("order_not_open"));
});

test("one open draft per order, and a partly received order can no longer be cancelled", async () => {
  const s = await approved();
  const first = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 2)] }, day);
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.b, "B1", 1)] }, day), failsWith("order_has_draft"));
  await receivePurchase(s.store, s.owner, first.purchaseId, {}, day);
  await assert.rejects(po.cancelPurchaseOrder(s.store, s.owner, s.orderId, "x"), failsWith("status_invalid"));
  await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.b, "B1", 1)] }, day);
  assert.equal(await s.status(), "partially_received");
});

test("more than is waiting is refused, at the draft and again at the receipt; nothing is written", async () => {
  const s = await approved();
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 11)] }, day), failsWith("order_over_received"));
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 0)] }, day), failsWith("quantity_invalid"));
  assert.equal(s.n("purchases"), 0);

  const first = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 7)] }, day);
  await receivePurchase(s.store, s.owner, first.purchaseId, {}, day);
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.a, "A2", 4)] }, day), failsWith("order_over_received"));

  // a draft edited by hand to bring in more than what is left is refused when received
  const second = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.a, "A2", 3)] }, day);
  await updatePurchaseDraft(s.store, s.owner, second.purchaseId, { lines: [{ productId: s.a, unitQuantity: 4, unitPrice: 500, batchNo: "A2", expiryDate: "2028-01-31" }] }, day);
  const before = { movements: s.n("inventory_movements"), completed: s.n("purchases WHERE status = 'completed'") };
  await assert.rejects(receivePurchase(s.store, s.owner, second.purchaseId, {}, day), failsWith("order_over_received"));
  assert.deepEqual({ movements: s.n("inventory_movements"), completed: s.n("purchases WHERE status = 'completed'") }, before);
  assert.equal(await s.status(), "partially_received");

  // a line added by hand for another product of the SAME order is fine, as long as it is within what is waiting
  await updatePurchaseDraft(s.store, s.owner, second.purchaseId, { invoiceDiscount: 0, lines: [{ productId: s.a, unitQuantity: 3, unitPrice: 500, batchNo: "A2", expiryDate: "2028-01-31" }, { productId: s.b, unitQuantity: 1, unitPrice: 200, batchNo: "B1", expiryDate: "2028-01-31" }] }, day);
  await receivePurchase(s.store, s.owner, second.purchaseId, {}, day);
  assert.equal(await s.status(), "partially_received");
});

test("a product outside the order is refused (order_mismatch) and a line already received in full cannot be taken again", async () => {
  const s = await approved();
  const outside = (await createProduct(s.store, s.owner, { name: "Other", sku: "S3", baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const draft = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 2)] }, day);
  await updatePurchaseDraft(s.store, s.owner, draft.purchaseId, { invoiceDiscount: 0, lines: [{ productId: outside, unitQuantity: 1, unitPrice: 5, batchNo: "X1", expiryDate: "2028-01-31" }] }, day);
  await assert.rejects(receivePurchase(s.store, s.owner, draft.purchaseId, {}, day), failsWith("order_mismatch"));
  assert.equal(s.n("inventory_movements"), 0);

  await updatePurchaseDraft(s.store, s.owner, draft.purchaseId, { invoiceDiscount: 0, lines: [{ productId: s.b, unitQuantity: 6, unitPrice: 200, batchNo: "B1", expiryDate: "2028-01-31" }] }, day);
  await receivePurchase(s.store, s.owner, draft.purchaseId, {}, day);
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.b, "B2")] }, day), failsWith("order_over_received"));
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [s.pick(s.b, "B2"), s.pick(s.b, "B3")] }, day), failsWith("order_lines_invalid"));
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [{ orderItemId: "nope", batchNo: "Z", expiryDate: "2028-01-31" }] }, day), failsWith("order_lines_invalid"));
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-2", batches: [] }, day), failsWith("order_lines_invalid"));
});

test("an open draft counts for nothing yet, a missing order is not found, and a cashier may neither draft nor receive", async () => {
  const s = await approved();
  const draft = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "I-1", batches: [s.pick(s.a, "A1", 5)] }, day);
  assert.equal((await s.progress()).receivedQuantity, 0);
  assert.equal((await s.progress()).status, "approved");
  await assert.rejects(po.getPurchaseOrderReceiving(s.store, s.owner, "no-such-order"), failsWith("not_found"));
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.cashier, s.orderId, { invoiceNo: "I-9", batches: [s.pick(s.b, "B1")] }, day), failsWith("forbidden"));
  await assert.rejects(receivePurchase(s.store, s.cashier, draft.purchaseId, {}, day), failsWith("forbidden"));
  assert.equal(s.n("inventory_movements"), 0);
});

test("the shares add up: line discount and tax, and the discount of the whole order, over any split", () => {
  // 10 split over three equal deliveries of a line of 3
  const parts = [0, 1, 2].map((k) => proportionalShare(10, k, k + 1, 3));
  assert.deepEqual(parts, [3, 3, 4]);
  assert.equal(parts.reduce((a, b) => a + b, 0), 10);
  assert.equal(proportionalShare(0, 0, 3, 3), 0);
  assert.equal(proportionalShare(10, 3, 3, 3), 0);
  assert.equal(proportionalShare(1_000_000_000_000, 1, 2, 3) + proportionalShare(1_000_000_000_000, 0, 1, 3) + proportionalShare(1_000_000_000_000, 2, 3, 3), 1_000_000_000_000);

  const line = (itemId: string, factor: number, price: number, ordered: number, received: number): OrderLineProgress => ({
    itemId, productId: itemId, unitId: null, unitFactor: factor, orderedUnits: ordered / factor, orderedQuantity: ordered,
    receivedQuantity: received, remainingQuantity: ordered - received, unitPrice: price, discount: 0, tax: 0,
  });
  // mixed pack sizes: a line of 10 packs of 12 and a line of 7 single units; 101 to share, delivered in two parts
  const a = (got: number) => line("a", 12, 30, 120, got);
  const b = (got: number) => line("b", 1, 5, 7, got);
  const first = invoiceDiscountShare([a(0), b(0)], new Map([["a", 48], ["b", 3]]), 101);
  const last = invoiceDiscountShare([a(48), b(3)], new Map([["a", 72], ["b", 4]]), 101);
  assert.equal(first + last, 101);
  assert.ok(first > 0 && last > 0);
  assert.equal(invoiceDiscountShare([a(0), b(0)], new Map(), 101), 0);
  assert.equal(invoiceDiscountShare([a(0), b(0)], new Map([["a", 120], ["b", 7]]), 0), 0);
});
