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

// ---- Task 2.8.2.5.3: the session functions write their own audit events inside their own transactions ----
import { canonicalAuditText, type AuditRowFields, type AuditSigner } from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";

const KEY = "0123456789abcdef".repeat(4);
const signer: AuditSigner = { version: 1, sign: createHmacSigner(KEY) };
type AuditRow = Record<string, string | number | null>;

async function openSigned(audit: AuditSigner = signer) {
  const db = new DatabaseSync(":memory:");
  const fail = { auditInsert: false };
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => {
      if (fail.auditInsert && sql.startsWith("INSERT INTO audit_events")) throw new Error("disk full");
      return { changes: Number(db.prepare(sql).run(...p).changes) };
    },
    close: async () => db.close(),
  };
  const clock = { t: 1_000 };
  const storage = await openStorage(driver, { audit, now: () => clock.t });
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const events = () => db.prepare("SELECT * FROM audit_events ORDER BY seq").all() as AuditRow[];
  const sessions = () => db.prepare("SELECT id, revoked_at FROM user_sessions ORDER BY rowid").all() as AuditRow[];
  return { storage, db, fail, clock, pharmacyId, userId, events, sessions };
}

/** Independent check: recomputes every signature and every link of the chain from the stored columns. */
function assertChain(rows: AuditRow[]): void {
  const sign = createHmacSigner(KEY);
  let prev: string | null = null;
  let seq = 0;
  for (const r of rows) {
    seq += 1;
    assert.equal(r["seq"], seq);
    assert.equal(r["prev_hmac"], prev);
    const fields: AuditRowFields = {
      id: r["id"] as string, pharmacyId: r["pharmacy_id"] as string, seq: r["seq"] as number, userId: r["user_id"] as string | null,
      action: r["action"] as string, entityType: r["entity_type"] as string | null, entityId: r["entity_id"] as string | null,
      outcome: r["outcome"] as "success", metadata: r["metadata"] as string | null, createdAt: r["created_at"] as number,
      createdBy: r["created_by"] as string | null, originDeviceId: r["origin_device_id"] as string | null,
      prevHmac: r["prev_hmac"] as string | null, hmacVersion: r["hmac_version"] as number,
    };
    assert.equal(r["hmac"], sign(canonicalAuditText(fields)));
    prev = r["hmac"] as string;
  }
}

test("audit: createSession writes one signed session.create event, with the user as actor", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const rows = events();
  assert.equal(rows.length, 2); // owner.setup + session.create
  const r = rows[1]!;
  assert.equal(r["action"], "session.create");
  assert.equal(r["outcome"], "success");
  assert.equal(r["entity_type"], "user_session");
  assert.equal(r["entity_id"], id);
  assert.equal(r["pharmacy_id"], pharmacyId);
  assert.equal(r["user_id"], userId);
  assert.equal(r["created_by"], userId);
  assert.equal(r["created_at"], 1_000);
  assert.equal(r["metadata"], '{"expires_at":50000}');
  assertChain(rows);
});

test("audit: no token hash, password hash or user name reaches any stored event", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  await storage.revokeSession(pharmacyId, id);
  const second = await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 50_000 });
  assert.ok(second);
  await storage.revokeUserSessions(pharmacyId, userId);
  const text = JSON.stringify(events());
  for (const secret of [T1, T2, HASH, owner.username, owner.display_name, "argon2"]) assert.ok(!text.includes(secret), secret);
});

test("audit: revokeSession (sign-out or expiry) writes session.revoke once, only when it really revoked", async () => {
  const { storage, pharmacyId, userId, clock, events } = await openSigned();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  clock.t = 6_000;
  assert.equal(await storage.revokeSession(pharmacyId, id), true);
  const rows = events();
  assert.equal(rows.length, 3);
  const r = rows[2]!;
  assert.equal(r["action"], "session.revoke");
  assert.equal(r["entity_type"], "user_session");
  assert.equal(r["entity_id"], id);
  assert.equal(r["user_id"], userId);
  assert.equal(r["created_at"], 6_000);
  assert.equal(r["metadata"], null);
  assertChain(rows);
  assert.equal(await storage.revokeSession(pharmacyId, id), false); // already revoked: no second event
  assert.equal(events().length, 3);
});

test("audit: a session of another pharmacy, or an unknown one, writes no event", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const before = events().length;
  assert.equal(await storage.revokeSession(other, id), false);
  assert.equal(await storage.revokeSession(pharmacyId, "no-such-session"), false);
  assert.equal(await storage.revokeUserSessions(other, userId), 0);
  assert.equal(events().length, before);
  assert.equal((await storage.findSessionByTokenHash(T1))?.revokedAt, null);
});

test("audit: revokeUserSessions writes ONE session.revoke_all event with the count, and none when nothing was open", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const second = await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 50_000 });
  await storage.revokeSession(pharmacyId, second); // one of the two is already closed
  const before = events().length;
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 1);
  const rows = events();
  assert.equal(rows.length, before + 1);
  const r = rows[rows.length - 1]!;
  assert.equal(r["action"], "session.revoke_all");
  assert.equal(r["entity_type"], "user");
  assert.equal(r["entity_id"], userId);
  assert.equal(r["user_id"], userId);
  assert.equal(r["metadata"], '{"revoked_count":1}');
  assertChain(rows);
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 0);
  assert.equal(events().length, before + 1);
});

test("audit: touchSession and the readers write no event", async () => {
  const { storage, pharmacyId, userId, clock, events } = await openSigned();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const before = events().length;
  clock.t = 5_000;
  await storage.touchSession(pharmacyId, id);
  await storage.findSessionByTokenHash(T1);
  assert.equal(events().length, before);
});

test("audit: the chain stays whole across the whole life of a session", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  const a = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 50_000 });
  await storage.revokeSession(pharmacyId, a);
  await storage.revokeUserSessions(pharmacyId, userId);
  const rows = events();
  assert.deepEqual(rows.map((r) => r["action"]), ["owner.setup", "session.create", "session.create", "session.revoke", "session.revoke_all"]);
  assertChain(rows);
});

test("audit: if the event cannot be written, createSession is rolled back with it", async () => {
  const { storage, pharmacyId, userId, fail, events, sessions } = await openSigned();
  fail.auditInsert = true;
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 }));
  assert.equal(sessions().length, 0);
  assert.equal(await storage.findSessionByTokenHash(T1), undefined);
  assert.equal(events().length, 1); // only owner.setup
  fail.auditInsert = false;
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 }); // same token can be used again
  assertChain(events());
});

test("audit: if the event cannot be written, the revocation is rolled back with it", async () => {
  const { storage, pharmacyId, userId, fail, events } = await openSigned();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const second = await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 50_000 });
  const before = events().length;
  fail.auditInsert = true;
  await assert.rejects(storage.revokeSession(pharmacyId, id));
  await assert.rejects(storage.revokeUserSessions(pharmacyId, userId));
  assert.equal((await storage.findSessionByTokenHash(T1))?.revokedAt, null); // still open
  assert.equal((await storage.findSessionByTokenHash(T2))?.revokedAt, null);
  assert.equal(events().length, before);
  fail.auditInsert = false;
  assert.equal(await storage.revokeSession(pharmacyId, second), true); // the storage still works afterwards
  assertChain(events());
});

test("audit: a failed signature rolls the session back too", async () => {
  let broken = false;
  const flaky: AuditSigner = { version: 1, sign: (text) => { if (broken) throw new Error("key lost"); return signer.sign(text); } };
  const { storage, pharmacyId, userId, sessions } = await openSigned(flaky);
  broken = true;
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 }), (e) => (e as { code?: string }).code === "invalid");
  assert.equal(sessions().length, 0);
});

test("audit: a refused createSession (duplicate token, past expiry, foreign user) writes no event", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  const before = events().length;
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 60_000 }));
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 1_000 }));
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await assert.rejects(storage.createSession({ pharmacyId: other, userId, tokenHash: T2, expiresAt: 50_000 }));
  assert.equal(events().length, before);
  assertChain(events());
});

test("audit: two simultaneous session calls never share a seq", async () => {
  const { storage, pharmacyId, userId, events } = await openSigned();
  await Promise.all([
    storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 }),
    storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 50_000 }),
  ]);
  assert.equal(events().length, 3);
  assertChain(events());
});

test("audit: without a signer nothing is written and sessions work as before", async () => {
  const { storage, db, pharmacyId, userId } = await setup();
  const id = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  assert.equal(await storage.revokeSession(pharmacyId, id), true);
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 0);
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c), 0);
});
