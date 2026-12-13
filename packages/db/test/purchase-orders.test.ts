// Task 4.16.2: purchase requests and orders on real storage, permissions and audit chain.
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

test("a request is created, numbered, read, edited and audited", async () => {
  const s = await setup();
  const r = await po.createPurchaseRequest(s.store, s.owner, { lines: [{ productId: s.productId, unitQuantity: 3 }] }, day);
  assert.equal(r.number, "PR-000001");
  assert.deepEqual(await po.updatePurchaseRequest(s.store, s.owner, r.id, { lines: [{ productId: s.productId, unitQuantity: 3 }] }, day), { changed: false });
  await po.updatePurchaseRequest(s.store, s.owner, r.id, { lines: [{ productId: s.productId, unitQuantity: 5 }], expectedVersion: 1 }, day);
  const got = await po.getPurchaseRequest(s.store, s.owner, r.id);
  assert.equal(got.header["row_version"], 2);
  assert.equal(got.lines[0]!["quantity"], 5);
  assert.equal(s.n("audit_events WHERE action LIKE 'purchase_request.%'"), 2);
  assert.equal((await po.listPurchaseRequests(s.store, s.owner, { status: "draft" })).length, 1);
});

test("an order: totals, edit, stale copy, duplicate number", async () => {
  const s = await setup();
  const line = { productId: s.productId, unitQuantity: 2, unitPrice: 500, discount: 100, tax: 50 };
  const o = await po.createPurchaseOrder(s.store, s.owner, { number: "A-1", supplierId: s.supplierId, invoiceDiscount: 50, lines: [line] }, day);
  assert.equal((await po.getPurchaseOrder(s.store, s.owner, o.id)).header["total"], 900);
  await po.updatePurchaseOrder(s.store, s.owner, o.id, { lines: [{ ...line, unitQuantity: 3 }] }, day);
  assert.equal((await po.getPurchaseOrder(s.store, s.owner, o.id)).header["total"], 1400);
  await assert.rejects(po.updatePurchaseOrder(s.store, s.owner, o.id, { note: "x", expectedVersion: 1 }, day), code("conflict"));
  await assert.rejects(po.createPurchaseOrder(s.store, s.owner, { number: "a-1", supplierId: s.supplierId, lines: [line] }, day), code("number_taken"));
  await assert.rejects(po.createPurchaseOrder(s.store, s.owner, { lines: [line] }, day), code("supplier_not_found"));
});

test("a failed write leaves nothing behind, and a cashier is refused", async () => {
  const s = await setup();
  const lines = [{ productId: s.productId, unitQuantity: 1 }];
  await assert.rejects(po.createPurchaseRequest(s.store, s.owner, { lines: [...lines, ...lines] }, day), code("duplicate_line"));
  await assert.rejects(po.createPurchaseRequest(s.store, s.cashier, { lines }, day), code("forbidden"));
  await assert.rejects(po.listPurchaseOrders(s.store, s.cashier), code("forbidden"));
  assert.equal(s.n("purchase_requests"), 0);
  assert.equal(s.n("purchase_request_items"), 0);
  assert.ok(s.n("audit_events WHERE outcome = 'denied'") >= 1);
});

test("an approved record cannot be edited", async () => {
  const s = await setup();
  const r = await po.createPurchaseRequest(s.store, s.owner, { lines: [{ productId: s.productId, unitQuantity: 1 }] }, day);
  s.db.prepare("UPDATE purchase_requests SET status = 'approved', approved_at = 1, approved_by = ?").run(s.owner.userId);
  await assert.rejects(po.updatePurchaseRequest(s.store, s.owner, r.id, { note: "x" }, day), code("not_draft"));
});
