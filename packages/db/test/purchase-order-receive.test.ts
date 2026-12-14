// Task 4.16.4: an approved order becomes a draft invoice, and receiving it closes the order.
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

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const day = { today: "2026-12-14" };
const code = (c: string) => (e: unknown) => e instanceof po.PurchaseOrderError && e.code === c;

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
  const { productId } = await createProduct(store, owner, { name: "Med", sku: "S1", baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null });
  const { supplierId } = await createSupplier(store, owner, { name: "Sup" });
  const n = (sql: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${sql}`).get() as { c: number }).c);
  return { db, store, owner, cashier, productId, supplierId, n };
}

import { createPurchaseDraftFromOrder, updatePurchaseDraft, PurchaseError } from "../../core/src/purchases.ts";
import { receivePurchase, PurchaseReceiveError } from "../../core/src/purchase-receive.ts";

const failsWith = (c: string) => (e: unknown) => (e instanceof PurchaseError || e instanceof PurchaseReceiveError) && e.code === c;
async function approved() {
  const s = await setup();
  const o = await po.createPurchaseOrder(s.store, s.owner, { supplierId: s.supplierId, invoiceDiscount: 50, lines: [{ productId: s.productId, unitQuantity: 4, unitPrice: 500 }] }, day);
  const itemId = String((await po.getPurchaseOrder(s.store, s.owner, o.id)).lines[0]!["id"]);
  await po.approvePurchaseOrder(s.store, s.owner, o.id);
  const input = { invoiceNo: "INV-1", batches: [{ orderItemId: itemId, batchNo: "B1", expiryDate: "2028-01-31" }] };
  const status = async () => (await po.getPurchaseOrder(s.store, s.owner, o.id)).header["status"];
  return { ...s, orderId: o.id, input, status };
}

test("the draft inherits the order, and receiving it marks the order received", async () => {
  const s = await approved();
  const p = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, s.input, day);
  assert.equal(p.total, 1950);
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { ...s.input, invoiceNo: "INV-2" }, day), failsWith("order_has_draft"));
  await assert.rejects(po.cancelPurchaseOrder(s.store, s.owner, s.orderId, "x"), code("has_invoice"));
  await receivePurchase(s.store, s.owner, p.purchaseId, {}, day);
  assert.equal(await s.status(), "received");
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, s.input, day), failsWith("order_not_open"));
});

test("an invoice with LESS than the order is a partial receipt (4.17); more than the order is refused and nothing changes", async () => {
  const s = await approved();
  const p = await createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, s.input, day);
  await updatePurchaseDraft(s.store, s.owner, p.purchaseId, { lines: [{ productId: s.productId, unitQuantity: 5, unitPrice: 500, batchNo: "B1", expiryDate: "2028-01-31" }] }, day);
  await assert.rejects(receivePurchase(s.store, s.owner, p.purchaseId, {}, day), failsWith("order_over_received"));
  assert.equal(await s.status(), "approved");
  assert.equal(s.n("inventory_movements"), 0);
  await updatePurchaseDraft(s.store, s.owner, p.purchaseId, { lines: [{ productId: s.productId, unitQuantity: 3, unitPrice: 500, batchNo: "B1", expiryDate: "2028-01-31" }] }, day);
  await receivePurchase(s.store, s.owner, p.purchaseId, {}, day);
  assert.equal(await s.status(), "partially_received");
  assert.equal(s.n("inventory_movements"), 1);
});

test("a missing batch or a draft order writes no invoice", async () => {
  const s = await approved();
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.owner, s.orderId, { invoiceNo: "A", batches: [] }, day), failsWith("order_lines_invalid"));
  await assert.rejects(createPurchaseDraftFromOrder(s.store, s.cashier, s.orderId, s.input, day), failsWith("forbidden"));
  assert.equal(s.n("purchases"), 0);
});
