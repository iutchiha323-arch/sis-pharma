// Task 4.11. Batches and expiry dates. Real storage (in memory), real permission checks and the signed audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createUser } from "../../core/src/user-management.ts";
import { applyStockMovement, StockError } from "../../core/src/stock.ts";
import {
  checkBatchNo, checkExpiryDate, createBatch, daysUntilExpiry, expiryOf, findOrCreateBatch, isBatchSellable, isValidDay,
  listExpiryOverview, listProductBatches, updateBatch, EXPIRY_SOON_DAYS_DEFAULT,
} from "../../core/src/batches.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;
const TODAY = "2026-06-15";
const T = { today: TODAY };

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
  const product = async (name: string, sku: string) =>
    (await createProduct(store, owner, { name, sku, baseUnit: "box", categoryId: null, sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const stockIn = async (productId: string, batchId: string, quantity: number, type: "purchase_receive" | "sale" = "purchase_receive") => {
    let reason: StockError | undefined;
    try {
      return await store.transaction(owner, async (tx) => {
        try { return await applyStockMovement(tx, { productId, batchId, type, quantity }, T); } catch (e) { if (e instanceof StockError) reason = e; throw e; }
      }, { action: "test.move", entityType: "inventory_movement" });
    } catch (e) {
      if (reason) throw reason;
      throw e;
    }
  };
  const batchCount = () => Number((db.prepare("SELECT count(*) AS c FROM batches").get() as { c: number }).c);
  const events = (action: string) => db.prepare("SELECT action, entity_id, metadata FROM audit_events WHERE action = ? AND outcome = 'success' ORDER BY seq").all(action) as { action: string; entity_id: string; metadata: string | null }[];
  return { db, store, owner, pharmacyId, userWith, product, stockIn, batchCount, events };
}

test("calendar days: real days only, leap years, the accepted years", () => {
  for (const good of ["2026-06-15", "2028-02-29", "2000-01-01", "2100-12-31"]) assert.equal(isValidDay(good), true, good);
  for (const bad of ["2027-02-29", "2026-13-01", "2026-00-10", "2026-04-31", "1999-12-31", "2101-01-01", "2026-6-15", "2026-06-15T00:00", "", "x", null, 20260615]) {
    assert.equal(isValidDay(bad as never), false, String(bad));
  }
});

test("a typed date: digits 0-9, separators, spaces; a month alone is never guessed into a day", () => {
  assert.deepEqual(checkExpiryDate(" ٢٠٢٧/٠٣/٣١ "), { ok: true, date: "2027-03-31" });
  assert.deepEqual(checkExpiryDate("2027.03.31"), { ok: true, date: "2027-03-31" });
  assert.deepEqual(checkExpiryDate("۲۰۲۷-۰۳-۳۱"), { ok: true, date: "2027-03-31" });
  for (const bad of ["2027-03", "03/2027", "31-03-2027", "2027-02-30", "", "soon", 5, null, undefined]) {
    assert.deepEqual(checkExpiryDate(bad), { ok: false, code: "expiry_invalid" }, String(bad));
  }
});

test("days left and the state: the last day is still valid, the next day is expired, soon is inside the window", () => {
  assert.equal(daysUntilExpiry("2026-06-15", TODAY), 0);
  assert.equal(daysUntilExpiry("2026-06-14", TODAY), -1);
  assert.equal(daysUntilExpiry("2026-06-30", TODAY), 15);
  assert.equal(daysUntilExpiry("2027-06-15", TODAY), 365);
  assert.equal(daysUntilExpiry("2028-03-01", "2028-02-28"), 2, "leap day counted");
  assert.ok(Number.isNaN(daysUntilExpiry("bad", TODAY)));
  assert.deepEqual(expiryOf("2026-06-14", TODAY), { state: "expired", daysLeft: -1 });
  assert.deepEqual(expiryOf("2026-06-15", TODAY), { state: "soon", daysLeft: 0 });
  assert.equal(expiryOf("2026-09-13", TODAY).state, "soon"); // 90 days
  assert.equal(expiryOf("2026-09-14", TODAY).state, "valid"); // 91 days
  assert.equal(expiryOf("2026-07-15", TODAY, 30).state, "soon");
  assert.equal(expiryOf("2026-07-16", TODAY, 30).state, "valid");
  assert.equal(EXPIRY_SOON_DAYS_DEFAULT, 90);
  assert.equal(expiryOf("not a date", TODAY).state, "expired", "a damaged date is never treated as sellable");
});

test("sellable: active and not expired", () => {
  assert.equal(isBatchSellable({ status: "active", expiryDate: "2026-06-15" }, TODAY), true);
  assert.equal(isBatchSellable({ status: "active", expiryDate: "2026-06-14" }, TODAY), false);
  assert.equal(isBatchSellable({ status: "inactive", expiryDate: "2027-01-01" }, TODAY), false);
  assert.equal(isBatchSellable({ status: "active", expiryDate: "garbage" }, TODAY), false);
});

test("a batch number: capitals, no spaces, digits 0-9; odd text is refused", () => {
  assert.deepEqual(checkBatchNo(" ab 12/c-٣ "), { ok: true, batchNo: "AB12/C-3" });
  assert.deepEqual(checkBatchNo("دفعة١"), { ok: true, batchNo: "دفعة1" });
  for (const bad of ["", "   ", "-A", "A;B", "A'B", "x".repeat(51), "A\u0000B", 5, null]) assert.deepEqual(checkBatchNo(bad), { ok: false, code: "batch_no_invalid" }, String(bad));
  assert.equal(checkBatchNo("x".repeat(50)).ok, true);
});

test("create: cleaned, active, signed in the audit chain, and it writes no quantity", async () => {
  const { store, owner, product, db, events } = await setup();
  const p = await product("Panadol", "PAN-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: " ab 12 ", expiryDate: "٢٠٢٧/٠٣/٣١", unitCost: 45 }, T);
  const row = db.prepare("SELECT batch_no, expiry_date, unit_cost, status, product_id FROM batches WHERE id = ?").get(batchId) as Record<string, unknown>;
  assert.deepEqual({ ...row }, { batch_no: "AB12", expiry_date: "2027-03-31", unit_cost: 45, status: "active", product_id: p });
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM inventory_balances").get() as { c: number }).c), 0);
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM inventory_movements").get() as { c: number }).c), 0);
  const created = events("batch.create");
  assert.equal(created.length, 1);
  assert.equal(created[0]?.entity_id, batchId);
  const none = await createBatch(store, owner, p, { batchNo: "NOCOST", expiryDate: "2027-01-01" }, T);
  assert.equal((db.prepare("SELECT unit_cost FROM batches WHERE id = ?").get(none.batchId) as { unit_cost: number }).unit_cost, 0);
});

test("create: every bad input is refused and nothing is written", async () => {
  const { store, owner, product, batchCount } = await setup();
  const p = await product("A", "A-1");
  const inactive = await product("Old", "OLD");
  await store.transaction(owner, (tx) => tx.update("products", inactive, { status: "inactive" }), { action: "test.disable", entityType: "product" });
  const bad = (input: Record<string, unknown>, expected: string, productId = p) =>
    assert.rejects(createBatch(store, owner, productId, { batchNo: "B1", expiryDate: "2027-01-01", ...input } as never, T), code(expected), expected + JSON.stringify(input));
  await bad({ batchNo: "" }, "batch_no_invalid");
  await bad({ batchNo: "a b;c" }, "batch_no_invalid");
  await bad({ batchNo: 7 }, "batch_no_invalid");
  await bad({ expiryDate: "2027-02-30" }, "expiry_invalid");
  await bad({ expiryDate: "2027-03" }, "expiry_invalid");
  await bad({ expiryDate: undefined }, "expiry_invalid");
  await bad({ expiryDate: "2026-06-14" }, "expiry_in_past");
  await bad({ allowExpired: "yes" }, "expiry_in_past");
  await bad({ unitCost: -1 }, "cost_invalid");
  await bad({ unitCost: 1.5 }, "cost_invalid");
  await bad({ unitCost: Number.NaN }, "cost_invalid");
  await bad({ unitCost: 2_000_000_000_000 }, "cost_invalid");
  await bad({}, "product_not_found", "missing");
  await bad({}, "product_not_found", "");
  await bad({}, "product_inactive", inactive);
  assert.equal(batchCount(), 0);
});

test("create: today is still valid; a date in the past is allowed only on purpose, to record stock that is already expired", async () => {
  const { store, owner, product, batchCount } = await setup();
  const p = await product("A", "A-1");
  await createBatch(store, owner, p, { batchNo: "EDGE", expiryDate: TODAY }, T);
  await createBatch(store, owner, p, { batchNo: "OLD", expiryDate: "2025-01-01", allowExpired: true }, T);
  assert.equal(batchCount(), 2);
});

test("create: the same batch twice is refused; the same number with another date is refused; another product may reuse the number", async () => {
  const { store, owner, product, batchCount } = await setup();
  const p = await product("A", "A-1");
  const q = await product("B", "B-1");
  await createBatch(store, owner, p, { batchNo: "L-1", expiryDate: "2027-01-01" }, T);
  await assert.rejects(createBatch(store, owner, p, { batchNo: "l-1 ", expiryDate: "2027-01-01" }, T), code("batch_exists"));
  await assert.rejects(createBatch(store, owner, p, { batchNo: "L-1", expiryDate: "2027-02-01" }, T), code("batch_no_other_date"));
  await createBatch(store, owner, q, { batchNo: "L-1", expiryDate: "2030-05-05" }, T);
  await createBatch(store, owner, p, { batchNo: "L-2", expiryDate: "2027-02-01" }, T);
  assert.equal(batchCount(), 3);
});

test("receiving: the same lot is found, a new lot is created, an inactive lot is not brought back, a past date is refused", async () => {
  const { store, owner, product, batchCount } = await setup();
  const p = await product("A", "A-1");
  const first = await findOrCreateBatch(store, owner, p, { batchNo: "R1", expiryDate: "2027-01-01", unitCost: 30 }, T);
  assert.equal(first.created, true);
  const again = await findOrCreateBatch(store, owner, p, { batchNo: " r1", expiryDate: "2027/01/01" }, T);
  assert.deepEqual(again, { batchId: first.batchId, created: false });
  assert.equal(batchCount(), 1);
  await assert.rejects(findOrCreateBatch(store, owner, p, { batchNo: "R1", expiryDate: "2027-02-01" }, T), code("batch_no_other_date"));
  await assert.rejects(findOrCreateBatch(store, owner, p, { batchNo: "R2", expiryDate: "2026-06-14" }, T), code("expiry_in_past"));
  await updateBatch(store, owner, first.batchId, { status: "inactive" }, T);
  await assert.rejects(findOrCreateBatch(store, owner, p, { batchNo: "R1", expiryDate: "2027-01-01" }, T), code("batch_exists"));
  assert.equal(batchCount(), 1);
});

test("update: a date change needs a reason, can be earlier, is audited with the reason, and a repeat changes nothing", async () => {
  const { store, owner, product, events, db } = await setup();
  const p = await product("A", "A-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: "U1", expiryDate: "2027-06-30" }, T);
  await assert.rejects(updateBatch(store, owner, batchId, { expiryDate: "2027-05-31" }, T), code("reason_required"));
  await assert.rejects(updateBatch(store, owner, batchId, { expiryDate: "2027-05-31", reason: "  " }, T), code("reason_required"));
  await assert.rejects(updateBatch(store, owner, batchId, { expiryDate: "2027-05-31", reason: "x".repeat(201) }, T), code("reason_required"));
  await assert.rejects(updateBatch(store, owner, batchId, { expiryDate: "2027-02-30", reason: "typo" }, T), code("expiry_invalid"));
  assert.deepEqual(await updateBatch(store, owner, batchId, { expiryDate: "2027-05-31", reason: " read  the   box again " }, T), { changed: true });
  assert.equal((db.prepare("SELECT expiry_date FROM batches WHERE id = ?").get(batchId) as { expiry_date: string }).expiry_date, "2027-05-31");
  assert.deepEqual(await updateBatch(store, owner, batchId, { expiryDate: "2027-05-31", reason: "same again" }, T), { changed: false });
  const updated = events("batch.update");
  assert.equal(updated.length, 1);
  assert.deepEqual(JSON.parse(updated[0]?.metadata ?? "{}"), { fields: "expiry_date", reason: "read the box again" });
});

test("update: a date is never moved later for an expired batch; for a valid batch it may be corrected", async () => {
  const { store, owner, product, db } = await setup();
  const p = await product("A", "A-1");
  const old = await createBatch(store, owner, p, { batchNo: "OLD", expiryDate: "2026-01-01", allowExpired: true }, T);
  await assert.rejects(updateBatch(store, owner, old.batchId, { expiryDate: "2027-01-01", reason: "oops" }, T), code("expiry_extend_expired"));
  await assert.rejects(updateBatch(store, owner, old.batchId, { expiryDate: "2026-03-01", reason: "oops" }, T), code("expiry_extend_expired"), "even if still in the past");
  assert.deepEqual(await updateBatch(store, owner, old.batchId, { expiryDate: "2025-12-01", reason: "earlier on the box" }, T), { changed: true }, "earlier is always fine");
  const ok = await createBatch(store, owner, p, { batchNo: "OK", expiryDate: "2026-08-01" }, T);
  assert.deepEqual(await updateBatch(store, owner, ok.batchId, { expiryDate: "2027-08-01", reason: "typo in the year" }, T), { changed: true });
  assert.equal((db.prepare("SELECT expiry_date FROM batches WHERE id = ?").get(ok.batchId) as { expiry_date: string }).expiry_date, "2027-08-01");
});

test("update: a date that meets another lot of the same number is refused (rows that came in by an import)", async () => {
  const { store, owner, product, db } = await setup();
  const p = await product("A", "A-1");
  const a = await createBatch(store, owner, p, { batchNo: "TWIN", expiryDate: "2027-01-01" }, T);
  // creating never makes two dates for one number, but an import (task 9.5) could: the update must still not merge or hide them
  await store.transaction(owner, (tx) => tx.insert("batches", { product_id: p, batch_no: "TWIN", expiry_date: "2027-09-01", unit_cost: 0 }), { action: "test.import", entityType: "batch" });
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM batches WHERE batch_no = 'TWIN'").get() as { c: number }).c), 2);
  await assert.rejects(updateBatch(store, owner, a.batchId, { expiryDate: "2027-09-01", reason: "r" }, T), code("batch_exists"));
  await assert.rejects(updateBatch(store, owner, a.batchId, { expiryDate: "2027-10-01", reason: "r" }, T), code("batch_no_other_date"));
  assert.equal((db.prepare("SELECT expiry_date FROM batches WHERE id = ?").get(a.batchId) as { expiry_date: string }).expiry_date, "2027-01-01");
  const b = await createBatch(store, owner, p, { batchNo: "OTHER", expiryDate: "2027-03-01" }, T);
  assert.deepEqual(await updateBatch(store, owner, b.batchId, { expiryDate: "2027-04-01", reason: "r" }, T), { changed: true });
});

test("update: a batch with stock cannot be made inactive; an empty one can, and can come back", async () => {
  const { store, owner, product, stockIn, db } = await setup();
  const p = await product("A", "A-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: "S1", expiryDate: "2027-01-01" }, T);
  await stockIn(p, batchId, 5);
  await assert.rejects(updateBatch(store, owner, batchId, { status: "inactive" }, T), code("batch_has_stock"));
  await stockIn(p, batchId, -5, "sale");
  assert.deepEqual(await updateBatch(store, owner, batchId, { status: "inactive" }, T), { changed: true });
  assert.equal((db.prepare("SELECT status FROM batches WHERE id = ?").get(batchId) as { status: string }).status, "inactive");
  assert.deepEqual(await updateBatch(store, owner, batchId, { status: "inactive" }, T), { changed: false });
  assert.deepEqual(await updateBatch(store, owner, batchId, { status: "active" }, T), { changed: true });
  await assert.rejects(updateBatch(store, owner, batchId, { status: "paused" as never }, T), code("status_invalid"));
});

test("update: cost is validated, changed only with the permission to see costs; a stale copy is refused; a missing batch is reported", async () => {
  const { store, owner, product, db, userWith } = await setup();
  const p = await product("A", "A-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: "C1", expiryDate: "2027-01-01", unitCost: 10 }, T);
  await assert.rejects(updateBatch(store, owner, batchId, { unitCost: -5 }, T), code("cost_invalid"));
  await assert.rejects(updateBatch(store, owner, batchId, { unitCost: 0.5 }, T), code("cost_invalid"));
  assert.deepEqual(await updateBatch(store, owner, batchId, { unitCost: 12 }, T), { changed: true });
  assert.deepEqual(await updateBatch(store, owner, batchId, { unitCost: 12 }, T), { changed: false });
  const seen = (await listProductBatches(store, owner, p, T)).batches[0]!;
  assert.equal(seen.unitCost, 12);
  db.prepare("UPDATE batches SET updated_at = updated_at + 5 WHERE id = ?").run(batchId); // somebody else saved meanwhile
  await assert.rejects(updateBatch(store, owner, batchId, { unitCost: 99, expectedVersion: seen.version }, T), code("conflict"));
  assert.equal((db.prepare("SELECT unit_cost FROM batches WHERE id = ?").get(batchId) as { unit_cost: number }).unit_cost, 12);
  await assert.rejects(updateBatch(store, owner, "missing", { unitCost: 1 }, T), code("batch_not_found"));
  await assert.rejects(updateBatch(store, owner, batchId, { unitCost: 1, expectedVersion: "1" as never }, T), code("conflict"));
  const keeper = await userWith("storekeeper", "kamal"); // may manage batches and see costs
  assert.deepEqual(await updateBatch(store, keeper, batchId, { unitCost: 13 }, T), { changed: true });
});

test("one product: every lot with its quantity and state, first to expire first; empty and inactive lots stay as history", async () => {
  const { store, owner, product, stockIn } = await setup();
  const p = await product("A", "A-1");
  const q = await product("B", "B-1");
  const late = await createBatch(store, owner, p, { batchNo: "LATE", expiryDate: "2028-01-01" }, T);
  const soon = await createBatch(store, owner, p, { batchNo: "SOON", expiryDate: "2026-07-01" }, T);
  const gone = await createBatch(store, owner, p, { batchNo: "GONE", expiryDate: "2026-01-01", allowExpired: true }, T);
  const empty = await createBatch(store, owner, p, { batchNo: "EMPTY", expiryDate: "2026-12-01" }, T);
  await createBatch(store, owner, q, { batchNo: "OTHER", expiryDate: "2026-02-01", allowExpired: true }, T);
  await stockIn(p, late.batchId, 40);
  await stockIn(p, soon.batchId, 7);
  await stockIn(p, gone.batchId, 3);
  await stockIn(p, empty.batchId, 1);
  await stockIn(p, empty.batchId, -1, "sale");
  await updateBatch(store, owner, empty.batchId, { status: "inactive" }, T);
  const list = await listProductBatches(store, owner, p, T);
  assert.deepEqual({ name: list.productName, sku: list.sku, unit: list.baseUnit }, { name: "A", sku: "A-1", unit: "box" });
  assert.deepEqual(list.batches.map((b) => [b.batchNo, b.quantity, b.expiry.state, b.expiry.daysLeft, b.status]), [
    ["GONE", 3, "expired", -165, "active"], ["SOON", 7, "soon", 16, "active"], ["EMPTY", 0, "valid", 169, "inactive"], ["LATE", 40, "valid", 565, "active"],
  ]);
  assert.equal((await listProductBatches(store, owner, p, { ...T, soonDays: 200 })).batches[2]?.expiry.state, "soon");
  await assert.rejects(listProductBatches(store, owner, "missing", T), code("product_not_found"));
  for (const soonDays of [0, -1, 1.5, 3651, Number.NaN]) await assert.rejects(listProductBatches(store, owner, p, { ...T, soonDays }), code("filter_invalid"), String(soonDays));
});

test("the expiry picture: only lots with stock, expired first, counts and quantities per state, filter, search, limit", async () => {
  const { store, owner, product, stockIn } = await setup();
  const a = await product("أموكسيسيلين 500", "AMX-500");
  const b = await product("Vitamin C", "VITC");
  const lots = [
    { p: a, no: "A-OLD", date: "2026-05-01", qty: 4, allowExpired: true },
    { p: a, no: "A-SOON", date: "2026-07-10", qty: 6 },
    { p: b, no: "B-SOON", date: "2026-06-20", qty: 2 },
    { p: b, no: "B-FINE", date: "2028-01-01", qty: 50 },
    { p: b, no: "B-EMPTY", date: "2026-06-18", qty: 0 },
  ];
  for (const lot of lots) {
    const { batchId } = await createBatch(store, owner, lot.p, { batchNo: lot.no, expiryDate: lot.date, ...(lot.allowExpired ? { allowExpired: true } : {}) }, T);
    if (lot.qty > 0) await stockIn(lot.p, batchId, lot.qty);
  }
  const all = await listExpiryOverview(store, owner, T);
  assert.deepEqual(all.items.map((i) => [i.batchNo, i.expiry.state]), [["A-OLD", "expired"], ["B-SOON", "soon"], ["A-SOON", "soon"], ["B-FINE", "valid"]]);
  assert.deepEqual(all.counts, { expired: 1, soon: 2, valid: 1 });
  assert.deepEqual(all.quantities, { expired: 4, soon: 8, valid: 50 });
  assert.equal(all.total, 4);
  assert.deepEqual((await listExpiryOverview(store, owner, { ...T, state: "expired" })).items.map((i) => i.batchNo), ["A-OLD"]);
  const soonOnly = await listExpiryOverview(store, owner, { ...T, state: "soon" });
  assert.deepEqual(soonOnly.items.map((i) => i.batchNo), ["B-SOON", "A-SOON"]);
  assert.deepEqual(soonOnly.counts, { expired: 1, soon: 2, valid: 1 }, "counts follow the search, not the state");
  assert.deepEqual((await listExpiryOverview(store, owner, { ...T, query: "اموكسيسيلين" })).items.map((i) => i.batchNo), ["A-OLD", "A-SOON"]);
  assert.deepEqual((await listExpiryOverview(store, owner, { ...T, query: "b-soon" })).items.map((i) => i.productName), ["Vitamin C"]);
  assert.equal((await listExpiryOverview(store, owner, { ...T, limit: 2 })).items.length, 2);
  assert.equal((await listExpiryOverview(store, owner, { ...T, limit: 2 })).total, 4);
  assert.equal((await listExpiryOverview(store, owner, { ...T, soonDays: 4 })).counts.soon, 0);
  for (const bad of [{ state: "old" as never }, { limit: 0 }, { limit: 1001 }, { soonDays: 0 }]) await assert.rejects(listExpiryOverview(store, owner, { ...T, ...bad }), code("filter_invalid"), JSON.stringify(bad));
});

test("expired stock is shown but never sold: the sale of an expired lot is refused, the lot is not hidden", async () => {
  const { store, owner, product, stockIn } = await setup();
  const p = await product("A", "A-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: "X", expiryDate: "2026-06-14", allowExpired: true }, T);
  await stockIn(p, batchId, 5);
  await assert.rejects(stockIn(p, batchId, -1, "sale"), code("batch_expired"));
  assert.equal((await listExpiryOverview(store, owner, T)).counts.expired, 1);
});

test("who may do what: managers of stock write; a cashier and an accountant only read; costs are hidden from readers without the permission", async () => {
  const { store, owner, userWith, product, batchCount, stockIn } = await setup();
  const p = await product("A", "A-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: "W1", expiryDate: "2027-01-01", unitCost: 40 }, T);
  await stockIn(p, batchId, 3);
  const keeper = await userWith("storekeeper", "kamal");
  const keeperBatch = await createBatch(store, keeper, p, { batchNo: "W2", expiryDate: "2027-02-01", unitCost: 41 }, T);
  assert.ok(keeperBatch.batchId);
  const cashier = await userWith("cashier", "sami");
  const accountant = await userWith("accountant", "huda");
  const pharmacist = await userWith("pharmacist", "laila");
  const before = batchCount();
  for (const who of [cashier, accountant, pharmacist]) {
    await assert.rejects(createBatch(store, who, p, { batchNo: "NO", expiryDate: "2027-03-01" }, T), code("forbidden"));
    await assert.rejects(findOrCreateBatch(store, who, p, { batchNo: "NO", expiryDate: "2027-03-01" }, T), code("forbidden"));
    await assert.rejects(updateBatch(store, who, batchId, { status: "inactive" }, T), code("forbidden"));
  }
  assert.equal(batchCount(), before, "nothing written by a refused person");
  const asCashier = await listProductBatches(store, cashier, p, T);
  assert.equal(asCashier.batches.length, 2);
  assert.ok(asCashier.batches.every((b) => b.unitCost === null), "a cashier never sees a cost");
  assert.equal((await listExpiryOverview(store, cashier, T)).items.length, 1);
  assert.deepEqual((await listProductBatches(store, accountant, p, T)).batches.map((b) => b.unitCost), [40, 41]);
  assert.ok((await listExpiryOverview(store, cashier, T)).items.every((i) => i.unitCost === null));
  assert.deepEqual((await listExpiryOverview(store, accountant, T)).items.map((i) => i.unitCost), [40]);
});

test("the audit events name fields and counts, never a batch number, a date or a cost", async () => {
  const { store, owner, product, events } = await setup();
  const p = await product("A", "A-1");
  const { batchId } = await createBatch(store, owner, p, { batchNo: "SECRETLOT9", expiryDate: "2031-07-07", unitCost: 7654321 }, T);
  await updateBatch(store, owner, batchId, { unitCost: 7654322, expiryDate: "2031-06-06", reason: "box says June" }, T);
  const all = JSON.stringify([...events("batch.create"), ...events("batch.update")]);
  assert.equal(/SECRETLOT9|2031-07-07|2031-06-06|7654321|7654322/.test(all), false);
  assert.deepEqual(JSON.parse(events("batch.update")[0]?.metadata ?? "{}"), { fields: "expiry_date,unit_cost", reason: "box says June" });
});
