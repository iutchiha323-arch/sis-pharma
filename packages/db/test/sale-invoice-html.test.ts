// Task 5.2.2. A real saved sale goes from storage (5.2.1) into the HTML layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { getSaleInvoiceData } from "../../core/src/sale-invoice.ts";
import { buildSaleInvoiceHtml } from "../../ui/src/sale-invoice.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
let clock = 1_800_000_000_000;

test("saved sale data builds a printable invoice", async () => {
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
  const register = await store.transaction(owner, (tx) => tx.insert("cash_registers", { name: "A", status: "active" }),
    { action: "test.register", entityType: "cash_register" });
  await openShift(store, owner, { cashRegisterId: register, openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: "AMX-1", baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  await store.transaction(owner, async (tx) => {
    const batchId = await tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId, locationId: null, type: "purchase_receive", quantity: 10 }, { today: TODAY });
  }, { action: "test.stock", entityType: "batch" });
  const { saleId } = await createSale(store, owner, {
    invoiceNo: "S-1", lines: [{ productId, unitQuantity: 2 }], payments: [{ method: "cash", amount: 200 }],
  }, { today: TODAY });

  const html = buildSaleInvoiceHtml(await getSaleInvoiceData(store, owner, saleId), "ar");
  for (const text of ["Test Pharmacy", "S-1", "Amoxil 500", "200 YER"]) assert.ok(html.includes(text), text);
});
