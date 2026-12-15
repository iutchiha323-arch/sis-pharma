// Task 4.24.2. Real SQLite detail reads and real table-level/row-level access enforcement.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { addProductUnit } from "../../core/src/product-units.ts";
import { createCustomer } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { getSaleDetail, SaleDetailError } from "../../core/src/sales-detail.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
let frozen = false;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleDetailError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => (frozen ? clock : ++clock), audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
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
  const keeper = await makeUser("keeper", "Keeper", "storekeeper");
  const accountant = await makeUser("acct", "Accountant", "accountant");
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
  const cartonId = (await addProductUnit(store, owner, productId, { name: "carton", factor: 10, sellingPrice: 1000 })).unitId;
  await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: "B-DETAIL", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 50 }, { today: TODAY });
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Ali Customer" })).customerId;
  const saleA = await createSale(store, cashierA, {
    invoiceNo: "S-DETAIL-A", customerId,
    lines: [
      { productId, unitId: cartonId, unitQuantity: 2 },
      { productId, unitQuantity: 1 },
    ],
    payments: [{ method: "cash", amount: 1000 }, { method: "card", amount: 1100 }],
  }, { today: TODAY });
  const saleB = await createSale(store, cashierB, {
    invoiceNo: "S-DETAIL-B", lines: [{ productId, unitQuantity: 1 }], payments: [{ method: "cash", amount: 100 }],
  }, { today: TODAY });
  return { db, store, owner, cashierA, cashierB, keeper, accountant, productId, cartonId, customerId, saleA, saleB, freeze: (on: boolean) => { frozen = on; } };
}

test("returns a sale header, ordered item detail, current unit labels and split payments", async () => {
  const s = await setup();
  const detail = await getSaleDetail(s.store, s.owner, s.saleA.saleId);
  assert.equal(detail.invoiceNo, "S-DETAIL-A");
  assert.equal(detail.businessDate, TODAY);
  assert.equal(detail.customerId, s.customerId);
  assert.equal(detail.customerName, "Ali Customer");
  assert.equal(detail.sellerName, "Cashier A");
  assert.deepEqual([detail.subtotal, detail.discount, detail.tax, detail.total], [2100, 0, 0, 2100]);
  assert.equal(detail.status, "completed");
  assert.equal(detail.lines.length, 2);
  assert.deepEqual(detail.lines.map((line) => [line.lineNo, line.productId, line.productName, line.baseUnit, line.unitName, line.unitQuantity, line.unitFactor, line.quantity, line.unitPrice, line.lineTotal]), [
    [1, s.productId, "Amoxil 500", "box", "carton", 2, 10, 20, 1000, 2000],
    [2, s.productId, "Amoxil 500", "box", "box", 1, 1, 1, 100, 100],
  ]);
  assert.deepEqual(detail.payments.map((payment) => [payment.direction, payment.method, payment.amount, payment.status]), [
    ["in", "cash", 1000, "posted"], ["in", "card", 1100, "posted"],
  ]);
  assert.ok(detail.payments.every((payment) => payment.createdAt > 0));
  assert.ok(Number.isSafeInteger(detail.version) && detail.version >= 1);
});

test("sales.view can read only the caller's sale; another seller's id is hidden as not_found", async () => {
  const s = await setup();
  assert.equal((await getSaleDetail(s.store, s.cashierA, s.saleA.saleId)).invoiceNo, "S-DETAIL-A");
  await assert.rejects(getSaleDetail(s.store, s.cashierA, s.saleB.saleId), errorCode("not_found"));
  assert.equal((await getSaleDetail(s.store, s.cashierB, s.saleB.saleId)).invoiceNo, "S-DETAIL-B");
  assert.equal((await getSaleDetail(s.store, s.owner, s.saleB.saleId)).invoiceNo, "S-DETAIL-B");
});

test("a user without sales permission cannot read an individual sale", async () => {
  const s = await setup();
  await assert.rejects(getSaleDetail(s.store, s.keeper, s.saleA.saleId), errorCode("forbidden"));
});

test("invalid and missing sale identifiers are refused with stable errors", async () => {
  const s = await setup();
  await assert.rejects(getSaleDetail(s.store, s.owner, "not-a-uuid"), errorCode("invalid_id"));
  await assert.rejects(getSaleDetail(s.store, s.owner, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), errorCode("not_found"));
});

test("reading sale detail does not change sales, lines, payments, stock or cash movements", async () => {
  const s = await setup();
  const count = (table: string) => Number((s.db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const before = ["sales", "sale_items", "payments", "inventory_movements", "cash_movements"].map(count);
  await getSaleDetail(s.store, s.owner, s.saleA.saleId);
  const after = ["sales", "sale_items", "payments", "inventory_movements", "cash_movements"].map(count);
  assert.deepEqual(after, before);
});
test("a reader with sales.view_all but without users.view still gets the sale; the seller name is simply null", async () => {
  const s = await setup();
  const detail = await getSaleDetail(s.store, s.accountant, s.saleB.saleId);
  assert.equal(detail.invoiceNo, "S-DETAIL-B");
  assert.equal(detail.sellerId, s.cashierB.userId);
  assert.equal(detail.sellerName, null);
  assert.equal(detail.lines[0]?.productName, "Amoxil 500");
});

test("rows saved in the same millisecond come back in a stable order (created_at, then id) with no gaps in line numbers", async () => {
  const s = await setup();
  s.freeze(true);
  const sale = await createSale(s.store, s.cashierA, {
    invoiceNo: "S-DETAIL-TIE",
    lines: [{ productId: s.productId, unitQuantity: 1 }, { productId: s.productId, unitQuantity: 2 }, { productId: s.productId, unitQuantity: 3 }],
    payments: [{ method: "cash", amount: 300 }, { method: "card", amount: 300 }],
  }, { today: TODAY });
  s.freeze(false);
  const first = await getSaleDetail(s.store, s.cashierA, sale.saleId);
  const second = await getSaleDetail(s.store, s.cashierA, sale.saleId);
  assert.deepEqual(first.lines.map((line) => line.lineNo), [1, 2, 3]);
  assert.deepEqual(first.lines.map((line) => line.id), [...first.lines.map((line) => line.id)].sort());
  assert.deepEqual(second.lines.map((line) => line.id), first.lines.map((line) => line.id));
  assert.deepEqual(first.payments.map((payment) => payment.id), [...first.payments.map((payment) => payment.id)].sort());
  assert.deepEqual(second.payments.map((payment) => payment.id), first.payments.map((payment) => payment.id));
});
