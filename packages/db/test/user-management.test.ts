// Task 4.1.1. Real storage (in memory), real permission checks and audit chain; a fake password engine.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { ASSIGNABLE_ROLES, createUser, listUsers, sellerCodeOf, updateUser } from "../../core/src/user-management.ts";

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
  let hashed = 0;
  const deps = {
    store,
    engine: { hash: async () => { hashed++; return new Uint8Array(32).fill(7); } },
    randomBytes: (n: number) => new Uint8Array(n).fill(3),
  };
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  return { db, store, deps, count, pharmacyId, owner: { pharmacyId, userId }, hashes: () => hashed };
}
const input = { username: "sami", displayName: "  سامي   علي ", password: "correct-horse-9", role: "cashier" };

test("the owner adds a user with one role and one signed audit event", async () => {
  const { deps, store, owner, db, pharmacyId } = await setup();
  const { userId } = await createUser(deps, owner, input);
  const users = await listUsers(store, owner);
  const added = users.find((u) => u.id === userId);
  assert.deepEqual(added, { id: userId, username: "sami", displayName: "سامي علي", status: "active", roles: ["cashier"] });
  assert.equal(users.length, 2);
  assert.ok(!JSON.stringify(users).includes("argon2"));
  const events = db.prepare("SELECT metadata FROM audit_events WHERE action = 'user.create' AND entity_id = ?").all(userId);
  assert.equal(events.length, 1);
  assert.deepEqual((await store.verifyAuditChain({ pharmacyId, system: true })).issues, []);
});

test("a taken username (any letter case) adds nothing", async () => {
  const { deps, owner, count } = await setup();
  await createUser(deps, owner, input);
  await assert.rejects(createUser(deps, owner, { ...input, username: "SAMI" }), code("username_taken"));
  assert.equal(count("users"), 2);
  assert.equal(count("user_roles"), 2);
});

test("bad input is refused and the owner role cannot be given", async () => {
  const { deps, owner, count } = await setup();
  assert.ok(!ASSIGNABLE_ROLES.includes("owner"));
  const cases = [
    [{ username: "a b" }, "username_invalid"], [{ displayName: "   " }, "display_name_invalid"],
    [{ username: "samisami1", password: "SamiSami1" }, "password_same_as_username"],
    [{ password: "short" }, "password_too_short"], [{ role: "owner" }, "role_invalid"], [{ role: "x" }, "role_invalid"],
  ] as const;
  for (const [change, expected] of cases) await assert.rejects(createUser(deps, owner, { ...input, ...change }), code(expected));
  assert.equal(count("users"), 1);
});

test("a cashier cannot add or list users, and no password is hashed for them", async () => {
  const { deps, store, owner, pharmacyId, count, hashes } = await setup();
  const { userId } = await createUser(deps, owner, input);
  const cashier = { pharmacyId, userId };
  const before = hashes();
  await assert.rejects(createUser(deps, cashier, { ...input, username: "other" }), code("forbidden"));
  await assert.rejects(listUsers(store, cashier), code("forbidden"));
  assert.equal(hashes(), before);
  assert.equal(count("users"), 2);
});

// Task 4.2
const edit = { username: "sami2", displayName: "سامي الجديد", role: "pharmacist" };

test("the owner edits names and role; the id and seller code stay, and one signed event is written", async () => {
  const { deps, store, owner, db, count, pharmacyId } = await setup();
  const { userId } = await createUser(deps, owner, input);
  assert.deepEqual(await updateUser(deps, owner, userId, edit), { changed: true });
  assert.deepEqual((await listUsers(store, owner)).find((u) => u.id === userId),
    { id: userId, username: "sami2", displayName: "سامي الجديد", status: "active", roles: ["pharmacist"] });
  assert.equal(count("user_roles"), 2);
  assert.match(sellerCodeOf(userId), /^S-[0-9A-F]{8}$/);
  assert.deepEqual(await updateUser(deps, owner, userId, edit), { changed: false });
  const events = db.prepare("SELECT metadata FROM audit_events WHERE action = 'user.update' AND outcome = 'success'").all() as { metadata: string }[];
  assert.equal(events.length, 1);
  assert.equal((JSON.parse(events[0]!.metadata) as { previousRole: string }).previousRole, "cashier");
  assert.deepEqual((await store.verifyAuditChain({ pharmacyId, system: true })).issues, []);
});

test("a refused edit changes nothing", async () => {
  const { deps, store, owner, pharmacyId } = await setup();
  const { userId } = await createUser(deps, owner, input);
  const before = await listUsers(store, owner);
  await assert.rejects(updateUser(deps, owner, userId, { ...edit, username: "OWNER" }), code("username_taken"));
  await assert.rejects(updateUser(deps, owner, userId, { ...edit, role: "owner" }), code("role_invalid"));
  await assert.rejects(updateUser(deps, owner, userId, { ...edit, displayName: " " }), code("display_name_invalid"));
  await assert.rejects(updateUser(deps, owner, "missing", edit), code("not_found"));
  await assert.rejects(updateUser(deps, { pharmacyId, userId }, userId, edit), code("forbidden"));
  assert.deepEqual(await listUsers(store, owner), before);
});

test("the owner edits their own name, but the owner role never changes", async () => {
  const { deps, store, owner } = await setup();
  const self = { username: "owner", displayName: "Boss" };
  await assert.rejects(updateUser(deps, owner, owner.userId, { ...self, role: "cashier" }), code("owner_locked"));
  await updateUser(deps, owner, owner.userId, self);
  assert.deepEqual((await listUsers(store, owner))[0]?.roles, ["owner"]);
});
