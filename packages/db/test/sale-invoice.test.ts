// Task 5.2.1. Real SQLite: invoice data, permissions and seller row scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { DOCUMENT_TEMPLATE_KEY, defaultDocumentTemplates } from "../../core/src/pharmacy-documents.ts";
import { getSaleInvoiceData, SaleInvoiceError } from "../../core/src/sale-invoice.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
let clock = 1_800_000_000_000;
const code = (expected: string) => (error: unknown) => error instanceof SaleInvoiceError && error.code === expected;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const owner = await store.setupFirstOwner({
    pharmacy: { name: "Test Pharmacy", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const dependencies = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const makeUser = async (username: string, role: string) => ({
    pharmacyId: owner.pharmacyId,
    userId: (await createUser(dependencies, owner, { username, displayName: username, password: "correct-horse-9", role })).userId,
  });
  const cashier = await makeUser("cash-a", "cashier");
  const other = await makeUser("cash-b", "cashier");
  const keeper = await makeUser("keeper", "storekeeper");
  const register = await store.transaction(owner, (tx) => tx.insert("cash_registers", { name: "A", status: "active" }),
    { action: "test.register", entityType: "cash_register" });
  await openShift(store, cashier, { cashRegisterId: register, openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: "AMX-1", baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  await store.transaction(owner, async (tx) => {
    const batchId = await tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId, locationId: null, type: "purchase_receive", quantity: 10 }, { today: TODAY });
  }, { action: "test.stock", entityType: "batch" });
  const { saleId } = await createSale(store, cashier, {
    invoiceNo: "S-1", lines: [{ productId, unitQuantity: 2 }], payments: [{ method: "cash", amount: 200 }],
  }, { today: TODAY });
  return { store, owner, cashier, other, keeper, saleId };
}

test("a cashier reads her own invoice with default template", async () => {
  const s = await setup();
  const data = await getSaleInvoiceData(s.store, s.cashier, s.saleId);
  assert.equal(data.sale.invoiceNo, "S-1");
  assert.equal(data.sale.total, 200);
  assert.deepEqual(data.pharmacy, { name: "Test Pharmacy", address: null, phone: null, currencyCode: "YER" });
  assert.deepEqual(data.template, defaultDocumentTemplates().templates.sale_invoice);
});

test("refuses other sellers, roles without permission and bad ids", async () => {
  const s = await setup();
  await assert.rejects(getSaleInvoiceData(s.store, s.other, s.saleId), code("not_found"));
  await assert.rejects(getSaleInvoiceData(s.store, s.keeper, s.saleId), code("forbidden"));
  await assert.rejects(getSaleInvoiceData(s.store, s.owner, "x"), code("invalid_id"));
});

test("corrupt stored template fails closed", async () => {
  const s = await setup();
  await s.store.transaction(s.owner, (tx) => tx.insert("settings", { key: DOCUMENT_TEMPLATE_KEY, value: "{bad" }),
    { action: "test.settings", entityType: "setting" });
  await assert.rejects(getSaleInvoiceData(s.store, s.owner, s.saleId), code("template_corrupt"));
});
