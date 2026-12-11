import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "صيدلية الأمل", currency_code: "YER" };

function open() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  return { driver, count };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

test("creates pharmacy, first user, owner role and link in one go", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  assert.equal(await storage.hasAnyUser(), false);
  const { pharmacyId, userId, roleId } = await storage.setupFirstOwner({ pharmacy, owner });
  assert.equal(await storage.hasAnyUser(), true);
  const scope = { pharmacyId, userId, system: true as const }; // this owner has no permissions (no catalog installed), so read as the system
  const user = await storage.read(scope, (r) => r.get("users", userId));
  assert.equal(user?.["username"], "Ahmed");
  assert.equal(user?.["status"], "active");
  assert.equal(Object.hasOwn(user ?? {}, "password_hash"), false); // never readable
  const role = await storage.read(scope, (r) => r.get("roles", roleId));
  assert.equal(role?.["name"], "owner");
  const links = await storage.read(scope, (r) => r.list("user_roles"));
  assert.equal(links.length, 1);
  assert.equal(links[0]?.["user_id"], userId);
  assert.equal(links[0]?.["role_id"], roleId);
  assert.equal(count("pharmacies"), 1);
});

test("refuses a second setup and changes nothing", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  await storage.setupFirstOwner({ pharmacy, owner });
  await assert.rejects(storage.setupFirstOwner({ pharmacy: { ...pharmacy, name: "Other" }, owner: { ...owner, username: "second" } }), code("already_setup"));
  assert.equal(count("pharmacies"), 1);
  assert.equal(count("users"), 1);
});

test("two simultaneous setups: exactly one wins", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  const results = await Promise.allSettled([
    storage.setupFirstOwner({ pharmacy, owner }),
    storage.setupFirstOwner({ pharmacy, owner: { ...owner, username: "second" } }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected" && code("already_setup")(r.reason)).length, 1);
  assert.equal(count("users"), 1);
});

test("a failure rolls everything back, so setup can be retried", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner: { ...owner, password_hash: "plain-text" } }), code("check"));
  await assert.rejects(storage.setupFirstOwner({ pharmacy: { ...pharmacy, currency_code: "yer" }, owner }), code("check"));
  assert.equal(count("pharmacies"), 0);
  assert.equal(count("users"), 0);
  assert.equal(count("roles"), 0);
  assert.equal(await storage.hasAnyUser(), false);
  await storage.setupFirstOwner({ pharmacy, owner });
  assert.equal(count("users"), 1);
});

test("rejects values that are not text", async () => {
  const { driver } = open();
  const storage = await openStorage(driver);
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner: { ...owner, username: 1.5 as unknown as string } }), code("invalid"));
});
