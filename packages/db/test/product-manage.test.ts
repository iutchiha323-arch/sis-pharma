// Task 4.5. Real storage (in memory), real permission checks and the signed audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createCategory, updateCategory } from "../../core/src/categories.ts";
import { createUser } from "../../core/src/user-management.ts";
import { createProduct, getProductForEdit, updateProduct, type NewProduct } from "../../core/src/product-manage.ts";
import { searchProducts } from "../../core/src/products.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;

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
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const person = async (username: string, role: string) => {
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const events = () => Number((db.prepare("SELECT count(*) AS c FROM audit_events WHERE action LIKE 'product.%' AND outcome = 'success'").get() as { c: number }).c);
  const rowOf = (id: string) => db.prepare("SELECT * FROM products WHERE id = ?").get(id) as Record<string, unknown>;
  return { store, pharmacyId, owner, person, events, rowOf };
}

const sample = (over: Partial<NewProduct> = {}): NewProduct => ({
  name: "  باراسيتامول   500 ", sku: " par-500 ", baseUnit: "علبة", categoryId: null,
  sellingPrice: 1500, purchasePrice: 1000, minStock: 5, maxStock: 50, ...over,
});

test("the owner adds a product, it is cleaned, listed, and signed in the audit chain", async () => {
  const { store, owner, pharmacyId, events } = await setup();
  const { categoryId } = await createCategory(store, owner, "مسكنات");
  const { productId } = await createProduct(store, owner, sample({ categoryId }));
  const detail = await getProductForEdit(store, owner, productId);
  assert.deepEqual({ ...detail, version: 1 }, {
    id: productId, name: "باراسيتامول 500", sku: "PAR-500", baseUnit: "علبة", categoryId,
    sellingPrice: 1500, purchasePrice: 1000, costVisible: true, minStock: 5, maxStock: 50, status: "active", version: 1,
  });
  const page = await searchProducts(store, owner, "par-500");
  assert.equal(page.total, 1);
  assert.equal(page.items[0]?.category, "مسكنات");
  assert.equal(events(), 1);
  assert.deepEqual((await store.verifyAuditChain({ pharmacyId, system: true })).issues, []);
});

test("a repeated code (any letter case) and bad values are refused and nothing is written", async () => {
  const { store, owner, events } = await setup();
  await createProduct(store, owner, sample());
  await assert.rejects(createProduct(store, owner, sample({ sku: "Par-500", name: "other" })), code("sku_taken"));
  const bad: [Partial<NewProduct>, string][] = [
    [{ name: "   " }, "name_invalid"], [{ name: "x".repeat(121) }, "name_invalid"], [{ name: "a\u0007b" }, "name_invalid"],
    [{ sku: "" }, "sku_invalid"], [{ sku: "A B" }, "sku_invalid"], [{ sku: "ب" }, "sku_invalid"], [{ sku: "A".repeat(41) }, "sku_invalid"],
    [{ baseUnit: "" }, "unit_invalid"],
    [{ sellingPrice: -1 }, "price_invalid"], [{ sellingPrice: 1.5 }, "price_invalid"], [{ sellingPrice: Number.NaN }, "price_invalid"],
    [{ purchasePrice: -5 }, "cost_invalid"], [{ minStock: -1 }, "min_stock_invalid"], [{ minStock: 2.5 }, "min_stock_invalid"],
    [{ minStock: 10, maxStock: 9 }, "max_stock_invalid"],
    [{ categoryId: "no-such-category" }, "category_invalid"],
  ];
  for (const [over, expected] of bad) {
    await assert.rejects(createProduct(store, owner, sample({ sku: "NEW-1", ...over })), code(expected), JSON.stringify(over));
  }
  assert.equal((await searchProducts(store, owner)).total, 1);
  assert.equal(events(), 1);
});

test("an inactive category cannot be given to a product", async () => {
  const { store, owner } = await setup();
  const { categoryId } = await createCategory(store, owner, "Old");
  await updateCategory(store, owner, categoryId, { status: "inactive" });
  await assert.rejects(createProduct(store, owner, sample({ categoryId })), code("category_invalid"));
});

test("an edit saves only what differs, and says so when nothing does", async () => {
  const { store, owner, events, rowOf } = await setup();
  const { productId } = await createProduct(store, owner, sample());
  assert.deepEqual(await updateProduct(store, owner, productId, { name: "باراسيتامول 500", sku: "PAR-500", sellingPrice: 1500 }), { changed: false });
  assert.equal(events(), 1);
  assert.deepEqual(await updateProduct(store, owner, productId, { sellingPrice: 1800, maxStock: null, status: "inactive" }), { changed: true });
  const detail = await getProductForEdit(store, owner, productId);
  assert.equal(detail.sellingPrice, 1800);
  assert.equal(detail.maxStock, null);
  assert.equal(detail.status, "inactive");
  assert.equal(detail.purchasePrice, 1000);
  assert.equal(detail.version, 2);
  assert.equal(rowOf(productId)["updated_by"], owner.userId);
  assert.equal(events(), 2);
});

test("the audit event names the changed fields and never their values", async () => {
  const { store, owner, pharmacyId } = await setup();
  const { productId } = await createProduct(store, owner, sample());
  await updateProduct(store, owner, productId, { sellingPrice: 987654, name: "Secret name" });
  const rows = await store.read({ pharmacyId, system: true }, (r) => r.list("audit_events"));
  const text = JSON.stringify(rows);
  assert.match(text, /product\.update/);
  assert.doesNotMatch(text, /987654|Secret name/);
});

test("a stale copy cannot overwrite a newer edit", async () => {
  const { store, owner } = await setup();
  const { productId } = await createProduct(store, owner, sample());
  const first = await getProductForEdit(store, owner, productId);
  await updateProduct(store, owner, productId, { sellingPrice: 2000, expectedVersion: first.version });
  await assert.rejects(updateProduct(store, owner, productId, { sellingPrice: 3000, expectedVersion: first.version }), code("conflict"));
  assert.equal((await getProductForEdit(store, owner, productId)).sellingPrice, 2000);
  await assert.rejects(updateProduct(store, owner, "missing", { sellingPrice: 1 }), code("not_found"));
});

test("a new minimum above the stored maximum is refused", async () => {
  const { store, owner } = await setup();
  const { productId } = await createProduct(store, owner, sample());
  await assert.rejects(updateProduct(store, owner, productId, { minStock: 60 }), code("max_stock_invalid"));
  assert.deepEqual(await updateProduct(store, owner, productId, { minStock: 60, maxStock: 100 }), { changed: true });
});

test("a cashier and a pharmacist cannot add or edit products", async () => {
  const { store, owner, person } = await setup();
  const { productId } = await createProduct(store, owner, sample());
  for (const who of [await person("sami", "cashier"), await person("lina", "pharmacist")]) {
    await assert.rejects(createProduct(store, who, sample({ sku: "X-1" })), code("forbidden"));
    await assert.rejects(updateProduct(store, who, productId, { sellingPrice: 1 }), code("forbidden"));
  }
  assert.equal((await searchProducts(store, owner)).total, 1);
});

test("without the cost permission the purchase price is never shown, never written and never overwritten", async () => {
  const { store, owner, pharmacyId, person, rowOf } = await setup();
  const keeper = await person("omar", "storekeeper");
  const link = await store.read({ pharmacyId, system: true }, async (r) => {
    const role = (await r.list("roles", { where: { name: "storekeeper" } }))[0];
    const permission = (await r.list("permissions", { where: { code: "products.view_cost" } }))[0];
    return (await r.list("role_permissions", { where: { role_id: String(role?.["id"]), permission_id: String(permission?.["id"]) } }))[0];
  });
  await store.transaction({ pharmacyId, system: true }, (tx) => tx.remove("role_permissions", String(link?.["id"])));
  const { productId } = await createProduct(store, owner, sample());

  const detail = await getProductForEdit(store, keeper, productId);
  assert.equal(detail.costVisible, false);
  assert.equal(detail.purchasePrice, null);
  assert.doesNotMatch(JSON.stringify(detail), /1000/);

  await assert.rejects(updateProduct(store, keeper, productId, { purchasePrice: 1 }), code("forbidden"));
  await assert.rejects(createProduct(store, keeper, sample({ sku: "K-1", purchasePrice: 5 })), code("forbidden"));
  await updateProduct(store, keeper, productId, { sellingPrice: 1700 });
  assert.equal(rowOf(productId)["purchase_price"], 1000);
  const { productId: second } = await createProduct(store, keeper, sample({ sku: "K-2", purchasePrice: undefined }));
  assert.equal(rowOf(second)["purchase_price"], 0);
});
