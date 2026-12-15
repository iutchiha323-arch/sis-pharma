// Task 4.24.5. Full sales-history -> selected invoice detail -> display helpers on REAL SQLite storage.
// This is an integration of the already completed 4.24.1–4.24.4 read path. It does not render React Native.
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
import { listSales } from "../../core/src/sales-history.ts";
import { getSaleDetail, SaleDetailError } from "../../core/src/sales-detail.ts";
import {
  saleDetailPaymentRows,
  salesHistoryPaymentStatusLabel,
  salesHistorySummaryRows,
  salesHistoryWords,
} from "../../ui/src/sales-history.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleDetailError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, {
    now: () => ++clock,
    audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) },
  });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const deps = {
    store,
    engine: { hash: async () => new Uint8Array(32).fill(7) },
    randomBytes: (length: number) => new Uint8Array(length).fill(3),
  };
  const makeUser = async (username: string, displayName: string, role: string): Promise<Who> => {
    const made = await createUser(deps, owner, { username, displayName, password: "correct-horse-9", role });
    return { pharmacyId, userId: made.userId };
  };
  const cashierA = await makeUser("cash-flow-a", "Cashier A", "cashier");
  const cashierB = await makeUser("cash-flow-b", "Cashier B", "cashier");
  const keeper = await makeUser("keeper-flow", "Keeper", "storekeeper");
  const accountant = await makeUser("acct-flow", "Accountant", "accountant");
  const registers = await store.transaction(owner, async (tx) => ({
    a: await tx.insert("cash_registers", { name: "Register A", status: "active" }),
    b: await tx.insert("cash_registers", { name: "Register B", status: "active" }),
  }), { action: "test.registers", entityType: "cash_register" });
  await openShift(store, cashierA, { cashRegisterId: registers.a, openingAmount: 0 });
  await openShift(store, cashierB, { cashRegisterId: registers.b, openingAmount: 0 });

  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: `AMX-HISTORY-${clock}`, baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const cartonId = (await addProductUnit(store, owner, productId, { name: "carton", factor: 10, sellingPrice: 1000 })).unitId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", {
      product_id: productId, batch_no: "B-SALES-HISTORY", expiry_date: "2028-01-01", unit_cost: 60, status: "active",
    });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 60 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Ali Customer" })).customerId;

  const paidSale = await createSale(store, cashierA, {
    invoiceNo: "S-HISTORY-A-PAID", customerId,
    lines: [
      { productId, unitId: cartonId, unitQuantity: 2 },
      { productId, unitQuantity: 1 },
    ],
    payments: [{ method: "cash", amount: 1000 }, { method: "card", amount: 1100 }],
  }, { today: TODAY });
  // A customer sale with explicit [] has no payment rows. History must say no_records, not infer an on-account state.
  const noPaymentSale = await createSale(store, cashierA, {
    invoiceNo: "S-HISTORY-A-NO-PAY", customerId, lines: [{ productId, unitQuantity: 1 }], payments: [],
  }, { today: TODAY });
  const otherSellerSale = await createSale(store, cashierB, {
    invoiceNo: "S-HISTORY-B-PAID", lines: [{ productId, unitQuantity: 1 }], payments: [{ method: "cash", amount: 100 }],
  }, { today: TODAY });

  const count = (table: string): number => Number((db.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }).count);
  const snapshot = () => ({
    sales: count("sales"),
    saleItems: count("sale_items"),
    payments: count("payments"),
    inventoryMovements: count("inventory_movements"),
    cashMovements: count("cash_movements"),
  });
  return {
    db, store, owner, cashierA, cashierB, keeper, accountant, customerId, productId, cartonId,
    paidSale, noPaymentSale, otherSellerSale, snapshot,
  };
}

function valueOf(rows: ReturnType<typeof salesHistorySummaryRows>, key: string): string | undefined {
  return rows.find((row) => row.key === key)?.value;
}

test("cashier opens a listed invoice and the displayed summary, lines and payments match stored read models", async () => {
  const s = await setup();
  const history = await listSales(s.store, s.cashierA);
  assert.equal(history.total, 2, "sales.view should expose only the signed-in seller's rows");
  const selected = history.items.find((row) => row.invoiceNo === "S-HISTORY-A-PAID");
  assert.ok(selected);
  assert.equal(selected.customerName, "Ali Customer");
  assert.equal(selected.sellerName, "Cashier A");
  assert.equal(selected.total, 2100);
  assert.equal(selected.paidAmount, 2100);
  assert.equal(selected.remainingAmount, 0);
  assert.equal(selected.paymentStatus, "paid");

  const before = s.snapshot();
  const detail = await getSaleDetail(s.store, s.cashierA, selected.id);
  assert.equal(detail.invoiceNo, selected.invoiceNo);
  assert.deepEqual([detail.subtotal, detail.discount, detail.tax, detail.total], [2100, 0, 0, 2100]);
  assert.deepEqual(detail.lines.map((line) => [line.unitName, line.baseUnit, line.unitQuantity, line.unitFactor, line.quantity, line.unitPrice, line.lineTotal]), [
    ["carton", "box", 2, 10, 20, 1000, 2000],
    ["box", "box", 1, 1, 1, 100, 100],
  ]);
  assert.deepEqual(detail.payments.map((payment) => [payment.method, payment.direction, payment.amount, payment.status]), [
    ["cash", "in", 1000, "posted"],
    ["card", "in", 1100, "posted"],
  ]);

  const displayed = salesHistorySummaryRows({
    invoiceNo: detail.invoiceNo,
    businessDate: detail.businessDate,
    customerName: detail.customerName,
    sellerName: detail.sellerName ?? "",
    subtotal: detail.subtotal,
    discount: detail.discount,
    tax: detail.tax,
    total: detail.total,
    status: detail.status,
    lineCount: detail.lines.length,
    paidAmount: selected.paidAmount,
    remainingAmount: selected.remainingAmount,
    paymentStatus: selected.paymentStatus,
    version: detail.version,
  }, "en");
  assert.equal(valueOf(displayed, "total"), "2,100");
  assert.equal(valueOf(displayed, "paidAmount"), "2,100");
  assert.equal(valueOf(displayed, "remainingAmount"), "0");
  assert.equal(valueOf(displayed, "lineCount"), "2");
  assert.equal(saleDetailPaymentRows(detail.payments[0]!, "en").find((row) => row.key === "amount")?.value, "1,000");
  assert.deepEqual(s.snapshot(), before, "history and detail reads must not write sales, payments, stock or cash movements");
});

test("a sale with no linked payment rows stays no_records in history and has an empty payment detail", async () => {
  const s = await setup();
  const history = await listSales(s.store, s.cashierA, { query: "S-HISTORY-A-NO-PAY" });
  const sale = history.items[0];
  assert.ok(sale);
  assert.equal(sale.paymentStatus, "no_records");
  assert.equal(sale.paidAmount, 0);
  assert.equal(sale.remainingAmount, 100);
  assert.equal(salesHistoryPaymentStatusLabel("no_records", "ar"), salesHistoryWords("ar").paymentStatuses.no_records);
  assert.doesNotMatch(salesHistoryPaymentStatusLabel("no_records", "ar"), /على الحساب/);
  const detail = await getSaleDetail(s.store, s.cashierA, sale.id);
  assert.equal(detail.payments.length, 0);
  assert.equal(s.snapshot().sales, 3);
});

test("seller scope, all-sales access and denied roles stay enforced across the list-to-detail route", async () => {
  const s = await setup();
  const own = await listSales(s.store, s.cashierB);
  assert.deepEqual(own.items.map((row) => row.invoiceNo), ["S-HISTORY-B-PAID"]);
  await assert.rejects(getSaleDetail(s.store, s.cashierA, s.otherSellerSale.saleId), errorCode("not_found"));
  await assert.rejects(listSales(s.store, s.keeper), (error: unknown) => (error as { code?: unknown })?.code === "forbidden");
  const all = await listSales(s.store, s.owner, { query: "S-HISTORY" });
  assert.equal(all.total, 3);
  const first = await listSales(s.store, s.owner, { query: "S-HISTORY", limit: 1, offset: 0 });
  const second = await listSales(s.store, s.owner, { query: "S-HISTORY", limit: 1, offset: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(second.items.length, 1);
  assert.notEqual(first.items[0]?.id, second.items[0]?.id);
});

test("an accountant (sales.view_all, no users.view) sees every invoice but other sellers' names stay hidden in list, search and detail", async () => {
  const s = await setup();
  const history = await listSales(s.store, s.accountant, { query: "S-HISTORY" });
  assert.equal(history.total, 3);
  assert.ok(history.items.every((row) => row.sellerName === null), "seller names follow the users read policy");
  assert.equal(history.items.find((row) => row.invoiceNo === "S-HISTORY-A-PAID")?.customerName, "Ali Customer");
  const bySellerName = await listSales(s.store, s.accountant, { query: "Cashier A" });
  assert.equal(bySellerName.total, 0, "a hidden seller name must not be searchable");
  const detail = await getSaleDetail(s.store, s.accountant, s.paidSale.saleId);
  assert.equal(detail.sellerName, null);
  assert.equal(detail.lines.length, 2);
  assert.equal(detail.payments.length, 2);
});
