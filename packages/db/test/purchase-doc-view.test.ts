// Task 4.16.5.3: one purchase request or order with the supplier name and the product names a screen shows.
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
  return { store, owner, cashier, productId, supplierId };
}

test("an order comes with its supplier name, product name and base unit", async () => {
  const s = await setup();
  const o = await po.createPurchaseOrder(s.store, s.owner, { supplierId: s.supplierId, lines: [{ productId: s.productId, unitQuantity: 3, unitPrice: 500 }] }, day);
  const v = await po.getPurchaseOrderView(s.store, s.owner, o.id);
  assert.equal(v.header["order_no"], o.number);
  assert.equal(v.supplierName, "Sup");
  assert.equal(v.namesHidden, false);
  assert.equal(v.lines.length, 1);
  assert.equal(v.lines[0]?.productName, "Med");
  assert.equal(v.lines[0]?.baseUnit, "box");
  assert.equal(v.lines[0]?.unitName, null);
  assert.equal(v.lines[0]?.row["unit_price"], 500);
});

test("a request with no supplier has no supplier name; an unknown id is not_found", async () => {
  const s = await setup();
  const r = await po.createPurchaseRequest(s.store, s.owner, { lines: [{ productId: s.productId, unitQuantity: 2, note: "urgent" }] }, day);
  const v = await po.getPurchaseRequestView(s.store, s.owner, r.id);
  assert.equal(v.supplierName, null);
  assert.equal(v.lines[0]?.row["note"], "urgent");
  await assert.rejects(po.getPurchaseRequestView(s.store, s.owner, "00000000-0000-0000-0000-000000000000"), code("not_found"));
  await assert.rejects(po.getPurchaseOrderView(s.store, s.owner, ""), code("not_found"));
});

test("without purchases.view nothing is shown; without products.view the names are hidden, not invented", async () => {
  const s = await setup();
  const o = await po.createPurchaseOrder(s.store, s.owner, { supplierId: s.supplierId, lines: [{ productId: s.productId, unitQuantity: 1, unitPrice: 10 }] }, day);
  await assert.rejects(po.getPurchaseOrderView(s.store, s.cashier, o.id), code("forbidden"));
  const blind = {
    read: <T>(scope: { pharmacyId: string; userId: string }, work: (r: never) => Promise<T>) =>
      s.store.read(scope, (r) => work(Object.assign(Object.create(r), { can: (p: string) => (p === "products.view" ? false : r.can(p)) }) as never)),
    transaction: s.store.transaction.bind(s.store),
  };
  const v = await po.getPurchaseOrderView(blind as never, s.owner, o.id);
  assert.equal(v.namesHidden, true);
  assert.equal(v.supplierName, "Sup");
  assert.equal(v.lines[0]?.productName, null);
  assert.equal(v.lines[0]?.unitName, null);
});
