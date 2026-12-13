// Task 4.10. Real storage (in memory), real permission checks and audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createUser } from "../../core/src/user-management.ts";
import {
  applyStockMovement, getProductStock, listStockBalances, listStockMovements, stockLevelOf, verifyStockBalances,
  StockError, type StockMovementInput,
} from "../../core/src/stock.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;
const TODAY = "2026-06-15";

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
  const owner = { pharmacyId, userId };
  const userWith = async (role: string, username: string) => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const product = async (name: string, sku: string, extra: { minStock?: number; maxStock?: number } = {}) =>
    (await createProduct(store, owner, { name, sku, baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: extra.minStock ?? 0, maxStock: extra.maxStock ?? null })).productId;
  /** A batch is created by the receiving task later (4.11); here the test makes one straight through the storage layer. */
  const batch = (productId: string, batchNo: string, expiryDate: string) =>
    store.transaction(owner, (tx) => tx.insert("batches", { product_id: productId, batch_no: batchNo, expiry_date: expiryDate, unit_cost: 60 }), { action: "test.batch", entityType: "batch" });
  const location = (name: string) =>
    store.transaction(owner, (tx) => tx.insert("storage_locations", { name, kind: "shelf" }), { action: "test.location", entityType: "storage_location" });
  /** The storage layer wraps what is thrown inside a transaction: keep our own reason, as the real operations do. */
  const move = async (who: { pharmacyId: string; userId: string }, input: StockMovementInput) => {
    let reason: StockError | undefined;
    try {
      return await store.transaction(who, async (tx) => {
        try { return await applyStockMovement(tx, input, { today: TODAY }); } catch (e) { if (e instanceof StockError) reason = e; throw e; }
      }, { action: "test.move", entityType: "inventory_movement" });
    } catch (e) {
      if (reason) throw reason;
      throw e;
    }
  };
  const counts = () => {
    const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
    return { movements: n("inventory_movements"), balances: n("inventory_balances") };
  };
  return { db, store, owner, pharmacyId, userWith, product, batch, location, move, counts };
}

test("stock levels: out, low, ok, over", () => {
  assert.equal(stockLevelOf(0, 5, null), "out");
  assert.equal(stockLevelOf(-1, 5, null), "out");
  assert.equal(stockLevelOf(3, 5, null), "low");
  assert.equal(stockLevelOf(5, 5, null), "low");
  assert.equal(stockLevelOf(6, 5, 20), "ok");
  assert.equal(stockLevelOf(20, 5, 20), "ok");
  assert.equal(stockLevelOf(21, 5, 20), "over");
  assert.equal(stockLevelOf(1, 0, null), "ok", "no minimum: any stock is fine");
});

test("a movement and its balance are written together and add up over batches and locations", async () => {
  const { store, owner, product, batch, location, move, counts } = await setup();
  const p = await product("Panadol", "PAN-1", { minStock: 10 });
  const b1 = await batch(p, "B1", "2026-09-30");
  const b2 = await batch(p, "B2", "2027-03-31");
  const shelf = await location("Shelf A");
  const first = await move(owner, { productId: p, batchId: b1, locationId: shelf, type: "purchase_receive", quantity: 20, referenceType: "purchase", referenceId: "p-1" });
  assert.equal(first.quantityAfter, 20);
  const second = await move(owner, { productId: p, batchId: b1, locationId: shelf, type: "sale", quantity: -5 });
  assert.equal(second.balanceId, first.balanceId, "the same balance row is moved");
  assert.equal(second.quantityAfter, 15);
  await move(owner, { productId: p, batchId: b2, type: "purchase_receive", quantity: 4 }); // no location
  assert.deepEqual(counts(), { movements: 3, balances: 2 });

  const page = await listStockBalances(store, owner);
  assert.equal(page.total, 1);
  assert.deepEqual({ ...page.items[0] }, {
    productId: p, sku: "PAN-1", name: "Panadol", baseUnit: "box", productStatus: "active", quantity: 19, batchCount: 2,
    minStock: 10, maxStock: null, level: "ok",
  });
  assert.deepEqual((await verifyStockBalances(store, owner)), { consistent: true, checked: 2, mismatches: [] });
});

test("the balance never goes below zero and a refused movement writes nothing", async () => {
  const { owner, product, batch, move, counts, store } = await setup();
  const p = await product("Panadol", "PAN-1");
  const b = await batch(p, "B1", "2027-01-01");
  await assert.rejects(move(owner, { productId: p, batchId: b, type: "sale", quantity: -1 }), code("insufficient_stock"), "no balance row yet");
  await move(owner, { productId: p, batchId: b, type: "purchase_receive", quantity: 3 });
  await assert.rejects(move(owner, { productId: p, batchId: b, type: "sale", quantity: -4 }), code("insufficient_stock"));
  await assert.rejects(move(owner, { productId: p, batchId: b, type: "adjustment", quantity: -4, reason: "count" }), code("insufficient_stock"));
  await move(owner, { productId: p, batchId: b, type: "sale", quantity: -3 }); // exactly zero is allowed
  assert.deepEqual(counts(), { movements: 2, balances: 1 });
  assert.equal((await listStockBalances(store, owner)).items[0]?.level, "out");
});

test("every bad movement is refused before anything is written", async () => {
  const { owner, product, batch, location, move, counts } = await setup();
  const p = await product("A", "A-1");
  const other = await product("B", "B-1");
  const b = await batch(p, "B1", "2027-01-01");
  const otherBatch = await batch(other, "B1", "2027-01-01");
  const bad = (input: Partial<StockMovementInput>, expected: string) =>
    assert.rejects(move(owner, { productId: p, batchId: b, type: "adjustment", quantity: 1, reason: "r", ...input }), code(expected), expected + JSON.stringify(input));
  await bad({ quantity: 0 }, "quantity_invalid");
  await bad({ quantity: 1.5 }, "quantity_invalid");
  await bad({ quantity: Number.NaN }, "quantity_invalid");
  await bad({ quantity: Number.MAX_SAFE_INTEGER + 1 }, "quantity_invalid");
  await bad({ type: "purchase_receive", quantity: -1 }, "quantity_invalid");
  await bad({ type: "return_in", quantity: -1 }, "quantity_invalid");
  await bad({ type: "sale", quantity: 1 }, "quantity_invalid");
  await bad({ type: "return_out", quantity: 1 }, "quantity_invalid");
  await bad({ type: "expiry_writeoff", quantity: 1, reason: "expired" }, "quantity_invalid");
  await bad({ type: "gift" as never }, "type_invalid");
  await bad({ reason: undefined }, "reason_required");
  await bad({ reason: "   " }, "reason_required");
  await bad({ type: "expiry_writeoff", quantity: -1, reason: null }, "reason_required");
  await bad({ reason: "x".repeat(201) }, "reason_required");
  await bad({ referenceType: "sale" }, "reference_invalid");
  await bad({ referenceId: "s-1" }, "reference_invalid");
  await bad({ referenceType: "Sale!", referenceId: "s-1" }, "reference_invalid");
  await bad({ referenceType: "sale", referenceId: "has space" }, "reference_invalid");
  await bad({ batchId: "missing" }, "batch_not_found");
  await bad({ batchId: otherBatch }, "batch_mismatch");
  await bad({ locationId: "missing" }, "location_not_found");
  assert.deepEqual(counts(), { movements: 0, balances: 0 });
  const shelf = await location("S");
  await move(owner, { productId: p, batchId: b, locationId: shelf, type: "adjustment", quantity: 2, reason: "  opening   count " });
  assert.deepEqual(counts(), { movements: 1, balances: 1 });
});

test("a sale never takes from an expired batch; other movements still can (return to the supplier, write-off)", async () => {
  const { owner, product, batch, move, store } = await setup();
  const p = await product("A", "A-1");
  const old = await batch(p, "OLD", "2026-06-14"); // yesterday
  const edge = await batch(p, "EDGE", "2026-06-15"); // expires today: still sellable today
  await move(owner, { productId: p, batchId: old, type: "purchase_receive", quantity: 10 });
  await move(owner, { productId: p, batchId: edge, type: "purchase_receive", quantity: 10 });
  await assert.rejects(move(owner, { productId: p, batchId: old, type: "sale", quantity: -1 }), code("batch_expired"));
  assert.equal((await move(owner, { productId: p, batchId: edge, type: "sale", quantity: -1 })).quantityAfter, 9);
  await move(owner, { productId: p, batchId: old, type: "return_out", quantity: -2 });
  await move(owner, { productId: p, batchId: old, type: "expiry_writeoff", quantity: -8, reason: "expired" });
  const stock = await getProductStock(store, owner, p, { today: TODAY });
  assert.deepEqual(stock.rows.map((r) => [r.batchNo, r.quantity, r.expired]), [["EDGE", 9, false]]);
  assert.equal(stock.expiredQuantity, 0);
});

test("one product: rows by expiry (first to expire first), expired stock is shown and counted", async () => {
  const { owner, product, batch, location, move, store } = await setup();
  const p = await product("A", "A-1", { minStock: 5, maxStock: 100 });
  const late = await batch(p, "LATE", "2028-01-01");
  const soon = await batch(p, "SOON", "2026-08-01");
  const gone = await batch(p, "GONE", "2026-01-01");
  const empty = await batch(p, "EMPTY", "2026-07-01");
  const shelf = await location("Shelf A");
  await move(owner, { productId: p, batchId: late, locationId: shelf, type: "purchase_receive", quantity: 40 });
  await move(owner, { productId: p, batchId: soon, type: "purchase_receive", quantity: 7 });
  await move(owner, { productId: p, batchId: gone, type: "purchase_receive", quantity: 3 });
  await move(owner, { productId: p, batchId: empty, type: "purchase_receive", quantity: 1 });
  await move(owner, { productId: p, batchId: empty, type: "sale", quantity: -1 });
  const stock = await getProductStock(store, owner, p, { today: TODAY });
  assert.deepEqual(stock.rows.map((r) => [r.batchNo, r.expiryDate, r.quantity, r.expired, r.locationName]), [
    ["GONE", "2026-01-01", 3, true, null], ["SOON", "2026-08-01", 7, false, null], ["LATE", "2028-01-01", 40, false, "Shelf A"],
  ]);
  assert.equal(stock.quantity, 50);
  assert.equal(stock.expiredQuantity, 3);
  assert.equal(stock.level, "ok");
  await assert.rejects(getProductStock(store, owner, "missing"), code("not_found"));
});

test("balance list: search (name, code, barcode, Arabic spellings), levels and counts, inactive products with stock stay", async () => {
  const { store, owner, product, batch, move, db } = await setup();
  const a = await product("أموكسيسيلين 500", "AMX-500", { minStock: 5 });
  const b = await product("Vitamin C", "VITC", { minStock: 10, maxStock: 50 });
  const c = await product("Cough Syrup", "COUGH");
  const d = await product("Old Product", "OLD", { minStock: 2 });
  const ba = await batch(a, "1", "2027-01-01");
  const bb = await batch(b, "1", "2027-01-01");
  const bd = await batch(d, "1", "2027-01-01");
  await move(owner, { productId: a, batchId: ba, type: "purchase_receive", quantity: 4 }); // low
  await move(owner, { productId: b, batchId: bb, type: "purchase_receive", quantity: 60 }); // over
  await move(owner, { productId: d, batchId: bd, type: "purchase_receive", quantity: 9 }); // ok
  db.prepare("UPDATE products SET status = 'inactive' WHERE id = ?").run(d);
  db.prepare("INSERT INTO product_barcodes (id, pharmacy_id, product_id, barcode, status, created_at, updated_at) VALUES (?, (SELECT pharmacy_id FROM products WHERE id = ?), ?, '6281000000014', 'active', 1, 1)").run("b".repeat(36), c, c);
  const names = async (o: Parameters<typeof listStockBalances>[2]) => (await listStockBalances(store, owner, o)).items.map((i) => i.name);
  const all = await listStockBalances(store, owner);
  assert.equal(all.total, 4);
  assert.deepEqual(all.counts, { out: 1, low: 1, ok: 1, over: 1 });
  assert.deepEqual(await names({ level: "out" }), ["Cough Syrup"]);
  assert.deepEqual(await names({ level: "low" }), ["أموكسيسيلين 500"]);
  assert.deepEqual(await names({ level: "over" }), ["Vitamin C"]);
  assert.deepEqual(await names({ level: "ok" }), ["Old Product"]);
  assert.equal((await listStockBalances(store, owner, { level: "ok" })).items[0]?.productStatus, "inactive");
  assert.deepEqual(await names({ query: "اموكسيسلين" }), []);
  assert.deepEqual(await names({ query: "اموكسيسيلين" }), ["أموكسيسيلين 500"]);
  assert.deepEqual(await names({ query: "vitc" }), ["Vitamin C"]);
  assert.deepEqual(await names({ query: "6281000000014" }), ["Cough Syrup"]);
  const searched = await listStockBalances(store, owner, { query: "vitamin", level: "low" });
  assert.equal(searched.total, 0);
  assert.deepEqual(searched.counts, { out: 0, low: 0, ok: 0, over: 1 }, "counts follow the search, not the level");
  assert.equal((await listStockBalances(store, owner, { limit: 2 })).items.length, 2);
  assert.equal((await listStockBalances(store, owner, { limit: 2 })).total, 4);
  await assert.rejects(listStockBalances(store, owner, { level: "everything" as never }), code("filter_invalid"));
});

test("movement history: newest first, filters, names, paging", async () => {
  const { store, owner, product, batch, location, move, db } = await setup();
  const p = await product("A", "A-1");
  const q = await product("B", "B-1");
  const bp = await batch(p, "P1", "2027-01-01");
  const bq = await batch(q, "Q1", "2027-01-01");
  const shelf = await location("Shelf A");
  const ids: string[] = [];
  const push = async (input: StockMovementInput) => { ids.push((await move(owner, input)).movementId); };
  await push({ productId: p, batchId: bp, locationId: shelf, type: "purchase_receive", quantity: 10, referenceType: "purchase", referenceId: "p-1" });
  await push({ productId: q, batchId: bq, type: "purchase_receive", quantity: 5 });
  await push({ productId: p, batchId: bp, locationId: shelf, type: "sale", quantity: -2 });
  await push({ productId: p, batchId: bp, locationId: shelf, type: "adjustment", quantity: -1, reason: "damaged box" });
  // make the order certain: one second apart, oldest first
  db.exec("DROP TRIGGER inventory_movements_no_update"); // test only: the append-only trigger would refuse the time change
  ids.forEach((id, i) => db.prepare("UPDATE inventory_movements SET created_at = ? WHERE id = ?").run(1_700_000_000_000 + i * 1000, id));
  const all = await listStockMovements(store, owner);
  assert.deepEqual(all.items.map((m) => m.type), ["adjustment", "sale", "purchase_receive", "purchase_receive"]);
  assert.equal(all.hasMore, false);
  const first = all.items[0]!;
  assert.deepEqual(
    { name: first.productName, sku: first.sku, batch: first.batchNo, expiry: first.expiryDate, place: first.locationName, reason: first.reason, q: first.quantity, by: first.createdBy },
    { name: "A", sku: "A-1", batch: "P1", expiry: "2027-01-01", place: "Shelf A", reason: "damaged box", q: -1, by: owner.userId },
  );
  const oldest = all.items[3]!;
  assert.deepEqual({ ref: oldest.referenceType, id: oldest.referenceId }, { ref: "purchase", id: "p-1" });
  assert.deepEqual((await listStockMovements(store, owner, { productId: q })).items.map((m) => m.productName), ["B"]);
  assert.equal((await listStockMovements(store, owner, { productId: p })).items.length, 3);
  assert.equal((await listStockMovements(store, owner, { batchId: bq })).items.length, 1);
  assert.deepEqual((await listStockMovements(store, owner, { type: "sale" })).items.map((m) => m.quantity), [-2]);
  const one = await listStockMovements(store, owner, { limit: 3 });
  assert.equal(one.items.length, 3);
  assert.equal(one.hasMore, true);
  const rest = await listStockMovements(store, owner, { limit: 3, offset: 3 });
  assert.deepEqual(rest.items.map((m) => m.id), [all.items[3]!.id]);
  assert.equal(rest.hasMore, false);
  for (const bad of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { offset: -1 }, { type: "gift" as never }, { productId: "" }]) {
    await assert.rejects(listStockMovements(store, owner, bad), code("filter_invalid"), JSON.stringify(bad));
  }
});

test("history cannot be changed or deleted, and the check finds a balance changed behind the back of the history", async () => {
  const { store, owner, product, batch, move, db } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-01");
  const { movementId, balanceId } = await move(owner, { productId: p, batchId: b, type: "purchase_receive", quantity: 5 });
  assert.throws(() => db.prepare("UPDATE inventory_movements SET quantity = 50 WHERE id = ?").run(movementId), /append_only/);
  assert.throws(() => db.prepare("DELETE FROM inventory_movements WHERE id = ?").run(movementId), /append_only/);
  assert.equal((await verifyStockBalances(store, owner)).consistent, true);
  db.prepare("UPDATE inventory_balances SET quantity = 9 WHERE id = ?").run(balanceId); // a balance moved without a movement
  const check = await verifyStockBalances(store, owner);
  assert.equal(check.consistent, false);
  assert.deepEqual(check.mismatches, [{ batchId: b, locationId: null, balance: 9, fromMovements: 5 }]);
});

test("a stale balance row is not overwritten silently", async () => {
  const { owner, product, batch, move, db, store } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-01");
  await move(owner, { productId: p, batchId: b, type: "purchase_receive", quantity: 5 });
  // the balance row changes between the read and the write of one operation: the version check refuses the write
  let reason: unknown;
  await assert.rejects(store.transaction(owner, async (tx) => {
    const original = tx.update.bind(tx);
    const racing = { ...tx, list: tx.list.bind(tx), insert: tx.insert.bind(tx), update: async (t: string, id: string, patch: Record<string, string | number | null>, v?: number) => {
      db.prepare("UPDATE inventory_balances SET row_version = row_version + 1 WHERE id = ?").run(id);
      return original(t, id, patch, v);
    } };
    try { await applyStockMovement(racing, { productId: p, batchId: b, type: "sale", quantity: -1 }, { today: TODAY }); } catch (e) { reason = e; throw e; }
  }, { action: "test.race", entityType: "inventory_movement" }));
  assert.equal((reason as { code?: string }).code, "conflict");
  assert.deepEqual((await verifyStockBalances(store, owner)), { consistent: true, checked: 1, mismatches: [] });
});

test("who may read and who may write stock", async () => {
  const { store, owner, userWith, product, batch, move, counts } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-01");
  await move(owner, { productId: p, batchId: b, type: "purchase_receive", quantity: 5 });
  const cashier = await userWith("cashier", "sami");
  assert.equal((await listStockBalances(store, cashier)).items[0]?.quantity, 5);
  assert.equal((await getProductStock(store, cashier, p)).rows.length, 1);
  assert.equal((await listStockMovements(store, cashier)).items.length, 1);
  assert.equal((await verifyStockBalances(store, cashier)).consistent, true);
  // a cashier holds sales.create, so the storage layer lets a SALE write the stock tables; no other permission is needed here
  assert.equal((await move(cashier, { productId: p, batchId: b, type: "sale", quantity: -1 })).quantityAfter, 4);
  const storekeeper = await userWith("storekeeper", "kamal");
  assert.equal((await listStockBalances(store, storekeeper)).total, 1);
  assert.equal((await move(storekeeper, { productId: p, batchId: b, type: "adjustment", quantity: 2, reason: "count" })).quantityAfter, 6);
  const accountant = await userWith("accountant", "huda");
  assert.equal((await listStockMovements(store, accountant)).items.length, 3);
  await assert.rejects(move(accountant, { productId: p, batchId: b, type: "adjustment", quantity: 1, reason: "x" }), (e) => (e as { code?: string }).code === "forbidden" || (e as { code?: string }).code === "failed");
  assert.deepEqual(counts(), { movements: 3, balances: 1 });
});

test("the purchase cost never comes out of the stock reads", async () => {
  const { store, owner, product, batch, move } = await setup();
  const p = await product("A", "A-1");
  const b = await batch(p, "B1", "2027-01-01");
  await move(owner, { productId: p, batchId: b, type: "purchase_receive", quantity: 5 });
  const everything = JSON.stringify([
    await listStockBalances(store, owner), await getProductStock(store, owner, p), await listStockMovements(store, owner),
  ]);
  assert.equal(/purchase_price|purchasePrice|unit_cost|unitCost|"cost/i.test(everything), false);
});
