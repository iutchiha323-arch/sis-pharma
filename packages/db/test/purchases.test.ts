// Task 4.14. Purchase invoices (drafts), on real storage (in memory), real permission checks, real triggers and the real audit chain.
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
import {
  cancelPurchaseDraft, computePurchaseTotals, createPurchaseDraft, getPurchase, listPurchases, updatePurchaseDraft, PurchaseError,
  PURCHASE_LINES_MAX, type PurchaseLineInput,
} from "../../core/src/purchases.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
const FUTURE = "2027-12-31";
const code = (expected: string) => (e: unknown) => e instanceof PurchaseError && e.code === expected;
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
  const setStatus = (table: string, id: string, status: string) =>
    store.transaction(owner, (tx) => tx.update(table, id, { status }), { action: "test.status", entityType: table });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const counts = () => ({ purchases: n("purchases"), items: n("purchase_items"), batches: n("batches"), movements: n("inventory_movements"), balances: n("inventory_balances") });
  const auditRows = (action: string) => db.prepare(`SELECT action, entity_type, entity_id, metadata FROM audit_events WHERE action = ? ORDER BY seq`).all(action) as
    { action: string; entity_type: string; entity_id: string; metadata: string | null }[];
  return { db, store, owner, userWith, product, supplier, setStatus, counts, auditRows };
}
const line = (productId: string, extra: Partial<PurchaseLineInput> = {}): PurchaseLineInput =>
  ({ productId, unitQuantity: 2, unitPrice: 500, batchNo: "B1", expiryDate: "2028-01-31", ...extra });

test("totals: the line, the invoice discount and the tax add up exactly as the database CHECK wants", () => {
  const t = computePurchaseTotals([
    { unitQuantity: 3, unitPrice: 1000, discount: 100, tax: 50 },
    { unitQuantity: 2, unitPrice: 250 },
  ], 200);
  assert.deepEqual(t.lineTotals, [2950, 500]);
  assert.equal(t.subtotal, 3500);
  assert.equal(t.lineDiscounts, 100);
  assert.equal(t.invoiceDiscount, 200);
  assert.equal(t.discount, 300);
  assert.equal(t.tax, 50);
  assert.equal(t.total, 3500 - 300 + 50);
  for (const bad of [
    () => computePurchaseTotals([{ unitQuantity: 1, unitPrice: 100, discount: 101 }]),
    () => computePurchaseTotals([{ unitQuantity: 1, unitPrice: 100 }], 101),
    () => computePurchaseTotals([{ unitQuantity: 1, unitPrice: 100, discount: 60 }], 41),
    () => computePurchaseTotals([{ unitQuantity: 0, unitPrice: 100 }]),
    () => computePurchaseTotals([{ unitQuantity: 1.5, unitPrice: 100 }]),
    () => computePurchaseTotals([{ unitQuantity: 1, unitPrice: -1 }]),
    () => computePurchaseTotals([{ unitQuantity: 1_000_000, unitPrice: 1_000_000_000_000 }]),
  ]) assert.throws(bad, (e) => e instanceof PurchaseError);
  assert.equal(computePurchaseTotals([{ unitQuantity: 1, unitPrice: 100, discount: 60 }], 40).total, 0);
});

test("a draft is saved with its lines, a new batch has NO quantity, and stock is untouched", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const carton = (await addProductUnit(s.store, s.owner, p, { name: "carton", factor: 12, sellingPrice: 1000 })).unitId;
  const sup = await s.supplier("Al Noor");
  const before = s.counts();
  const made = await createPurchaseDraft(s.store, s.owner, {
    supplierId: sup, invoiceNo: " inv-7 ", businessDate: "2026-06-10", invoiceDiscount: 100,
    lines: [line(p, { unitId: carton, unitQuantity: 2, unitPrice: 6000, discount: 500, tax: 120, batchNo: "b-9" }), line(p, { unitQuantity: 5, unitPrice: 400, batchNo: "B2", expiryDate: "2029-02-28" })],
  }, { today: TODAY });
  assert.equal(made.total, 12000 - 500 + 120 + 2000 - 100);
  const after = s.counts();
  assert.equal(after.purchases, before.purchases + 1);
  assert.equal(after.items, before.items + 2);
  assert.equal(after.batches, before.batches + 2);
  assert.equal(after.movements, before.movements);
  assert.equal(after.balances, before.balances);
  const d = await getPurchase(s.store, s.owner, made.purchaseId, { today: TODAY });
  assert.equal(d.status, "draft");
  assert.equal(d.invoiceNo, "inv-7");
  assert.equal(d.supplierName, "Al Noor");
  assert.equal(d.businessDate, "2026-06-10");
  assert.equal(d.invoiceDiscount, 100);
  assert.equal(d.discount, 600);
  assert.equal(d.tax, 120);
  assert.equal(d.lineCount, 2);
  const big = d.lines.find((l) => l.unitName === "carton");
  assert.ok(big);
  assert.equal(big.unitFactor, 12);
  assert.equal(big.quantity, 24);
  assert.equal(big.batchNo, "B-9");
  assert.equal(big.lineTotal, 12000 - 500 + 120);
  assert.equal(big.expired, false);
  assert.equal(d.lines.reduce((sum, l) => sum + l.lineTotal, 0), d.total + d.invoiceDiscount);
  const audit = s.auditRows("purchase.create");
  assert.equal(audit.length, 1);
  assert.deepEqual(JSON.parse(audit[0]?.metadata ?? "{}"), { lines: "2", new_batches: "2" });
  assert.doesNotMatch(JSON.stringify(s.auditRows("purchase.create")), /inv-7|B-9|2028/);
});

test("an existing batch is reused, never duplicated", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "1", lines: [line(p)] }, { today: TODAY });
  const batches = s.counts().batches;
  await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "2", lines: [line(p, { batchNo: " b1 " })] }, { today: TODAY });
  assert.equal(s.counts().batches, batches);
  assert.equal(s.auditRows("batch.create").length, 1);
});

test("every bad invoice is refused and NOTHING is written", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const other = await s.product("Panadol", "PAN-1");
  const foreignUnit = (await addProductUnit(s.store, s.owner, other, { name: "carton", factor: 10, sellingPrice: 900 })).unitId;
  const off = (await addProductUnit(s.store, s.owner, p, { name: "pack", factor: 4, sellingPrice: 300 })).unitId;
  await s.store.transaction(s.owner, (tx) => tx.update("product_units", off, { status: "inactive" }), { action: "test.unit", entityType: "product_unit" });
  const sup = await s.supplier("Al Noor");
  const idle = await s.supplier("Idle");
  await s.setStatus("suppliers", idle, "inactive");
  const sleepy = await s.product("Sleepy", "SLP-1");
  await s.setStatus("products", sleepy, "inactive");
  await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "INV-1", lines: [line(p, { batchNo: "OLD", expiryDate: "2028-05-05" })] }, { today: TODAY });
  const base = { supplierId: sup, invoiceNo: "NEW-1", lines: [line(p)] };
  const snapshot = s.counts();
  const cases: [string, Parameters<typeof createPurchaseDraft>[2]][] = [
    ["invoice_invalid", { ...base, invoiceNo: "   " }],
    ["invoice_invalid", { ...base, invoiceNo: "x".repeat(51) }],
    ["invoice_taken", { ...base, invoiceNo: "inv-1" }],
    ["date_invalid", { ...base, businessDate: "2026-02-30" }],
    ["date_future", { ...base, businessDate: "2026-06-16" }],
    ["supplier_not_found", { ...base, supplierId: "nope" }],
    ["supplier_inactive", { ...base, supplierId: idle }],
    ["lines_invalid", { ...base, lines: [] }],
    ["lines_invalid", { ...base, lines: Array.from({ length: PURCHASE_LINES_MAX + 1 }, (_, i) => line(p, { batchNo: `B${i}` })) }],
    ["duplicate_line", { ...base, lines: [line(p), line(p, { batchNo: "b1" })] }],
    ["product_not_found", { ...base, lines: [line("missing")] }],
    ["product_inactive", { ...base, lines: [line(sleepy)] }],
    ["unit_not_found", { ...base, lines: [line(p, { unitId: foreignUnit })] }],
    ["unit_not_found", { ...base, lines: [line(p, { unitId: "missing" })] }],
    ["unit_inactive", { ...base, lines: [line(p, { unitId: off })] }],
    ["quantity_invalid", { ...base, lines: [line(p, { unitQuantity: 0 })] }],
    ["price_invalid", { ...base, lines: [line(p, { unitPrice: -5 })] }],
    ["discount_invalid", { ...base, lines: [line(p, { discount: 1001 })] }],
    ["discount_invalid", { ...base, invoiceDiscount: 1001 }],
    ["tax_invalid", { ...base, lines: [line(p, { tax: 1.5 })] }],
    ["batch_no_invalid", { ...base, lines: [line(p, { batchNo: "  " })] }],
    ["expiry_invalid", { ...base, lines: [line(p, { expiryDate: "2028-13-01" })] }],
    ["expiry_in_past", { ...base, lines: [line(p, { expiryDate: "2026-06-14" })] }],
    ["batch_no_other_date", { ...base, lines: [line(p, { batchNo: "old", expiryDate: "2030-01-01" })] }],
    ["amount_too_large", { ...base, lines: [line(p, { unitQuantity: 1_000_000, unitPrice: 2_000_000 })] }],
  ];
  for (const [expected, input] of cases) {
    await assert.rejects(createPurchaseDraft(s.store, s.owner, input, { today: TODAY }), code(expected), expected);
    assert.deepEqual(s.counts(), snapshot, `${expected} wrote something`);
  }
  // the last line is bad AFTER a new batch of the first line was made: the whole save rolls back, batch included
  await assert.rejects(createPurchaseDraft(s.store, s.owner, { ...base, lines: [line(p, { batchNo: "FRESH" }), line(p, { batchNo: "OLD", expiryDate: "2031-01-01" })] }, { today: TODAY }), code("batch_no_other_date"));
  assert.deepEqual(s.counts(), snapshot);
  // the same number for ANOTHER supplier is fine
  const second = await s.supplier("Other");
  await createPurchaseDraft(s.store, s.owner, { ...base, supplierId: second, invoiceNo: "INV-1" }, { today: TODAY });
  // Arabic digits are read as 0-9
  await createPurchaseDraft(s.store, s.owner, { ...base, invoiceNo: "٧٧" }, { today: TODAY });
  await assert.rejects(createPurchaseDraft(s.store, s.owner, { ...base, invoiceNo: "77" }, { today: TODAY }), code("invoice_taken"));
});

test("an inactive existing batch is not used, and expired stock cannot be bought", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const first = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "1", lines: [line(p)] }, { today: TODAY });
  const d = await getPurchase(s.store, s.owner, first.purchaseId, { today: TODAY });
  await s.setStatus("batches", d.lines[0]!.batchId, "inactive");
  await assert.rejects(createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "2", lines: [line(p)] }, { today: TODAY }), code("batch_inactive"));
  // a draft whose batch date passes later is shown as expired
  const later = await getPurchase(s.store, s.owner, first.purchaseId, { today: "2028-02-01" });
  assert.equal(later.lines[0]?.expired, true);
});

test("who may do what: reading needs purchases.view, writing needs purchases.create, cancelling needs purchases.void", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const keeper = await s.userWith("storekeeper", "keeper");
  const cashier = await s.userWith("cashier", "cashier");
  const accountant = await s.userWith("accountant", "acc");
  const made = await createPurchaseDraft(s.store, keeper, { supplierId: sup, invoiceNo: "1", lines: [line(p)] }, { today: TODAY });
  const snapshot = s.counts();
  await assert.rejects(createPurchaseDraft(s.store, cashier, { supplierId: sup, invoiceNo: "2", lines: [line(p)] }, { today: TODAY }), code("forbidden"));
  await assert.rejects(createPurchaseDraft(s.store, accountant, { supplierId: sup, invoiceNo: "2", lines: [line(p)] }, { today: TODAY }), code("forbidden"));
  await assert.rejects(updatePurchaseDraft(s.store, accountant, made.purchaseId, { invoiceNo: "9" }, { today: TODAY }), code("forbidden"));
  await assert.rejects(listPurchases(s.store, cashier), code("forbidden"));
  await assert.rejects(getPurchase(s.store, cashier, made.purchaseId), code("forbidden"));
  assert.equal((await listPurchases(s.store, accountant)).total, 1);
  assert.equal((await getPurchase(s.store, accountant, made.purchaseId)).invoiceNo, "1");
  // the storekeeper may write but not cancel (that is purchases.void: manager and owner)
  await assert.rejects(cancelPurchaseDraft(s.store, keeper, made.purchaseId, "mistake"), code("forbidden"));
  assert.deepEqual(s.counts(), snapshot);
  assert.equal((await getPurchase(s.store, s.owner, made.purchaseId)).status, "draft");
});

test("updating a draft: header, replaced lines, recalculated totals, nothing when nothing differs", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const q = await s.product("Panadol", "PAN-1");
  const sup = await s.supplier("Al Noor");
  const sup2 = await s.supplier("Other");
  const { purchaseId } = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "A-1", invoiceDiscount: 50, lines: [line(p)] }, { today: TODAY });
  const v1 = (await getPurchase(s.store, s.owner, purchaseId)).version;

  assert.deepEqual(await updatePurchaseDraft(s.store, s.owner, purchaseId, { invoiceNo: " A-1 ", expectedVersion: v1 }, { today: TODAY }), { changed: false });
  assert.deepEqual(await updatePurchaseDraft(s.store, s.owner, purchaseId, { lines: [line(p)], invoiceDiscount: 50 }, { today: TODAY }), { changed: false });
  assert.equal((await getPurchase(s.store, s.owner, purchaseId)).version, v1);

  // only the invoice discount changes: the totals follow, the lines stay
  assert.deepEqual(await updatePurchaseDraft(s.store, s.owner, purchaseId, { invoiceDiscount: 0 }, { today: TODAY }), { changed: true });
  let d = await getPurchase(s.store, s.owner, purchaseId);
  assert.equal(d.total, 1000);
  assert.equal(d.lines.length, 1);

  // replace the lines; the invoice discount of the first save is NOT kept because 0 was saved above
  assert.deepEqual(await updatePurchaseDraft(s.store, s.owner, purchaseId, {
    supplierId: sup2, invoiceNo: "B-2", businessDate: "2026-06-12",
    lines: [line(q, { unitQuantity: 4, unitPrice: 250, batchNo: "Q1", discount: 100, tax: 10 }), line(p, { unitQuantity: 1, unitPrice: 500 })],
  }, { today: TODAY }), { changed: true });
  d = await getPurchase(s.store, s.owner, purchaseId);
  assert.equal(d.supplierName, "Other");
  assert.equal(d.invoiceNo, "B-2");
  assert.equal(d.lines.length, 2);
  assert.equal(d.subtotal, 1500);
  assert.equal(d.discount, 100);
  assert.equal(d.tax, 10);
  assert.equal(d.total, 1410);
  assert.equal(s.counts().items, 2);

  // keeping the invoice discount while lines change
  await updatePurchaseDraft(s.store, s.owner, purchaseId, { invoiceDiscount: 60 }, { today: TODAY });
  await updatePurchaseDraft(s.store, s.owner, purchaseId, { lines: [line(q, { unitQuantity: 4, unitPrice: 250, batchNo: "Q1", discount: 100, tax: 10 })] }, { today: TODAY });
  d = await getPurchase(s.store, s.owner, purchaseId);
  assert.equal(d.invoiceDiscount, 60);
  assert.equal(d.total, 1000 - 100 - 60 + 10);

  // the same number of the same supplier on ANOTHER invoice is refused
  const other = await createPurchaseDraft(s.store, s.owner, { supplierId: sup2, invoiceNo: "C-3", lines: [line(p, { batchNo: "Z" })] }, { today: TODAY });
  await assert.rejects(updatePurchaseDraft(s.store, s.owner, other.purchaseId, { invoiceNo: "b-2" }, { today: TODAY }), code("invoice_taken"));
  await assert.rejects(updatePurchaseDraft(s.store, s.owner, "missing", { invoiceNo: "x" }, { today: TODAY }), code("not_found"));

  const audit = s.auditRows("purchase.update");
  assert.ok(audit.length >= 3);
  assert.doesNotMatch(JSON.stringify(audit), /B-2|Q1|Other/);
});

test("a stale copy changes nothing, lines included", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const { purchaseId } = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "A-1", lines: [line(p)] }, { today: TODAY });
  const seen = (await getPurchase(s.store, s.owner, purchaseId)).version;
  await updatePurchaseDraft(s.store, s.owner, purchaseId, { invoiceNo: "A-2" }, { today: TODAY });
  const snapshot = s.counts();
  await assert.rejects(updatePurchaseDraft(s.store, s.owner, purchaseId, { lines: [line(p, { unitQuantity: 9 })], expectedVersion: seen }, { today: TODAY }), code("conflict"));
  assert.deepEqual(s.counts(), snapshot);
  const d = await getPurchase(s.store, s.owner, purchaseId);
  assert.equal(d.lines[0]?.unitQuantity, 2);
  assert.equal(d.invoiceNo, "A-2");
});

test("cancelling a draft keeps it in the history; only a draft can be cancelled or changed", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const sup = await s.supplier("Al Noor");
  const a = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "A", lines: [line(p)] }, { today: TODAY });
  const b = await createPurchaseDraft(s.store, s.owner, { supplierId: sup, invoiceNo: "B", lines: [line(p, { batchNo: "B2" })] }, { today: TODAY });
  await assert.rejects(cancelPurchaseDraft(s.store, s.owner, a.purchaseId, "   "), code("reason_required"));
  await assert.rejects(cancelPurchaseDraft(s.store, s.owner, a.purchaseId, "x".repeat(201)), code("reason_required"));
  await assert.rejects(cancelPurchaseDraft(s.store, s.owner, "missing", "why"), code("not_found"));
  const items = s.counts().items;
  await cancelPurchaseDraft(s.store, s.owner, a.purchaseId, "  entered twice ");
  assert.equal(s.counts().items, items);
  const d = await getPurchase(s.store, s.owner, a.purchaseId);
  assert.equal(d.status, "void");
  assert.equal(d.voidReason, "entered twice");
  assert.equal(d.lines.length, 1);
  await assert.rejects(cancelPurchaseDraft(s.store, s.owner, a.purchaseId, "again"), code("not_draft"));
  await assert.rejects(updatePurchaseDraft(s.store, s.owner, a.purchaseId, { invoiceNo: "Z" }, { today: TODAY }), code("not_draft"));
  await s.setStatus("purchases", b.purchaseId, "completed"); // what receiving (4.15) will do
  await assert.rejects(cancelPurchaseDraft(s.store, s.owner, b.purchaseId, "late"), code("not_draft"));
  await assert.rejects(updatePurchaseDraft(s.store, s.owner, b.purchaseId, { lines: [line(p, { unitQuantity: 7, batchNo: "B2" })] }, { today: TODAY }), code("not_draft"));
  assert.equal((await getPurchase(s.store, s.owner, b.purchaseId)).lines[0]?.unitQuantity, 2);
  assert.equal(s.auditRows("purchase.void").filter((r) => r.metadata === '{"from":"draft"}').length, 1); // refused attempts are recorded as failures by the storage layer
  // a posted invoice is also frozen by the database itself
  await assert.rejects(s.store.transaction(s.owner, (tx) => tx.update("purchases", b.purchaseId, { invoice_no: "HACK" }), { action: "test.hack", entityType: "purchase" }));
});

test("the list: newest first, narrowed by words, supplier, status and dates, paged", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  const a = await s.supplier("شركة النور");
  const b = await s.supplier("Beta");
  const mk = (supplierId: string, invoiceNo: string, businessDate: string, batchNo: string) =>
    createPurchaseDraft(s.store, s.owner, { supplierId, invoiceNo, businessDate, lines: [line(p, { batchNo }), line(p, { batchNo: `${batchNo}X` })] }, { today: TODAY });
  const one = await mk(a, "N-1", "2026-06-01", "A");
  await mk(b, "B-1", "2026-06-10", "B");
  await mk(a, "N-2", "2026-06-05", "C");
  await cancelPurchaseDraft(s.store, s.owner, one.purchaseId, "dup");
  const all = await listPurchases(s.store, s.owner);
  assert.equal(all.total, 3);
  assert.deepEqual(all.items.map((i) => i.invoiceNo), ["B-1", "N-2", "N-1"]);
  assert.ok(all.items.every((i) => i.lineCount === 2));
  assert.deepEqual((await listPurchases(s.store, s.owner, { query: "النور" })).items.map((i) => i.invoiceNo), ["N-2", "N-1"]);
  assert.deepEqual((await listPurchases(s.store, s.owner, { query: "beta b-1" })).items.map((i) => i.invoiceNo), ["B-1"]);
  assert.deepEqual((await listPurchases(s.store, s.owner, { supplierId: b })).items.map((i) => i.invoiceNo), ["B-1"]);
  assert.deepEqual((await listPurchases(s.store, s.owner, { status: "void" })).items.map((i) => i.invoiceNo), ["N-1"]);
  assert.deepEqual((await listPurchases(s.store, s.owner, { from: "2026-06-05", to: "2026-06-10" })).items.map((i) => i.invoiceNo), ["B-1", "N-2"]);
  const page = await listPurchases(s.store, s.owner, { limit: 1, offset: 1 });
  assert.equal(page.total, 3);
  assert.deepEqual(page.items.map((i) => i.invoiceNo), ["N-2"]);
  for (const bad of [{ limit: 0 }, { limit: 201 }, { offset: -1 }, { status: "weird" as never }, { from: "2026-13-01" }, { supplierId: "" }]) {
    await assert.rejects(listPurchases(s.store, s.owner, bad), code("filter_invalid"));
  }
});
