import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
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

test("records attempts and returns them newest first, even within the same millisecond", async () => {
  const { driver } = open();
  const storage = await openStorage(driver, { now: () => 5_000 });
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const base = { pharmacyId, userId, username: "Ahmed" };
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  await storage.recordLoginAttempt({ ...base, succeeded: true });
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  assert.deepEqual(
    (await storage.recentLoginAttempts(pharmacyId, userId, 10)).map((a) => a.succeeded),
    [false, true, false, false],
  );
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 2)).length, 2);
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 1))[0]?.at, 5_000);
});

test("keeps attempts of different users and pharmacies apart", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: "Ahmed", succeeded: false });
  assert.equal((await storage.recentLoginAttempts(other, userId, 10)).length, 0);
  assert.equal((await storage.recentLoginAttempts(pharmacyId, "x".repeat(36), 10)).length, 0);
});

test("refuses an attempt for a user that does not exist in that pharmacy", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await assert.rejects(storage.recordLoginAttempt({ pharmacyId: other, userId, username: "Ahmed", succeeded: false }));
  await assert.rejects(storage.recordLoginAttempt({ pharmacyId, userId: "x".repeat(36), username: "Ahmed", succeeded: false }));
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 10)).length, 0);
});

test("rejects a bad limit, and the history cannot be edited or erased", async () => {
  const { driver, db } = open();
  const storage = await openStorage(driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: "Ahmed", succeeded: false });
  for (const bad of [0, -1, 1.5, 1001]) {
    await assert.rejects(storage.recentLoginAttempts(pharmacyId, userId, bad), code("invalid"));
  }
  assert.throws(() => db.exec("DELETE FROM login_attempts"));
  assert.throws(() => db.exec("UPDATE login_attempts SET succeeded = 1"));
});
