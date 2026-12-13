// Task 4.15. Receiving a purchase invoice, on real storage (in memory), real permission checks, real triggers and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { addProductUnit } from "../../core/src/product-units.ts";
import { createSupplier } from "../../core/src/suppliers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { verifyStockBalances, listStockMovements } from "../../core/src/stock.ts";
import { cancelPurchaseDraft, createPurchaseDraft, getPurchase, updatePurchaseDraft, type PurchaseLineInput } from "../../core/src/purchases.ts";
import { receivePurchase, PurchaseReceiveError } from "../../core/src/purchase-receive.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
const code = (expected: string) => (e: unknown) => e instanceof PurchaseReceiveError && e.code === expected;
type Who = { pharmacyId: string; userId: string };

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
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const userWith = async (role: string, username: string): Promise<Who> => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const product = async (name: string, sku: string) =>
    (await createProduct(store, owner, { name, sku, baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const supplier = async (name: string) => (await createSupplier(store, owner, { name })).supplierId;
  const location = (name: string) =>
    store.transaction(owner, (tx) => tx.insert("storage_locations", { name, kind: "shelf" }), { action: "test.location", entityType: "storage_location" });
  const setStatus = (table: string, id: string, status: string) =>
    store.transaction(owner, (tx) => tx.update(table, id, { status }), { action: "test.status", entityType: table });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const counts = () => ({ movements: n("inventory_movements"), balances: n("inventory_balances"), batches: n("batches") });
  const qty = (batchId: string, locationId: string | null = null) =>
    (db.prepare(`SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS ?`).get(batchId, locationId) as { quantity: number } | undefined)?.quantity;
  const auditRows = (action: string) => db.prepare(`SELECT metadata FROM audit_events WHERE action = ? ORDER BY seq`).all(action) as { metadata: string | null }[];
  return { db, store, owner, userWith, product, supplier, location, setStatus, counts, qty, auditRows };
}
const line = (productId: string, extra: Partial<PurchaseLineInput> = {}): PurchaseLineInput =>
  ({ productId, unitQuantity: 2, unitPrice: 500, batchNo: "B1", expiryDate: "2028-01-31", ...extra });

test("receiving brings every line onto the shelf in base units, closes the invoice and explains each movement", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const q = await s.product("Panadol", "PAN-1");
  const carton = (await addProductUnit(s.store, s.owner, p, { name: "carton", factor: 12, sellingPrice: 1000 })).unitId;
  const sup = await s.supplier("Al Noor");
  const shelf = await s.location("Shelf A");
  const { purchaseId } = await createPurchaseDraft(s.store, s.owner, {
    supplierId: sup, invoiceNo: "INV-1", lines: [line(p, { unitId: carton, unitQuantity: 3 }), line(q, { unitQuantity: 5, batchNo: "Q1" })],
  }, { today: TODAY });
  assert.deepEqual([s.counts().movements, s.counts().balances], [0, 0]); // 4.14 touched no stock
  const seen = (await getPurchase(s.store, s.owner, purchaseId, { today: TODAY })).version;
  const got = await receivePurchase(s.store, s.owner, purchaseId, { locationId: shelf, expectedVersion: seen }, { today: TODAY });
  assert.equal(got.units, 36 + 5);
  assert.equal(got.lines.length, 2);
  const detail = await getPurchase(s.store, s.owner, purchaseId, { today: TODAY });
  assert.equal(detail.status, "completed");
  for (const l of detail.lines) assert.equal(s.qty(l.batchId, shelf), l.quantity);
  assert.equal(detail.lines.find((l) => l.productId === p)?.quantity, 36);
  const moves = await listStockMovements(s.store, s.owner, { productId: p });
  assert.equal(moves.items.length, 1);
  assert.equal(moves.items[0]?.type, "purchase_receive");
  assert.equal(moves.items[0]?.quantity, 36);
  assert.equal(s.db.prepare(`SELECT count(*) AS c FROM inventory_movements WHERE reference_type = 'purchase' AND reference_id = ?`).get(purchaseId)?.["c"], 2);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
  const audit = s.auditRows("purchase.receive");
  assert.deepEqual(audit.map((a) => JSON.parse(a.metadata ?? "{}")), [{ lines: "2", units: "41" }]);
  assert.doesNotMatch(JSON.stringify(audit), /INV-1|B1|Q1/);
});

test("a second batch of the same product adds to the shelf; no location is allowed", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const a = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "1", lines: [line(p, { unitQuantity: 4 })] }, { today: TODAY });
  const b = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "2", lines: [line(p, { unitQuantity: 6 })] }, { today: TODAY }); // same batch B1
  await receivePurchase(s.store, s.owner, a.purchaseId, {}, { today: TODAY });
  await receivePurchase(s.store, s.owner, b.purchaseId, {}, { today: TODAY });
  const batchId = (await getPurchase(s.store, s.owner, a.purchaseId)).lines[0]!.batchId;
  assert.equal(s.qty(batchId), 10);
  assert.equal(s.counts().movements, 2);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
});

test("a received, cancelled or already received invoice is never received again, and a received one is frozen", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const a = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "1", lines: [line(p)] }, { today: TODAY });
  const b = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "2", lines: [line(p, { batchNo: "B2" })] }, { today: TODAY });
  await receivePurchase(s.store, s.owner, a.purchaseId, {}, { today: TODAY });
  const snapshot = s.counts();
  await assert.rejects(receivePurchase(s.store, s.owner, a.purchaseId, {}, { today: TODAY }), code("not_draft"));
  await cancelPurchaseDraft(s.store, s.owner, b.purchaseId, "mistake");
  await assert.rejects(receivePurchase(s.store, s.owner, b.purchaseId, {}, { today: TODAY }), code("not_draft"));
  await assert.rejects(receivePurchase(s.store, s.owner, "missing", {}, { today: TODAY }), code("purchase_not_found"));
  await assert.rejects(cancelPurchaseDraft(s.store, s.owner, a.purchaseId, "late"), (e) => (e as { code?: string }).code === "not_draft");
  await assert.rejects(updatePurchaseDraft(s.store, s.owner, a.purchaseId, { lines: [line(p, { unitQuantity: 9 })] }, { today: TODAY }), (e) => (e as { code?: string }).code === "not_draft");
  assert.deepEqual(s.counts(), snapshot);
  assert.equal(s.qty((await getPurchase(s.store, s.owner, a.purchaseId)).lines[0]!.batchId), 2);
});

test("every refused receipt writes NOTHING and leaves the invoice a draft", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const q = await s.product("Panadol", "PAN-1");
  const sup = await s.supplier("Al Noor");
  const off = await s.location("Old shelf");
  await s.setStatus("storage_locations", off, "inactive");
  const mk = (no: string, ...lines: PurchaseLineInput[]) => createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: no, lines }, { today: TODAY });
  const expiring = await mk("1", line(p, { batchNo: "E1", expiryDate: "2026-07-01" }));
  const twoLines = await mk("2", line(p, { batchNo: "OK" }), line(q, { batchNo: "Q1" }));
  const plain = await mk("3", line(p, { batchNo: "P3" }));
  const snapshot = s.counts();
  const refuse = async (id: string, expected: string, options = {}, today = TODAY) => {
    await assert.rejects(receivePurchase(s.store, s.owner, id, options, { today }), code(expected), expected);
    assert.deepEqual(s.counts(), snapshot, `${expected} wrote something`);
    assert.equal((await getPurchase(s.store, s.owner, id, { today })).status, "draft");
  };
  await refuse(expiring.purchaseId, "batch_expired", {}, "2026-07-02");
  await refuse(plain.purchaseId, "location_not_found", { locationId: "missing" });
  await refuse(plain.purchaseId, "location_inactive", { locationId: off });
  await refuse(plain.purchaseId, "conflict", { expectedVersion: 999 });
  await refuse(plain.purchaseId, "location_invalid", { locationId: "" });
  // the last line cannot be received: the first line must not stay received either
  await s.setStatus("products", q, "inactive");
  await refuse(twoLines.purchaseId, "product_inactive");
  await s.setStatus("products", q, "active");
  const batchP = (await getPurchase(s.store, s.owner, plain.purchaseId)).lines[0]!.batchId;
  await s.setStatus("batches", batchP, "inactive");
  await refuse(plain.purchaseId, "batch_inactive");
});

test("who may receive: purchases.receive only", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const keeper = await s.userWith("storekeeper", "keeper");
  const cashier = await s.userWith("cashier", "cashier");
  const accountant = await s.userWith("accountant", "acc");
  const a = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "1", lines: [line(p)] }, { today: TODAY });
  const snapshot = s.counts();
  await assert.rejects(receivePurchase(s.store, cashier, a.purchaseId, {}, { today: TODAY }), code("forbidden"));
  await assert.rejects(receivePurchase(s.store, accountant, a.purchaseId, {}, { today: TODAY }), code("forbidden"));
  assert.deepEqual(s.counts(), snapshot);
  await receivePurchase(s.store, keeper, a.purchaseId, {}, { today: TODAY });
  assert.equal((await getPurchase(s.store, s.owner, a.purchaseId)).status, "completed");
});
