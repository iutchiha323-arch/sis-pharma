// Task 4.13. Inventory count, on real storage (in memory), real permission checks and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createUser } from "../../core/src/user-management.ts";
import { applyStockMovement, getProductStock, listStockMovements, verifyStockBalances, StockError } from "../../core/src/stock.ts";
import { applyStockCount, listCountSheet, previewStockCount, StockCountError, COUNT_LINES_MAX, type CountLine } from "../../core/src/stock-count.ts";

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
  const auditRows = (action: string) => db.prepare(`SELECT action, entity_type, entity_id, metadata FROM audit_events WHERE action = ? ORDER BY seq`).all(action) as
    { action: string; entity_type: string; entity_id: string; metadata: string | null }[];
  return { db, store, owner, userWith, product, batch, location, receive, setStatus, counts, auditRows };
}


const counts = (db: DatabaseSync) => {
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  return { movements: n("inventory_movements"), balances: n("inventory_balances") };
};

/** Opening stock and a later sale go in through the one door (4.10), as receiving and selling will. */
async function moveStock(s: Awaited<ReturnType<typeof setup>>, productId: string, batchId: string, quantity: number, locationId: string | null = null) {
  await s.store.transaction(s.owner, (tx) => applyStockMovement(tx, { productId, batchId, locationId, type: quantity > 0 ? "purchase_receive" : "sale", quantity }, { today: TODAY }), { action: "test.move", entityType: "inventory_movement" });
}
const line = (productId: string, batchId: string, expectedQuantity: number, countedQuantity: number, locationId: string | null = null): CountLine =>
  ({ productId, batchId, locationId, expectedQuantity, countedQuantity });

test("the sheet lists only stock, with its location and expiry, and can be narrowed", async () => {
  const s = await setup();
  const { store, owner, product, batch, location } = s;
  const a = await product("Amoxil", "AMX-1");
  const p = await product("Panadol", "PAN-1");
  const shelfA = await location("Shelf A");
  const shelfB = await location("Shelf B");
  const old = await batch(a, "OLD1", "2026-01-31");
  const fresh = await batch(a, "NEW1", "2027-05-31");
  const pb = await batch(p, "P1", "2027-01-31");
  const empty = await batch(p, "P0", "2027-02-28");
  await moveStock(s, a, old, 4, shelfA);
  await moveStock(s, a, fresh, 9, shelfB);
  await moveStock(s, p, pb, 6);
  await moveStock(s, p, empty, 2);
  await moveStock(s, p, empty, -2); // back to zero: nothing to count
  const all = await listCountSheet(store, owner, { today: TODAY });
  assert.equal(all.total, 3);
  assert.deepEqual(all.items.map((r) => [r.name, r.batchNo, r.locationName, r.systemQuantity, r.expired]), [
    ["Amoxil", "OLD1", "Shelf A", 4, true], ["Amoxil", "NEW1", "Shelf B", 9, false], ["Panadol", "P1", null, 6, false],
  ]);
  assert.equal((await listCountSheet(store, owner, { today: TODAY, locationId: shelfB })).items.length, 1);
  assert.deepEqual((await listCountSheet(store, owner, { today: TODAY, locationId: null })).items.map((r) => r.batchNo), ["P1"]);
  assert.deepEqual((await listCountSheet(store, owner, { today: TODAY, query: "amoxil new1" })).items.map((r) => r.batchNo), ["NEW1"]);
  assert.equal((await listCountSheet(store, owner, { today: TODAY, query: "nothing like this" })).total, 0);
  const cut = await listCountSheet(store, owner, { today: TODAY, limit: 2 });
  assert.deepEqual([cut.items.length, cut.total], [2, 3], "a cut sheet says how many rows exist");
  await assert.rejects(listCountSheet(store, owner, { limit: 0 }), code("filter_invalid"));
  await assert.rejects(listCountSheet(store, owner, { limit: 5000 }), code("filter_invalid"));
});

test("a count writes one adjustment of exactly the difference per differing line, and nothing for matching lines", async () => {
  const s = await setup();
  const { store, owner, product, batch, location, auditRows } = s;
  const a = await product("A", "A-1");
  const b = await product("B", "B-1");
  const shelf = await location("S");
  const ba = await batch(a, "B1", "2027-01-31");
  const bb = await batch(b, "B1", "2027-01-31");
  const bc = await batch(b, "B2", "2027-06-30");
  await moveStock(s, a, ba, 10, shelf);
  await moveStock(s, b, bb, 7);
  await moveStock(s, b, bc, 3);
  const before = counts(s.db);
  const result = await applyStockCount(store, owner, {
    requestId: "count-1", note: "  shelf   one count ",
    lines: [line(a, ba, 10, 8, shelf), line(b, bb, 7, 7), line(b, bc, 3, 5)],
  });
  assert.deepEqual([result.lines, result.matched, result.unitsIn, result.unitsOut], [3, 1, 2, 2]);
  assert.deepEqual(result.movements.map((m) => [m.difference, m.quantityAfter]), [[-2, 8], [2, 5]]);
  assert.equal(counts(s.db).movements, before.movements + 2, "the matching line wrote nothing");
  const history = (await listStockMovements(store, owner, { type: "adjustment" })).items;
  assert.equal(history.length, 2);
  for (const m of history) assert.deepEqual([m.referenceType, m.referenceId, m.reason], ["stock_count", "count-1", "shelf one count"]);
  assert.deepEqual(history.map((m) => m.quantity).sort((x, y) => x - y), [-2, 2]);
  assert.equal((await getProductStock(store, owner, a)).quantity, 8);
  assert.equal((await getProductStock(store, owner, b)).quantity, 12);
  assert.deepEqual(await verifyStockBalances(store, owner), { consistent: true, checked: 3, mismatches: [] });
  const audit = auditRows("stock.count");
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.entity_type, "stock_count");
  assert.equal(audit[0]?.entity_id, "count-1");
  assert.deepEqual(JSON.parse(audit[0]?.metadata ?? "null"), { lines: "3", matched: "1", units_in: "2", units_out: "2" });
  assert.doesNotMatch(audit[0]?.metadata ?? "", /shelf|B1|B2|2027/, "numbers only");
});

test("a count where everything matches writes no movement but is still audited", async () => {
  const s = await setup();
  const { store, owner, product, batch, auditRows } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "B1", "2027-01-31");
  await moveStock(s, a, ba, 5);
  const before = counts(s.db);
  const result = await applyStockCount(store, owner, { requestId: "same", note: "check", lines: [line(a, ba, 5, 5)] });
  assert.deepEqual([result.matched, result.movements.length, result.unitsIn, result.unitsOut], [1, 0, 0, 0]);
  assert.deepEqual(counts(s.db), before);
  assert.equal(auditRows("stock.count").length, 1);
});

test("counting zero empties the line, and finding stock where the system had none creates the balance", async () => {
  const s = await setup();
  const { store, owner, product, batch, location } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "B1", "2027-01-31");
  const bn = await batch(a, "B2", "2027-09-30");
  const shelf = await location("S");
  await moveStock(s, a, ba, 4, shelf);
  const result = await applyStockCount(store, owner, { requestId: "r1", note: "full", lines: [line(a, ba, 4, 0, shelf), line(a, bn, 0, 3)] });
  assert.deepEqual([result.unitsIn, result.unitsOut], [3, 4]);
  const stock = await getProductStock(store, owner, a, { today: TODAY });
  assert.equal(stock.quantity, 3);
  assert.deepEqual(stock.rows.map((r) => r.batchNo), ["B2"]);
});

test("if the system quantity changed since the sheet, the WHOLE count is refused and nothing is written", async () => {
  const s = await setup();
  const { store, owner, product, batch } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "B1", "2027-01-31");
  const bb = await batch(a, "B2", "2027-06-30");
  await moveStock(s, a, ba, 10);
  await moveStock(s, a, bb, 10);
  await moveStock(s, a, ba, -1); // a sale after the sheet was read
  const before = counts(s.db);
  await assert.rejects(applyStockCount(store, owner, { requestId: "late", note: "n", lines: [line(a, bb, 10, 9), line(a, ba, 10, 9)] }), code("stock_changed"));
  assert.deepEqual(counts(s.db), before, "the valid line was not applied either");
  const preview = await previewStockCount(store, owner, [line(a, bb, 10, 9), line(a, ba, 10, 9)]);
  assert.deepEqual([preview.stale, preview.differing, preview.matched, preview.unitsIn, preview.unitsOut], [1, 1, 1, 0, 1]);
  assert.deepEqual(preview.lines.map((l) => [l.currentQuantity, l.difference, l.stale]), [[10, -1, false], [9, 0, true]]);
  // read again, recount, apply
  assert.equal((await applyStockCount(store, owner, { requestId: "again", note: "n", lines: [line(a, bb, 10, 9), line(a, ba, 9, 9)] })).movements.length, 1);
});

test("every bad count is refused before anything is written", async () => {
  const s = await setup();
  const { store, owner, product, batch, location } = s;
  const a = await product("A", "A-1");
  const other = await product("B", "B-1");
  const ba = await batch(a, "B1", "2027-01-31");
  const bo = await batch(other, "B1", "2027-01-31");
  const shelf = await location("S");
  await moveStock(s, a, ba, 5);
  const before = counts(s.db);
  const base = { requestId: "r", note: "n", lines: [line(a, ba, 5, 4)] };
  const bad = (change: object, expected: string) => assert.rejects(applyStockCount(store, owner, { ...base, ...change } as never), code(expected), expected + JSON.stringify(change));
  await bad({ requestId: "" }, "request_invalid");
  await bad({ requestId: "has space" }, "request_invalid");
  await bad({ note: "" }, "reason_required");
  await bad({ note: "   " }, "reason_required");
  await bad({ note: "x".repeat(201) }, "reason_required");
  await bad({ note: 5 }, "reason_required");
  await bad({ lines: [] }, "lines_invalid");
  await bad({ lines: "nope" }, "lines_invalid");
  await bad({ lines: Array.from({ length: COUNT_LINES_MAX + 1 }, (_, i) => line(a, ba, 5, i % 5)) }, "lines_invalid");
  await bad({ lines: [line(a, ba, 5, -1)] }, "line_invalid");
  await bad({ lines: [line(a, ba, 5, 1.5)] }, "line_invalid");
  await bad({ lines: [line(a, ba, 5, Number.NaN)] }, "line_invalid");
  await bad({ lines: [line(a, ba, -5, 1)] }, "line_invalid");
  await bad({ lines: [line(a, ba, 5, 2_000_000_000)] }, "line_invalid");
  await bad({ lines: [null] }, "line_invalid");
  await bad({ lines: [{ ...line(a, ba, 5, 4), batchId: "" }] }, "line_invalid");
  await bad({ lines: [line(a, ba, 5, 4), line(a, ba, 5, 3)] }, "duplicate_line");
  await bad({ lines: [line("nope", ba, 5, 4)] }, "product_not_found");
  await bad({ lines: [line(a, "nope", 5, 4)] }, "batch_not_found");
  await bad({ lines: [line(a, bo, 0, 1)] }, "batch_mismatch");
  await bad({ lines: [line(a, ba, 5, 4, "nope")] }, "location_not_found");
  await bad({ lines: [line(a, ba, 4, 4)] }, "stock_changed");
  assert.deepEqual(counts(s.db), before);
  assert.ok(shelf);
});

test("the same count request cannot be applied twice, a new one can", async () => {
  const s = await setup();
  const { store, owner, product, batch } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "B1", "2027-01-31");
  await moveStock(s, a, ba, 10);
  await applyStockCount(store, owner, { requestId: "once", note: "n", lines: [line(a, ba, 10, 8)] });
  const after = counts(s.db);
  await assert.rejects(applyStockCount(store, owner, { requestId: "once", note: "n", lines: [line(a, ba, 8, 6)] }), code("duplicate_request"));
  assert.deepEqual(counts(s.db), after);
  assert.equal((await applyStockCount(store, owner, { requestId: "twice", note: "n", lines: [line(a, ba, 8, 6)] })).unitsOut, 2);
});

test("stock goes UP only in an active batch of an active product, and one such line refuses the whole count", async () => {
  const s = await setup();
  const { store, owner, product, batch, setStatus } = s;
  const a = await product("A", "A-1");
  const b = await product("B", "B-1");
  const ba = await batch(a, "B1", "2027-01-31");
  const bb = await batch(b, "B1", "2027-01-31");
  await moveStock(s, a, ba, 5);
  await moveStock(s, b, bb, 5);
  await setStatus("batches", ba, "inactive");
  const before = counts(s.db);
  await assert.rejects(applyStockCount(store, owner, { requestId: "i1", note: "n", lines: [line(b, bb, 5, 4), line(a, ba, 5, 6)] }), code("batch_inactive"));
  assert.deepEqual(counts(s.db), before, "the valid line of the other product was not applied");
  assert.equal((await applyStockCount(store, owner, { requestId: "i2", note: "n", lines: [line(a, ba, 5, 3)] })).unitsOut, 2, "less is always possible");
  await setStatus("products", b, "inactive");
  await assert.rejects(applyStockCount(store, owner, { requestId: "i3", note: "n", lines: [line(b, bb, 5, 7)] }), code("product_inactive"));
  assert.equal((await applyStockCount(store, owner, { requestId: "i4", note: "n", lines: [line(b, bb, 5, 1)] })).unitsOut, 4);
});

test("an expired batch can be counted: the stock is real", async () => {
  const s = await setup();
  const { store, owner, product, batch } = s;
  const a = await product("A", "A-1");
  const old = await batch(a, "OLD", "2026-01-31");
  await moveStock(s, a, old, 6);
  assert.equal((await applyStockCount(store, owner, { requestId: "e1", note: "n", lines: [line(a, old, 6, 5)] })).unitsOut, 1);
  assert.equal((await getProductStock(store, owner, a, { today: TODAY })).expiredQuantity, 5);
});

test("only people who hold inventory.count may apply; people who see stock may read the sheet and the preview", async () => {
  const s = await setup();
  const { store, owner, userWith, product, batch } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "B1", "2027-01-31");
  await moveStock(s, a, ba, 10);
  const before = counts(s.db);
  const lines = [line(a, ba, 10, 9)];
  for (const [role, name] of [["cashier", "cashier1"], ["accountant", "account1"]] as const) {
    const who = await userWith(role, name);
    await assert.rejects(applyStockCount(store, who, { requestId: `${name}-r`, note: "n", lines }), code("forbidden"), role);
    assert.equal((await listCountSheet(store, who, { today: TODAY })).total, 1, `${role} may read the sheet`);
    assert.equal((await previewStockCount(store, who, lines)).differing, 1, `${role} may preview`);
  }
  assert.deepEqual(counts(s.db), before);
  const pharmacist = await userWith("pharmacist", "pharma1");
  assert.equal((await applyStockCount(store, pharmacist, { requestId: "ph", note: "n", lines })).unitsOut, 1);
  const keeper = await userWith("storekeeper", "keeper1");
  assert.equal((await applyStockCount(store, keeper, { requestId: "sk", note: "n", lines: [line(a, ba, 9, 8)] })).unitsOut, 1);
  const manager = await userWith("manager", "manager1");
  assert.equal((await applyStockCount(store, manager, { requestId: "mg", note: "n", lines: [line(a, ba, 8, 7)] })).unitsOut, 1);
  assert.equal((await applyStockCount(store, owner, { requestId: "ow", note: "n", lines: [line(a, ba, 7, 6)] })).unitsOut, 1);
});

test("a user without the stock-view permission cannot read the sheet", async () => {
  const s = await setup();
  const { store, userWith } = s;
  const who = await userWith("cashier", "cashier2");
  s.db.prepare(`DELETE FROM role_permissions WHERE role_id IN (SELECT role_id FROM user_roles WHERE user_id = ?) AND permission_id = (SELECT id FROM permissions WHERE code = 'inventory.view')`).run(who.userId);
  await assert.rejects(listCountSheet(store, who), code("forbidden"));
});

test("errors are our own class and never carry typed values", async () => {
  const s = await setup();
  const { store, owner, product, batch } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "SECRET-BATCH", "2027-01-31");
  try {
    await applyStockCount(store, owner, { requestId: "r", note: "private words", lines: [line(a, ba, 3, 1)] });
    assert.fail("must refuse");
  } catch (e) {
    assert.ok(e instanceof StockCountError);
    assert.doesNotMatch(String((e as Error).message), /private|SECRET/);
  }
});

test("if the audit event cannot be written, no balance moves (one transaction)", async () => {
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
  const productId = await store.transaction(owner, (tx) => tx.insert("products", { name: "A", sku: "A-1", base_unit: "box", selling_price: 100, purchase_price: 60, min_stock: 0, status: "active" }), { action: "test.p", entityType: "product" });
  const batchId = await store.transaction(owner, (tx) => tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2027-01-31", unit_cost: 60 }), { action: "test.b", entityType: "batch" });
  await store.transaction(owner, (tx) => applyStockMovement(tx, { productId, batchId, type: "purchase_receive", quantity: 5 }, { today: TODAY }), { action: "test.r", entityType: "inventory_movement" });
  await assert.rejects(applyStockCount(store, owner, { requestId: "r1", note: "n", lines: [line(productId, batchId, 5, 2)] }), code("failed"));
  assert.equal(Number((db.prepare(`SELECT count(*) AS c FROM inventory_movements`).get() as { c: number }).c), 1, "only the opening receipt");
  assert.equal(Number((db.prepare(`SELECT quantity FROM inventory_balances`).get() as { quantity: number }).quantity), 5);
});

test("the StockError class of 4.10 is not thrown out of a count", async () => {
  const s = await setup();
  const { store, owner, product, batch } = s;
  const a = await product("A", "A-1");
  const ba = await batch(a, "B1", "2027-01-31");
  await moveStock(s, a, ba, 3);
  try {
    await applyStockCount(store, owner, { requestId: "x", note: "n", lines: [line(a, ba, 3, 1, "nope")] });
    assert.fail("must refuse");
  } catch (e) {
    assert.ok(!(e instanceof StockError));
    assert.ok(e instanceof StockCountError);
  }
});
