// Task 4.3. Real storage (in memory), real permission checks and audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createCategory, listCategories, updateCategory } from "../../core/src/categories.ts";
import { createUser } from "../../core/src/user-management.ts";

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
  const events = () => Number((db.prepare("SELECT count(*) AS c FROM audit_events WHERE action LIKE 'category.%' AND outcome = 'success'").get() as { c: number }).c);
  return { store, pharmacyId, owner: { pharmacyId, userId }, events };
}

test("the owner adds, renames and deactivates a category, with signed events", async () => {
  const { store, owner, pharmacyId, events } = await setup();
  const { categoryId } = await createCategory(store, owner, "  مضادات   حيوية ");
  assert.deepEqual(await listCategories(store, owner), [{ id: categoryId, name: "مضادات حيوية", status: "active" }]);
  await updateCategory(store, owner, categoryId, { name: "مسكنات" });
  await updateCategory(store, owner, categoryId, { status: "inactive" });
  assert.deepEqual(await updateCategory(store, owner, categoryId, { status: "inactive" }), { changed: false });
  assert.deepEqual(await listCategories(store, owner), [{ id: categoryId, name: "مسكنات", status: "inactive" }]);
  assert.equal(events(), 3);
  assert.deepEqual((await store.verifyAuditChain({ pharmacyId, system: true })).issues, []);
});

test("bad and repeated names are refused and nothing is written", async () => {
  const { store, owner, events } = await setup();
  await createCategory(store, owner, "Vitamins");
  const { categoryId } = await createCategory(store, owner, "Creams");
  await assert.rejects(createCategory(store, owner, "vitamins"), code("name_taken"));
  await assert.rejects(updateCategory(store, owner, categoryId, { name: "VITAMINS" }), code("name_taken"));
  await assert.rejects(createCategory(store, owner, "   "), code("name_invalid"));
  await assert.rejects(createCategory(store, owner, "x".repeat(61)), code("name_invalid"));
  await assert.rejects(updateCategory(store, owner, "missing", { name: "A" }), code("not_found"));
  assert.equal((await listCategories(store, owner)).length, 2);
  assert.equal(events(), 2);
});

test("a cashier reads the categories but cannot change them", async () => {
  const { store, owner, pharmacyId } = await setup();
  const { categoryId } = await createCategory(store, owner, "Vitamins");
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const { userId } = await createUser(deps, owner, { username: "sami", displayName: "Sami", password: "correct-horse-9", role: "cashier" });
  const cashier = { pharmacyId, userId };
  assert.equal((await listCategories(store, cashier)).length, 1);
  await assert.rejects(createCategory(store, cashier, "Other"), code("forbidden"));
  await assert.rejects(updateCategory(store, cashier, categoryId, { status: "inactive" }), code("forbidden"));
});
