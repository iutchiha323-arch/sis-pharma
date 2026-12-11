import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const NEW_HASH = "$argon2id$v=19$m=19456,t=2,p=1$BAQEBAQEBAQEBAQEBAQEBA$BQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "P", currency_code: "YER" };

function open() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  return { driver, db };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

test("finds a user by username, ignoring case, and returns the hash only here", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const found = await storage.findUserForLogin("aHMED");
  assert.deepEqual(found, {
    id: userId, pharmacyId, username: "Ahmed", displayName: "أحمد", status: "active", passwordHash: HASH,
  });
  assert.equal(await storage.findUserForLogin("nobody"), undefined);
  const viaRead = await storage.read({ pharmacyId, system: true }, (r) => r.get("users", userId));
  assert.equal(Object.hasOwn(viaRead ?? {}, "password_hash"), false);
});

test("treats SQL text in the username as plain text", async () => {
  const storage = await openStorage(open().driver);
  await storage.setupFirstOwner({ pharmacy, owner });
  assert.equal(await storage.findUserForLogin("' OR '1'='1"), undefined);
});

test("replaces the password hash and keeps audit columns consistent", async () => {
  const { driver, db } = open();
  const storage = await openStorage(driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  await storage.replacePasswordHash(pharmacyId, userId, NEW_HASH);
  assert.equal((await storage.findUserForLogin("Ahmed"))?.passwordHash, NEW_HASH);
  const row = db.prepare("SELECT updated_by, updated_at, created_at FROM users").get() as { updated_by: string; updated_at: number; created_at: number };
  assert.equal(row.updated_by, userId);
  assert.ok(row.updated_at >= row.created_at);
});

test("refuses a hash that is not Argon2id, or a user of another pharmacy", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  await assert.rejects(storage.replacePasswordHash(pharmacyId, userId, "plain"), code("check"));
  assert.equal((await storage.findUserForLogin("Ahmed"))?.passwordHash, HASH);
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await assert.rejects(storage.replacePasswordHash(other, userId, NEW_HASH), code("not_found"));
});

test("refuses an ambiguous username instead of guessing", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId } = await storage.setupFirstOwner({ pharmacy, owner });
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await storage.transaction({ pharmacyId: other, system: true }, (tx) =>
    tx.insert("users", { username: "ahmed", display_name: "X", password_hash: HASH }));
  assert.ok(pharmacyId);
  await assert.rejects(storage.findUserForLogin("Ahmed"), code("invalid"));
});
