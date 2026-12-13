// Task 4.16.3: statuses and request -> order conversion, including the moves that must be refused.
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

type S = Awaited<ReturnType<typeof setup>>;
const request = (s: S) => po.createPurchaseRequest(s.store, s.owner, { lines: [{ productId: s.productId, unitQuantity: 2 }] }, day);
const order = (s: S) => po.createPurchaseOrder(s.store, s.owner, { supplierId: s.supplierId, lines: [{ productId: s.productId, unitQuantity: 2, unitPrice: 500 }] }, day);
const prices = async (s: S, requestId: string) =>
  (await po.getPurchaseRequest(s.store, s.owner, requestId)).lines.map((l) => ({ requestItemId: String(l["id"]), unitPrice: 500 }));

test("request: draft, approved, cancelled, and no way back", async () => {
  const s = await setup();
  const r = await request(s);
  await po.approvePurchaseRequest(s.store, s.owner, r.id);
  const head = (await po.getPurchaseRequest(s.store, s.owner, r.id)).header;
  assert.equal(head["status"], "approved");
  assert.equal(head["approved_by"], s.owner.userId);
  await assert.rejects(po.approvePurchaseRequest(s.store, s.owner, r.id), code("not_draft"));
  await assert.rejects(po.cancelPurchaseRequest(s.store, s.owner, r.id, "  "), code("reason_required"));
  await po.cancelPurchaseRequest(s.store, s.owner, r.id, "not needed");
  await assert.rejects(po.approvePurchaseRequest(s.store, s.owner, r.id), code("not_draft"));
  await assert.rejects(po.cancelPurchaseRequest(s.store, s.owner, r.id, "again"), code("status_invalid"));
  await assert.rejects(po.convertRequestToOrder(s.store, s.owner, r.id, { supplierId: s.supplierId, prices: await prices(s, r.id) }, day), code("not_approved"));
});

test("order: approve, cancel, stale copy, and received orders cannot be cancelled", async () => {
  const s = await setup();
  const o = await order(s);
  await assert.rejects(po.approvePurchaseOrder(s.store, s.owner, o.id, 9), code("conflict"));
  await po.approvePurchaseOrder(s.store, s.owner, o.id, 1);
  await assert.rejects(po.updatePurchaseOrder(s.store, s.owner, o.id, { note: "x" }, day), code("not_draft"));
  s.db.prepare("UPDATE purchase_orders SET status = 'received' WHERE id = ?").run(o.id);
  await assert.rejects(po.cancelPurchaseOrder(s.store, s.owner, o.id, "late"), code("status_invalid"));
  const other = await order(s);
  await po.cancelPurchaseOrder(s.store, s.owner, other.id, "wrong");
  assert.equal((await po.getPurchaseOrder(s.store, s.owner, other.id)).header["status"], "cancelled");
});

test("a cashier can neither approve nor cancel", async () => {
  const s = await setup();
  const o = await order(s);
  await assert.rejects(po.approvePurchaseOrder(s.store, s.cashier, o.id), code("forbidden"));
  await assert.rejects(po.cancelPurchaseOrder(s.store, s.cashier, o.id, "x"), code("forbidden"));
  assert.equal((await po.getPurchaseOrder(s.store, s.owner, o.id)).header["status"], "draft");
});

test("conversion: once only, all or nothing, and the line links survive an edit", async () => {
  const s = await setup();
  const r = await request(s);
  const input = { supplierId: s.supplierId, prices: await prices(s, r.id) };
  await assert.rejects(po.convertRequestToOrder(s.store, s.owner, r.id, input, day), code("not_approved"));
  await po.approvePurchaseRequest(s.store, s.owner, r.id);
  await assert.rejects(po.convertRequestToOrder(s.store, s.owner, r.id, { ...input, prices: [] }, day), code("price_invalid"));
  await assert.rejects(po.convertRequestToOrder(s.store, s.owner, r.id, { ...input, expectedVersion: 1 }, day), code("conflict"));
  assert.equal(s.n("purchase_orders"), 0);
  const o = await po.convertRequestToOrder(s.store, s.owner, r.id, input, day);
  const got = await po.getPurchaseOrder(s.store, s.owner, o.id);
  assert.equal(got.header["request_id"], r.id);
  assert.equal(got.header["total"], 1000);
  assert.equal((await po.getPurchaseRequest(s.store, s.owner, r.id)).header["status"], "converted");
  await assert.rejects(po.convertRequestToOrder(s.store, s.owner, r.id, input, day), code("not_approved"));
  await assert.rejects(po.cancelPurchaseRequest(s.store, s.owner, r.id, "x"), code("status_invalid"));
  await po.updatePurchaseOrder(s.store, s.owner, o.id, { lines: [{ productId: s.productId, unitQuantity: 3, unitPrice: 500 }] }, day);
  assert.equal((await po.getPurchaseOrder(s.store, s.owner, o.id)).lines[0]!["request_item_id"], input.prices[0]!.requestItemId);
});
