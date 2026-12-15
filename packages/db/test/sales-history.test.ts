// Task 4.24.1. The sales-history read model on real SQLite storage with real row-level permissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createCustomer } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { listSales, SaleHistoryError } from "../../core/src/sales-history.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleHistoryError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const dependencies = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (length: number) => new Uint8Array(length).fill(3) };
  const makeUser = async (username: string, displayName: string, role = "cashier"): Promise<Who> => {
    const made = await createUser(dependencies, owner, { username, displayName, password: "correct-horse-9", role });
    return { pharmacyId, userId: made.userId };
  };
  const cashierA = await makeUser("cash-a", "Cashier A");
  const cashierB = await makeUser("cash-b", "Cashier B");
  const accountant = await makeUser("accountant", "Accountant", "accountant");
  const registers = await store.transaction(owner, async (tx) => ({
    a: await tx.insert("cash_registers", { name: "Register A", status: "active" }),
    b: await tx.insert("cash_registers", { name: "Register B", status: "active" }),
  }), { action: "test.registers", entityType: "cash_register" });
  await openShift(store, cashierA, { cashRegisterId: registers.a, openingAmount: 0 });
  await openShift(store, cashierB, { cashRegisterId: registers.b, openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: `AMX-${clock}`, baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: "B-HISTORY", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 50 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Ali Customer" })).customerId;
  const makeSale = async (seller: Who, invoiceNo: string, unitQuantity: number) => createSale(store, seller, {
    invoiceNo, customerId, lines: [{ productId, unitQuantity }], payments: [{ method: "cash", amount: 100 * unitQuantity }],
  }, { today: TODAY });
  const first = await makeSale(cashierA, "S-A-001", 1);
  const second = await makeSale(cashierB, "S-B-002", 2);
  return { db, store, owner, cashierA, cashierB, accountant, customerId, productId, first, second };
}

test("lists recent sales with totals, seller/customer names, line counts and persisted payment summary", async () => {
  const s = await setup();
  const result = await listSales(s.store, s.owner);
  assert.equal(result.total, 2);
  assert.deepEqual(result.items.map((row) => row.invoiceNo), ["S-B-002", "S-A-001"]);
  const newest = result.items[0]!;
  assert.equal(newest.customerId, s.customerId);
  assert.equal(newest.customerName, "Ali Customer");
  assert.equal(newest.sellerName, "Cashier B");
  assert.equal(newest.total, 200);
  assert.equal(newest.paidAmount, 200);
  assert.equal(newest.remainingAmount, 0);
  assert.equal(newest.paymentStatus, "paid");
  assert.equal(newest.lineCount, 1);
  assert.ok(Number.isSafeInteger(newest.version) && newest.version >= 1);
});

test("sales.view is limited to the caller's own sales; sales.view_all can see all sellers", async () => {
  const s = await setup();
  const a = await listSales(s.store, s.cashierA);
  const b = await listSales(s.store, s.cashierB);
  const accounting = await listSales(s.store, s.accountant);
  assert.deepEqual(a.items.map((row) => row.invoiceNo), ["S-A-001"]);
  assert.deepEqual(b.items.map((row) => row.invoiceNo), ["S-B-002"]);
  assert.equal(accounting.total, 2);
});

test("seller names follow the users read policy: own name visible, other sellers null without users.view", async () => {
  const s = await setup();
  assert.equal((await listSales(s.store, s.cashierA)).items[0]?.sellerName, "Cashier A");
  const accounting = await listSales(s.store, s.accountant);
  assert.ok(accounting.items.every((row) => row.sellerName === null));
  assert.equal((await listSales(s.store, s.accountant, { query: "Cashier B" })).total, 0);
  assert.equal((await listSales(s.store, s.accountant, { sellerId: s.cashierB.userId })).total, 1);
  assert.equal((await listSales(s.store, s.owner, { query: "Cashier B" })).total, 1);
});

test("filters by invoice/customer/seller/date/status and paginates without duplicates", async () => {
  const s = await setup();
  assert.equal((await listSales(s.store, s.owner, { query: "S-A-001" })).total, 1);
  assert.equal((await listSales(s.store, s.owner, { query: "Ali Customer" })).total, 2);
  assert.equal((await listSales(s.store, s.owner, { sellerId: s.cashierA.userId })).total, 1);
  assert.equal((await listSales(s.store, s.owner, { customerId: s.customerId })).total, 2);
  assert.equal((await listSales(s.store, s.owner, { from: TODAY, to: TODAY, status: "completed" })).total, 2);
  const first = await listSales(s.store, s.owner, { limit: 1, offset: 0 });
  const next = await listSales(s.store, s.owner, { limit: 1, offset: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(next.items.length, 1);
  assert.notEqual(first.items[0]?.id, next.items[0]?.id);
  assert.equal(first.total, next.total);
});

test("invalid filters and missing sales permission fail with stable codes", async () => {
  const s = await setup();
  await assert.rejects(listSales(s.store, s.owner, { limit: 0 }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { limit: 201 }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { offset: -1 }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { from: "2026-02-30" }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { from: "2026-06-16", to: TODAY }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { status: "cancelled" as never }), errorCode("filter_invalid"));
  const keeper = await (async () => {
    const made = await createUser({ store: s.store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) }, s.owner,
      { username: "keeper", displayName: "Keeper", password: "correct-horse-9", role: "storekeeper" });
    return { pharmacyId: s.owner.pharmacyId, userId: made.userId };
  })();
  await assert.rejects(listSales(s.store, keeper), errorCode("forbidden"));
});

test("does not mislabel a legacy sale with no payment rows as an on-account sale", async () => {
  const s = await setup();
  await createSale(s.store, s.cashierA, {
    invoiceNo: "S-LEGACY-NO-PAY", customerId: s.customerId, lines: [{ productId: s.productId, unitQuantity: 1 }],
  }, { today: TODAY });
  const sale = (await listSales(s.store, s.owner, { query: "S-LEGACY-NO-PAY" })).items[0];
  assert.ok(sale);
  assert.equal(sale.paymentStatus, "no_records");
  assert.equal(sale.paidAmount, 0);
  assert.equal(sale.remainingAmount, 100);
});

test("reading the history never changes sales, payments or stock", async () => {
  const s = await setup();
  const count = (table: string) => Number((s.db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const before = [count("sales"), count("payments"), count("inventory_movements"), count("cash_movements")];
  await listSales(s.store, s.owner, { query: "Ali", limit: 1 });
  const after = [count("sales"), count("payments"), count("inventory_movements"), count("cash_movements")];
  assert.deepEqual(after, before);
});
