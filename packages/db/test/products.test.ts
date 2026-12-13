// Task 4.4. Real storage (in memory) and real permission checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { searchProducts } from "../../core/src/products.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";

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
  const add = (sku: string, name: string, barcode?: string) => store.transaction(owner, async (tx) => {
    const id = await tx.insert("products", { sku, name, base_unit: "حبة" });
    if (barcode) await tx.insert("product_barcodes", { product_id: id, barcode });
    return id;
  });
  return { store, owner, pharmacyId, add };
}

test("search by name words, spelling variants, code and barcode", async () => {
  const { store, owner, add } = await setup();
  await add("PAR-500", "أدوية الحمّى باراسيتامول", "6291001");
  await add("AMX-250", "Amoxicillin 250");
  const names = async (q: string) => (await searchProducts(store, owner, q)).items.map((p) => p.sku);
  assert.equal((await searchProducts(store, owner)).total, 2);
  assert.deepEqual(await names("ادويه الحمي"), ["PAR-500"]);
  assert.deepEqual(await names("250 amox"), ["AMX-250"]);
  assert.deepEqual(await names("par-500"), ["PAR-500"]);
  assert.deepEqual(await names("٦٢٩١"), ["PAR-500"]);
  assert.deepEqual(await names("zzz"), []);
  assert.deepEqual(await names("%"), []);
});

test("the page is limited but the total counts every match, past one storage page", async () => {
  const { store, owner, add } = await setup();
  for (let i = 0; i < 1005; i++) await add(`S${i}`, `item ${String(i).padStart(4, "0")}`);
  const page = await searchProducts(store, owner, "item", 50);
  assert.equal(page.total, 1005);
  assert.equal(page.items.length, 50);
  assert.equal((await searchProducts(store, owner, "1004")).total, 1);
});

test("a person with no role cannot list products", async () => {
  const { store, pharmacyId } = await setup();
  await assert.rejects(searchProducts(store, { pharmacyId, userId: "nobody" }), (e: unknown) => (e as { code?: string }).code === "forbidden");
});
