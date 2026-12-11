import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver, type Scope } from "../src/index.ts";

function nodeDriver(path = ":memory:"): SqlDriver {
  const db = new DatabaseSync(path);
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
}

async function setup(path?: string) {
  const storage = await openStorage(nodeDriver(path));
  const pharmacyId = await storage.createPharmacy({ name: "P", currency_code: "YER" });
  const scope: Scope = { pharmacyId, system: true };
  return { storage, scope };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const supplier = { name: "S" };

test("create, read, query, update with version check", async () => {
  const { storage, scope } = await setup();
  await storage.transaction(scope, async (tx) => {
    const id = await tx.insert("suppliers", supplier);
    await tx.insert("suppliers", { name: "Other" });
    assert.match(id, /^[0-9a-f-]{36}$/);
    await tx.update("suppliers", id, { phone: "1" }, 1);
    await assert.rejects(tx.update("suppliers", id, { phone: "2" }, 1), code("conflict"));
  }).catch((e) => assert.equal(e.code, "conflict"));
  // a failed step rolls the whole unit back, even when the callback caught it
  assert.equal((await storage.read(scope, (r) => r.list("suppliers"))).length, 0);

  const id = await storage.transaction(scope, (tx) => tx.insert("suppliers", supplier));
  await storage.transaction(scope, (tx) => tx.update("suppliers", id, { phone: "1" }, 1));
  const found = await storage.read(scope, (r) => r.list("suppliers", { where: { name: { op: "like", value: "S%" } } }));
  assert.equal(found[0]!["phone"], "1");
  assert.equal(found[0]!["row_version"], 2);
});

test("pharmacies cannot see or change each other's rows", async () => {
  const { storage, scope } = await setup();
  const other: Scope = { pharmacyId: await storage.createPharmacy({ name: "Q", currency_code: "YER" }), system: true };
  const id = await storage.transaction(scope, (tx) => tx.insert("suppliers", supplier));
  assert.equal(await storage.read(other, (r) => r.get("suppliers", id)), undefined);
  assert.equal((await storage.read(other, (r) => r.list("pharmacies"))).length, 1);
  await assert.rejects(storage.transaction(other, (tx) => tx.update("suppliers", id, { name: "x" })), code("not_found"));
  await assert.rejects(storage.transaction(other, (tx) => tx.insert("suppliers", { name: "x", pharmacy_id: scope.pharmacyId })), code("invalid"));
});

test("injection, protected columns, floats and deletes are refused", async () => {
  const { storage, scope } = await setup();
  await storage.transaction(scope, (tx) =>
    tx.insert("users", { username: "a", display_name: "A", password_hash: "$argon2id$x" }));
  const users = await storage.read(scope, (r) => r.list("users"));
  assert.equal("password_hash" in users[0]!, false);
  const bad = (work: Parameters<typeof storage.transaction>[1]) =>
    assert.rejects(storage.transaction(scope, work), code("invalid"));
  await bad((tx) => tx.list("users; DROP TABLE users"));
  await bad((tx) => tx.list("users", { where: { password_hash: { op: "like", value: "%" } } }));
  await bad((tx) => tx.list("users", { orderBy: [{ column: "id; --" }] }));
  await bad((tx) => tx.insert("products", { sku: "1", name: "n", base_unit: "t", selling_price: 1.5 }));
  await bad((tx) => tx.remove("users", String(users[0]!["id"])));
});

test("concurrent transactions do not interleave; errors have stable codes", async () => {
  const { storage, scope } = await setup();
  const first = storage.transaction(scope, async (tx) => {
    await tx.insert("categories", { name: "A" });
    await new Promise((r) => setTimeout(r, 20));
    throw new Error("boom");
  });
  const second = storage.transaction(scope, (tx) => tx.insert("categories", { name: "B" }));
  await assert.rejects(first);
  await second;
  const rows = await storage.read(scope, (r) => r.list("categories"));
  assert.deepEqual(rows.map((r) => r["name"]), ["B"]);
  await assert.rejects(storage.transaction(scope, (tx) => tx.insert("categories", { name: "B" })), code("unique"));
  await assert.rejects(storage.transaction(scope, (tx) => tx.insert("products", { sku: "1", name: "n", base_unit: "t", category_id: "x" })), code("foreign_key"));
});

test("forgotten await cannot commit a failure; finished transaction is unusable", async () => {
  const { storage, scope } = await setup();
  let leaked: { insert(t: string, v: { name: string }): Promise<string> } | undefined;
  await assert.rejects(storage.transaction(scope, async (tx) => {
    leaked = tx;
    await tx.insert("categories", { name: "A" });
    void tx.insert("categories", { name: "A" });
  }), code("unique"));
  assert.equal((await storage.read(scope, (r) => r.list("categories"))).length, 0);
  await assert.rejects(leaked!.insert("categories", { name: "Z" }), code("closed"));
});

test("saved data survives close and reopen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sis-"));
  const path = join(dir, "t.db");
  try {
    const { storage, scope } = await setup(path);
    const id = await storage.transaction(scope, (tx) => tx.insert("suppliers", supplier));
    await storage.close();
    await assert.rejects(storage.read(scope, (r) => r.list("suppliers")), code("closed"));
    const again = await openStorage(nodeDriver(path));
    assert.equal((await again.read(scope, (r) => r.get("suppliers", id)))!["name"], "S");
    await again.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
