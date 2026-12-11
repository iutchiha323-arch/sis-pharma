import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "P", currency_code: "YER" };
const T1 = "a".repeat(64);
const T2 = "b".repeat(64);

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

async function setup(clock = { t: 1_000 }) {
  const { driver, db } = open();
  const storage = await openStorage(driver, { now: () => clock.t });
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  return { storage, db, pharmacyId, userId, clock };
}

test("creates a session and finds it by token hash, with the user's status", async () => {
  const { storage, pharmacyId, userId } = await setup();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  assert.deepEqual(await storage.findSessionByTokenHash(T1), {
    id, pharmacyId, userId, expiresAt: 50_000, revokedAt: null, lastActivityAt: 1_000, userStatus: "active",
  });
  assert.equal(await storage.findSessionByTokenHash(T2), undefined);
});

test("never exposes the token hash through the generic readers", async () => {
  const { storage, pharmacyId, userId } = await setup();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const row = await storage.read({ pharmacyId, system: true }, (r) => r.get("user_sessions", id));
  assert.equal(Object.hasOwn(row ?? {}, "token_hash"), false);
});

test("touch moves last activity forward; revoke is final and reports whether it acted", async () => {
  const { storage, pharmacyId, userId, clock } = await setup();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  clock.t = 5_000;
  await storage.touchSession(pharmacyId, id);
  assert.equal((await storage.findSessionByTokenHash(T1))?.lastActivityAt, 5_000);
  clock.t = 6_000;
  assert.equal(await storage.revokeSession(pharmacyId, id), true);
  assert.equal(await storage.revokeSession(pharmacyId, id), false);
  const after = await storage.findSessionByTokenHash(T1);
  assert.equal(after?.revokedAt, 6_000);
  clock.t = 9_000;
  await storage.touchSession(pharmacyId, id); // a revoked session is left alone
  assert.equal((await storage.findSessionByTokenHash(T1))?.lastActivityAt, 6_000);
});

test("a clock moved backwards never breaks the row checks", async () => {
  const { storage, pharmacyId, userId, clock } = await setup();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  clock.t = 10;
  await storage.touchSession(pharmacyId, id);
  assert.equal(await storage.revokeSession(pharmacyId, id), true);
  assert.equal((await storage.findSessionByTokenHash(T1))?.lastActivityAt, 1_000);
});

test("revokes all open sessions of one user and only those", async () => {
  const { storage, pharmacyId, userId } = await setup();
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const second = await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 50_000 });
  await storage.revokeSession(pharmacyId, second);
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 1);
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 0);
  assert.notEqual((await storage.findSessionByTokenHash(T1))?.revokedAt, null);
});

test("cannot touch or revoke a session of another pharmacy", async () => {
  const { storage, pharmacyId, userId } = await setup();
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  assert.equal(await storage.revokeSession(other, id), false);
  assert.equal(await storage.revokeUserSessions(other, userId), 0);
  assert.equal((await storage.findSessionByTokenHash(T1))?.revokedAt, null);
});

test("reflects the user's current status", async () => {
  const { storage, db, pharmacyId, userId } = await setup();
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  db.exec("UPDATE users SET status = 'disabled'");
  assert.equal((await storage.findSessionByTokenHash(T1))?.userStatus, "disabled");
});

test("refuses a duplicate token hash, an expiry in the past, and a user from another pharmacy", async () => {
  const { storage, pharmacyId, userId } = await setup();
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 60_000 }));
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 1_000 }));
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await assert.rejects(storage.createSession({ pharmacyId: other, userId, tokenHash: T2, expiresAt: 50_000 }));
});
