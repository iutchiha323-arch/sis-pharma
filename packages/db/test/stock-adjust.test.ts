// Task 4.12. Stock adjustment and write-off, on real storage (in memory), real permission checks and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createUser } from "../../core/src/user-management.ts";
import { applyStockMovement, getProductStock, listStockMovements, verifyStockBalances, StockError } from "../../core/src/stock.ts";
import {
  adjustStock, writeOffStock, writeoffCategoryOf, WRITEOFF_CATEGORIES, WRITEOFF_REFERENCE_TYPES, StockAdjustError,
} from "../../core/src/stock-adjust.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;
const TODAY = "2026-06-15";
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
  const batch = (productId: string, batchNo: string, expiryDate: string) =>
    store.transaction(owner, (tx) => tx.insert("batches", { product_id: productId, batch_no: batchNo, expiry_date: expiryDate, unit_cost: 60 }), { action: "test.batch", entityType: "batch" });
  const location = (name: string) =>
    store.transaction(owner, (tx) => tx.insert("storage_locations", { name, kind: "shelf" }), { action: "test.location", entityType: "storage_location" });
  /** Puts opening stock in through the one door (4.10), as the receiving task will. */
  const receive = async (productId: string, batchId: string, quantity: number, locationId: string | null = null) => {
    let reason: StockError | undefined;
    try {
      await store.transaction(owner, async (tx) => {
        try { await applyStockMovement(tx, { productId, batchId, locationId, type: "purchase_receive", quantity }, { today: TODAY }); } catch (e) { if (e instanceof StockError) reason = e; throw e; }
      }, { action: "test.receive", entityType: "inventory_movement" });
    } catch (e) { throw reason ?? e; }
  };
  const setStatus = (table: "products" | "batches", id: string, status: string) =>
    store.transaction(owner, (tx) => tx.update(table, id, { status }), { action: "test.status", entityType: table === "products" ? "product" : "batch" });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  /** Movements and balances only: a refused attempt is itself recorded by the storage layer as a failure event (2.8.2.4). */
  const counts = () => ({ movements: n("inventory_movements"), balances: n("inventory_balances") });
  const auditRows = () => db.prepare(`SELECT action, entity_type, entity_id, metadata FROM audit_events WHERE action IN ('stock.adjust','stock.writeoff') ORDER BY seq`).all() as
    { action: string; entity_type: string; entity_id: string; metadata: string | null }[];
  return { db, store, owner, userWith, product, batch, location, receive, setStatus, counts, auditRows };
}

test("an adjustment up and down writes one movement, moves the balance and signs one audit event", async () => {
  const { store, owner, product, batch, location, receive, counts, auditRows } = await setup();
  const p = await product("Panadol", "PAN-1");
  const b = await batch(p, "B1", "2027-01-31");
  const shelf = await location("Shelf A");
  await receive(p, b, 10, shelf);
  const up = await adjustStock(store, owner, { requestId: "req-1", productId: p, batchId: b, locationId: shelf, quantityChange: 3, reason: "  found   on the shelf " }, { today: TODAY });
  assert.equal(up.quantityAfter, 13);
  const down = await adjustStock(store, owner, { requestId: "req-2", productId: p, batchId: b, locationId: shelf, quantityChange: -5, reason: "short in count" }, { today: TODAY });
  assert.equal(down.quantityAfter, 8);
  assert.equal(down.balanceId, up.balanceId);
  const history = (await listStockMovements(store, owner, { productId: p, type: "adjustment" })).items;
  assert.equal(history.length, 2);
  assert.deepEqual(history.map((m) => [m.quantity, m.reason, m.referenceType, m.referenceId]).sort(), [
    [-5, "short in count", "stock_adjust", "req-2"], [3, "found on the shelf", "stock_adjust", "req-1"],
  ]);
  assert.deepEqual(await verifyStockBalances(store, owner), { consistent: true, checked: 1, mismatches: [] });
  const audit = auditRows();
  assert.equal(audit.length, 2);
  assert.deepEqual(audit.map((a) => a.action), ["stock.adjust", "stock.adjust"]);
  assert.equal(audit[0]?.entity_id, up.movementId);
  assert.deepEqual(JSON.parse(audit[0]?.metadata ?? "null"), { direction: "in", quantity: "3" });
  assert.deepEqual(JSON.parse(audit[1]?.metadata ?? "null"), { direction: "out", quantity: "5" });
  for (const a of audit) assert.doesNotMatch(a.metadata ?? "", /shelf|count|B1|2027/, "no reason, batch number or date in the audit event");
  assert.equal(counts().movements, 3);
});

test("a refused adjustment writes nothing at all", async () => {
  const { store, owner, product, batch, location, receive, counts } = await setup();
  const p = await product("A", "A-1");
  const other = await product("B", "B-1");
  const b = await batch(p, "B1", "2027-01-31");
  const otherBatch = await batch(other, "B1", "2027-01-31");
  await receive(p, b, 4);
  const before = counts();
  const base = { requestId: "r", productId: p, batchId: b, quantityChange: 1, reason: "ok" };
  const bad = (change: object, expected: string) =>
    assert.rejects(adjustStock(store, owner, { ...base, ...change }, { today: TODAY }), code(expected), expected + JSON.stringify(change));
  await bad({ quantityChange: 0 }, "quantity_invalid");
  await bad({ quantityChange: 1.5 }, "quantity_invalid");
  await bad({ quantityChange: Number.NaN }, "quantity_invalid");
  await bad({ quantityChange: "2" }, "quantity_invalid");
  await bad({ quantityChange: -5 }, "insufficient_stock");
  await bad({ reason: "" }, "reason_required");
  await bad({ reason: "   " }, "reason_required");
  await bad({ reason: "x".repeat(201) }, "reason_required");
  await bad({ reason: "a\u0000b" }, "reason_required");
  await bad({ reason: 5 }, "reason_required");
  await bad({ requestId: "" }, "request_invalid");
  await bad({ requestId: "has space" }, "request_invalid");
  await bad({ requestId: "x".repeat(65) }, "request_invalid");
  await bad({ productId: "nope" }, "product_not_found");
  await bad({ batchId: "nope" }, "batch_not_found");
  await bad({ batchId: otherBatch }, "batch_mismatch");
  await bad({ locationId: "nope" }, "location_not_found");
  assert.deepEqual(counts().movements, before.movements);
  assert.deepEqual(counts().balances, before.balances);
  assert.ok(location);
});

test("the same request cannot be applied twice, a new request can", async () => {
  const { store, owner, product, batch, receive, counts } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-31");
  await receive(p, b, 10);
  const input = { requestId: "once", productId: p, batchId: b, quantityChange: -2, reason: "broken box" };
  await adjustStock(store, owner, input, { today: TODAY });
  const after = counts();
  await assert.rejects(adjustStock(store, owner, input, { today: TODAY }), code("duplicate_request"));
  await assert.rejects(writeOffStock(store, owner, { requestId: "once", productId: p, batchId: b, quantity: 1, category: "damaged", reason: "x" }, { today: TODAY }), code("duplicate_request"));
  assert.deepEqual(counts(), after, "a repeat adds no movement and moves no balance");
  assert.equal((await getProductStock(store, owner, p, { today: TODAY })).quantity, 8);
  await adjustStock(store, owner, { ...input, requestId: "twice" }, { today: TODAY });
  assert.equal((await getProductStock(store, owner, p, { today: TODAY })).quantity, 6);
});

test("stock goes UP only in an active batch of an active product; going down is always possible", async () => {
  const { store, owner, product, batch, receive, setStatus } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-31");
  const old = await batch(p, "B0", "2026-01-31"); // already expired
  await receive(p, b, 5);
  const adj = (requestId: string, batchId: string, quantityChange: number) =>
    adjustStock(store, owner, { requestId, productId: p, batchId, quantityChange, reason: "r" }, { today: TODAY });
  assert.equal((await adj("e1", old, 2)).quantityAfter, 2, "recording expired stock that exists is allowed");
  await setStatus("batches", b, "inactive");
  await assert.rejects(adj("i1", b, 1), code("batch_inactive"));
  assert.equal((await adj("i2", b, -1)).quantityAfter, 4);
  await setStatus("products", p, "inactive");
  await assert.rejects(adj("i3", old, 1), code("product_inactive"));
  assert.equal((await adj("i4", old, -1)).quantityAfter, 1, "the stock of an inactive product is real");
});

test("a write-off takes stock out under its category and keeps balances equal to history", async () => {
  const { store, owner, product, batch, location, receive, auditRows } = await setup();
  const p = await product("A", "A-1");
  const fresh = await batch(p, "B1", "2027-01-31");
  const expired = await batch(p, "B0", "2026-03-31");
  const shelf = await location("S");
  await receive(p, fresh, 10, shelf);
  await receive(p, expired, 6);
  const damaged = await writeOffStock(store, owner, { requestId: "w1", productId: p, batchId: fresh, locationId: shelf, quantity: 4, category: "damaged", reason: "dropped" }, { today: TODAY });
  assert.equal(damaged.quantityAfter, 6);
  const gone = await writeOffStock(store, owner, { requestId: "w2", productId: p, batchId: expired, quantity: 6, category: "expired", reason: "expired lot" }, { today: TODAY });
  assert.equal(gone.quantityAfter, 0);
  await writeOffStock(store, owner, { requestId: "w3", productId: p, batchId: fresh, locationId: shelf, quantity: 1, category: "other", reason: "lost" }, { today: TODAY });
  const moves = (await listStockMovements(store, owner, { type: "expiry_writeoff" })).items;
  assert.equal(moves.length, 3);
  assert.ok(moves.every((m) => m.quantity < 0));
  assert.deepEqual(moves.map((m) => writeoffCategoryOf(m.referenceType)).sort(), ["damaged", "expired", "other"]);
  assert.deepEqual(await verifyStockBalances(store, owner), { consistent: true, checked: 2, mismatches: [] });
  const stock = await getProductStock(store, owner, p, { today: TODAY });
  assert.equal(stock.quantity, 5);
  assert.equal(stock.expiredQuantity, 0, "the expired lot is gone from the shelf");
  const audit = auditRows();
  assert.deepEqual(audit.map((a) => a.action), ["stock.writeoff", "stock.writeoff", "stock.writeoff"]);
  assert.deepEqual(JSON.parse(audit[0]?.metadata ?? "null"), { category: "damaged", quantity: "4" });
  for (const a of audit) assert.doesNotMatch(a.metadata ?? "", /dropped|lost|expired lot|B0|B1/);
});

test("category expired needs an expired batch; a write-off never exceeds the balance", async () => {
  const { store, owner, product, batch, receive, counts } = await setup();
  const p = await product("A", "A-1");
  const fresh = await batch(p, "B1", "2027-01-31");
  const lastDay = await batch(p, "B2", TODAY); // still valid on its last day
  await receive(p, fresh, 3);
  await receive(p, lastDay, 3);
  const before = counts();
  const out = (input: object, expected: string) =>
    assert.rejects(writeOffStock(store, owner, { requestId: "r", productId: p, batchId: fresh, quantity: 1, category: "damaged", reason: "r", ...input }, { today: TODAY }), code(expected), expected + JSON.stringify(input));
  await out({ category: "expired" }, "batch_not_expired");
  await out({ category: "expired", batchId: lastDay }, "batch_not_expired");
  await out({ category: "broken" }, "category_invalid");
  await out({ category: undefined }, "category_invalid");
  await out({ quantity: 4 }, "insufficient_stock");
  await out({ quantity: 0 }, "quantity_invalid");
  await out({ quantity: -1 }, "quantity_invalid");
  await out({ quantity: 1.2 }, "quantity_invalid");
  await out({ reason: " " }, "reason_required");
  await out({ requestId: "bad id" }, "request_invalid");
  assert.deepEqual(counts(), before);
  await writeOffStock(store, owner, { requestId: "all", productId: p, batchId: fresh, quantity: 3, category: "damaged", reason: "all of it" }, { today: TODAY });
  assert.equal((await getProductStock(store, owner, p, { today: TODAY })).quantity, 3);
});

test("only people who hold the permission may adjust or write off, and a refusal leaves no movement", async () => {
  const { store, owner, userWith, product, batch, receive, counts } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-31");
  await receive(p, b, 10);
  const before = counts().movements;
  const adj = (who: Who, id: string) => adjustStock(store, who, { requestId: id, productId: p, batchId: b, quantityChange: -1, reason: "r" }, { today: TODAY });
  const off = (who: Who, id: string) => writeOffStock(store, who, { requestId: id, productId: p, batchId: b, quantity: 1, category: "damaged", reason: "r" }, { today: TODAY });
  for (const [role, name] of [["cashier", "cashier1"], ["pharmacist", "pharma1"], ["accountant", "account1"]] as const) {
    const who = await userWith(role, name);
    await assert.rejects(adj(who, `${name}-a`), code("forbidden"), `${role} adjust`);
    await assert.rejects(off(who, `${name}-w`), code("forbidden"), `${role} write-off`);
  }
  assert.equal(counts().movements, before);
  const storekeeper = await userWith("storekeeper", "keeper1");
  assert.equal((await adj(storekeeper, "k-a")).quantityAfter, 9);
  assert.equal((await off(storekeeper, "k-w")).quantityAfter, 8);
  const manager = await userWith("manager", "manager1");
  assert.equal((await adj(manager, "m-a")).quantityAfter, 7);
  assert.equal((await off(owner, "o-w")).quantityAfter, 6);
});

test("the two permissions are separate: adjust alone cannot write off, and write-off alone cannot adjust", async () => {
  const { store, owner, db, userWith, product, batch, receive } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-31");
  await receive(p, b, 10);
  const keeper = await userWith("storekeeper", "keeper1");
  const roleId = (db.prepare(`SELECT r.id AS id FROM roles r JOIN user_roles ur ON ur.role_id = r.id WHERE ur.user_id = ?`).get(keeper.userId) as { id: string }).id;
  const drop = (permission: string) => db.prepare(`DELETE FROM role_permissions WHERE role_id = ? AND permission_id = (SELECT id FROM permissions WHERE code = ?)`).run(roleId, permission);
  drop("inventory.writeoff");
  assert.equal((await adjustStock(store, keeper, { requestId: "a1", productId: p, batchId: b, quantityChange: -1, reason: "r" }, { today: TODAY })).quantityAfter, 9);
  await assert.rejects(writeOffStock(store, keeper, { requestId: "w1", productId: p, batchId: b, quantity: 1, category: "damaged", reason: "r" }, { today: TODAY }), code("forbidden"));
  db.prepare(`INSERT INTO role_permissions (id, pharmacy_id, role_id, permission_id, created_at) SELECT lower(hex(randomblob(18))), ?, ?, id, 1 FROM permissions WHERE code = 'inventory.writeoff'`).run(owner.pharmacyId, roleId);
  drop("inventory.adjust");
  assert.equal((await writeOffStock(store, keeper, { requestId: "w2", productId: p, batchId: b, quantity: 1, category: "damaged", reason: "r" }, { today: TODAY })).quantityAfter, 8);
  await assert.rejects(adjustStock(store, keeper, { requestId: "a2", productId: p, batchId: b, quantityChange: -1, reason: "r" }, { today: TODAY }), code("forbidden"));
});

test("errors are our own class and never carry typed values", async () => {
  const { store, owner, product, batch } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "SECRET-BATCH", "2027-01-31");
  try {
    await adjustStock(store, owner, { requestId: "r", productId: p, batchId: b, quantityChange: -1, reason: "private words" }, { today: TODAY });
    assert.fail("must refuse");
  } catch (e) {
    assert.ok(e instanceof StockAdjustError);
    assert.doesNotMatch(String((e as Error).message), /private|SECRET/);
  }
});

test("the categories and their reference types are fixed, and nothing in the schema had to change", () => {
  assert.deepEqual([...WRITEOFF_CATEGORIES], ["expired", "damaged", "other"]);
  for (const c of WRITEOFF_CATEGORIES) {
    assert.match(WRITEOFF_REFERENCE_TYPES[c], /^[a-z][a-z0-9_]{0,39}$/);
    assert.equal(writeoffCategoryOf(WRITEOFF_REFERENCE_TYPES[c]), c);
  }
  assert.equal(writeoffCategoryOf("stock_adjust"), null);
  assert.equal(writeoffCategoryOf(null), null);
  assert.equal(writeoffCategoryOf(undefined), null);
  assert.equal(writeoffCategoryOf("purchase"), null);
  const schema = readFileSync(new URL("../schema/0001_initial.sql", import.meta.url), "utf8");
  assert.match(schema, /'adjustment','expiry_writeoff'/);
});

test("if the audit event cannot be written, the stock does not move (one transaction)", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver); // NO audit signer: tx.audit() refuses
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  const owner = { pharmacyId, userId };
  // this storage has no audit signer, so the product and the batch go in straight through the storage layer (as the 4.10 tests do for batches)
  const productId = await store.transaction(owner, (tx) => tx.insert("products", { name: "A", sku: "A-1", base_unit: "box", selling_price: 100, purchase_price: 60, min_stock: 0, status: "active" }), { action: "test.p", entityType: "product" });
  const batchId = await store.transaction(owner, (tx) => tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2027-01-31", unit_cost: 60 }), { action: "test.b", entityType: "batch" });
  await store.transaction(owner, (tx) => applyStockMovement(tx, { productId, batchId, type: "purchase_receive", quantity: 5 }, { today: TODAY }), { action: "test.r", entityType: "inventory_movement" });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  await assert.rejects(adjustStock(store, owner, { requestId: "r1", productId, batchId, quantityChange: -2, reason: "r" }, { today: TODAY }), code("failed"));
  await assert.rejects(writeOffStock(store, owner, { requestId: "r2", productId, batchId, quantity: 2, category: "damaged", reason: "r" }, { today: TODAY }), code("failed"));
  assert.equal(n("inventory_movements"), 1, "only the opening receipt");
  assert.equal(Number((db.prepare(`SELECT quantity FROM inventory_balances`).get() as { quantity: number }).quantity), 5, "the balance did not move");
});
