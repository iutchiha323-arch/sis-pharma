// Task 2.8.2.5.5. End to end: EVERY named storage method writes its own audit event inside its own transaction, rolls back
// together with it, and the chain (seq, prev_hmac, hmac) stays whole across all of them. Test only: nothing in src/ is read
// by guesswork; the chain is re-computed here from the stored columns with the real signer of @sis/core.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  NAMED_AUDIT_ACTIONS, canonicalAuditText, openStorage,
  type AccessCatalog, type AuditRowFields, type AuditSigner, type SqlDriver, type StorageError,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const NEW_HASH = "$argon2id$v=19$m=19456,t=2,p=1$BAQEBAQEBAQEBAQEBAQEBA$BQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU";
const T1 = "a".repeat(64);
const T2 = "b".repeat(64);
const T3 = "c".repeat(64);
const KEY = "0123456789abcdef".repeat(4);
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "P", currency_code: "YER" };
const catalog: AccessCatalog = {
  permissions: [
    { code: "sales.create", description: "بيع" },
    { code: "users.create", description: "مستخدم" },
  ],
  roles: [
    { name: "owner", description: "مالك", permissions: ["sales.create", "users.create"], alwaysComplete: true },
    { name: "cashier", description: "كاشير", permissions: ["sales.create"] },
  ],
};

type Row = Record<string, string | number | null>;
const SNAPSHOT_TABLES = ["pharmacies", "users", "permissions", "roles", "role_permissions", "user_roles", "user_sessions", "login_attempts", "audit_events"];

/** Opens a signed storage. `fail` switches simulate a full disk (audit insert) or a broken signer, at any moment. */
async function openAll(options: { signed?: boolean; setup?: boolean; access?: boolean } = {}) {
  const { signed = true, setup = true, access = true } = options;
  const db = new DatabaseSync(":memory:");
  const fail = { auditInsert: false, sign: false };
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => {
      if (fail.auditInsert && sql.startsWith("INSERT INTO audit_events")) throw new Error("disk full");
      return { changes: Number(db.prepare(sql).run(...p).changes) };
    },
    close: async () => db.close(),
  };
  const real = createHmacSigner(KEY);
  const signer: AuditSigner = {
    version: 1,
    sign: (text) => {
      if (fail.sign) throw new Error("signer broke");
      return real(text);
    },
  };
  const clock = { t: 1_000 };
  const refusals: StorageError[] = [];
  const storage = await openStorage(driver, {
    now: () => clock.t,
    onAuditFailure: (e) => { refusals.push(e); },
    ...(signed ? { audit: signer } : {}),
  });
  let ids = { pharmacyId: "", userId: "", roleId: "" };
  if (setup) ids = await storage.setupFirstOwner({ pharmacy, owner, ...(access ? { access: catalog } : {}) });
  const events = (pharmacyId?: string): Row[] =>
    (pharmacyId === undefined
      ? db.prepare("SELECT * FROM audit_events ORDER BY pharmacy_id, seq").all()
      : db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId)) as Row[];
  const snapshot = (): string =>
    JSON.stringify(SNAPSHOT_TABLES.map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
  return { storage, db, fail, clock, refusals, ...ids, events, snapshot };
}

function fieldsOf(r: Row): AuditRowFields {
  return {
    id: r["id"] as string, pharmacyId: r["pharmacy_id"] as string, seq: r["seq"] as number, userId: r["user_id"] as string | null,
    action: r["action"] as string, entityType: r["entity_type"] as string | null, entityId: r["entity_id"] as string | null,
    outcome: r["outcome"] as "success", metadata: r["metadata"] as string | null, createdAt: r["created_at"] as number,
    createdBy: r["created_by"] as string | null, originDeviceId: r["origin_device_id"] as string | null,
    prevHmac: r["prev_hmac"] as string | null, hmacVersion: r["hmac_version"] as number,
  };
}

/** Independent check of ONE pharmacy's chain: seq is 1..n without gaps, prev_hmac links, every hmac is recomputed. */
function assertChain(rows: Row[]): void {
  const sign = createHmacSigner(KEY);
  let prev: string | null = null;
  let seq = 0;
  for (const r of rows) {
    seq += 1;
    assert.equal(r["seq"], seq, `seq at position ${seq}`);
    assert.equal(r["prev_hmac"], prev, `prev_hmac at seq ${seq}`);
    assert.equal(r["hmac"], sign(canonicalAuditText(fieldsOf(r))), `hmac at seq ${seq}`);
    prev = r["hmac"] as string;
  }
}

const actions = (rows: Row[]): string[] => rows.map((r) => String(r["action"]));

// ---- the checker itself must not be vacuous ----

test("the chain check really detects an edited, a removed and a reordered row", async () => {
  const { storage, pharmacyId, userId, events } = await openAll();
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 50_000 });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: true });
  const rows = events(pharmacyId);
  assert.equal(rows.length, 3);
  assertChain(rows); // the honest chain passes
  assert.throws(() => assertChain([{ ...rows[0]! }, { ...rows[1]!, action: "session.revoke" }, rows[2]!]), "edited row");
  assert.throws(() => assertChain([rows[0]!, rows[2]!]), "removed row");
  assert.throws(() => assertChain([rows[0]!, rows[2]!, rows[1]!]), "reordered rows");
  assert.throws(() => assertChain(rows.slice(1)), "first row removed");
});

// ---- every named method writes its event, and the chain holds across all of them ----

test("the whole life of a pharmacy: every named method writes its event, in order, in one unbroken chain", async () => {
  const { storage, pharmacyId, userId, clock, events, refusals } = await openAll({ access: false });

  await storage.installAccessControl(pharmacyId, catalog); // access.install
  clock.t += 10;
  const s1 = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 }); // session.create
  const s2 = await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 90_000 }); // session.create
  clock.t += 10;
  assert.equal(await storage.revokeSession(pharmacyId, s1), true); // session.revoke
  assert.equal(await storage.revokeSession(pharmacyId, s1), false); // already revoked: no event
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 1); // session.revoke_all (only s2 was open)
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 0); // nothing open: no event
  clock.t += 10;
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: false }); // login.failed
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: false }); // login.failed (what makes a lock)
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: true }); // login.succeeded
  await storage.replacePasswordHash(pharmacyId, userId, NEW_HASH); // password.replace
  await assert.rejects(storage.recordLoginAttempt({ pharmacyId, userId: "x".repeat(36), username: "ghost", succeeded: false })); // refusal, after rollback

  const rows = events(pharmacyId);
  assert.deepEqual(actions(rows), [
    "owner.setup", "access.install", "session.create", "session.create", "session.revoke", "session.revoke_all",
    "login.failed", "login.failed", "login.succeeded", "password.replace", "operation.failed",
  ]);
  assert.deepEqual(rows.map((r) => r["outcome"]), [
    "success", "success", "success", "success", "success", "success", "failure", "failure", "success", "success", "failure",
  ]);
  assertChain(rows);
  assert.equal(rows[0]!["prev_hmac"], null);
  assert.equal(refusals.length, 0); // every event could be written
  assert.ok(s2.length > 0);

  // every named action of audit-named.ts was written at least once: a new action cannot be added and forgotten here
  const written = new Set(actions(rows));
  for (const action of Object.values(NAMED_AUDIT_ACTIONS)) assert.ok(written.has(action), `no event was written for ${action}`);
});

test("each event names the right actor and record", async () => {
  const { storage, pharmacyId, userId, events } = await openAll({ access: false });
  await storage.installAccessControl(pharmacyId, catalog);
  const s = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 });
  await storage.revokeSession(pharmacyId, s);
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: true });
  await storage.replacePasswordHash(pharmacyId, userId, NEW_HASH);
  const by = Object.fromEntries(events(pharmacyId).map((r) => [String(r["action"]), r]));
  assert.equal(by["owner.setup"]!["entity_id"], userId);
  assert.equal(by["owner.setup"]!["user_id"], userId); // the new owner is the actor: nobody else exists yet
  assert.equal(by["access.install"]!["entity_id"], pharmacyId);
  assert.equal(by["access.install"]!["user_id"], null);
  assert.equal(by["session.create"]!["entity_id"], s);
  assert.equal(by["session.create"]!["user_id"], userId);
  assert.equal(by["session.revoke"]!["entity_id"], s);
  assert.equal(by["login.succeeded"]!["entity_id"], userId);
  assert.equal(by["password.replace"]!["entity_id"], userId);
  assert.equal(by["password.replace"]!["user_id"], userId);
  for (const r of Object.values(by)) assert.equal(r["pharmacy_id"], pharmacyId);
});

// ---- rollback together with the event ----

type Case = { name: string; run: (e: Awaited<ReturnType<typeof openAll>>) => Promise<unknown>; expectsRefusalReport?: boolean };

const CASES: Case[] = [
  { name: "installAccessControl", run: (e) => e.storage.installAccessControl(e.pharmacyId, catalog) },
  { name: "createSession", run: (e) => e.storage.createSession({ pharmacyId: e.pharmacyId, userId: e.userId, tokenHash: T3, expiresAt: 90_000 }) },
  { name: "revokeSession", run: async (e) => { await e.storage.revokeSession(e.pharmacyId, await openSessionId(e)); } },
  { name: "revokeUserSessions", run: (e) => e.storage.revokeUserSessions(e.pharmacyId, e.userId) },
  { name: "recordLoginAttempt (failed)", run: (e) => e.storage.recordLoginAttempt({ pharmacyId: e.pharmacyId, userId: e.userId, username: owner.username, succeeded: false }), expectsRefusalReport: true },
  { name: "recordLoginAttempt (succeeded)", run: (e) => e.storage.recordLoginAttempt({ pharmacyId: e.pharmacyId, userId: e.userId, username: owner.username, succeeded: true }), expectsRefusalReport: true },
  { name: "replacePasswordHash", run: (e) => e.storage.replacePasswordHash(e.pharmacyId, e.userId, NEW_HASH) },
];

async function openSessionId(e: Awaited<ReturnType<typeof openAll>>): Promise<string> {
  const row = e.db.prepare("SELECT id FROM user_sessions WHERE revoked_at IS NULL ORDER BY rowid LIMIT 1").get() as { id: string } | undefined;
  assert.ok(row, "the test needs an open session");
  return row.id;
}

for (const c of CASES) {
  for (const cause of ["auditInsert", "sign"] as const) {
    test(`rollback: ${c.name} leaves nothing behind when its event ${cause === "auditInsert" ? "cannot be written" : "cannot be signed"}, and works again after`, async () => {
      const e = await openAll({ access: false });
      await e.storage.installAccessControl(e.pharmacyId, catalog);
      await e.storage.createSession({ pharmacyId: e.pharmacyId, userId: e.userId, tokenHash: T1, expiresAt: 90_000 }); // an open session for revoke*
      const before = e.snapshot();
      const eventsBefore = e.events(e.pharmacyId).length;

      e.fail[cause] = true;
      await assert.rejects(c.run(e));
      e.fail[cause] = false;

      assert.equal(e.snapshot(), before, "every table is exactly as before the call");
      assert.equal(e.events(e.pharmacyId).length, eventsBefore, "no event was left behind");
      if (c.expectsRefusalReport && cause === "auditInsert") assert.ok(e.refusals.length >= 1); // the refusal could not be written either: reported, not hidden

      await c.run(e); // the storage still works, and the chain is whole around the failed attempt
      assert.ok(e.events(e.pharmacyId).length > eventsBefore);
      assertChain(e.events(e.pharmacyId));
    });
  }
}

test("rollback: setupFirstOwner leaves nothing behind when its event fails, and the setup can be retried", async () => {
  for (const cause of ["auditInsert", "sign"] as const) {
    const e = await openAll({ setup: false });
    const before = e.snapshot();
    e.fail[cause] = true;
    await assert.rejects(e.storage.setupFirstOwner({ pharmacy, owner, access: catalog }));
    e.fail[cause] = false;
    assert.equal(e.snapshot(), before, cause);
    assert.equal(await e.storage.hasAnyUser(), false, cause);
    const { pharmacyId } = await e.storage.setupFirstOwner({ pharmacy, owner, access: catalog });
    const rows = e.events(pharmacyId);
    assert.deepEqual(actions(rows), ["owner.setup"]);
    assertChain(rows);
  }
});

test("a call that is refused before it changes anything writes no success event", async () => {
  const e = await openAll();
  const before = e.events(e.pharmacyId).length;
  await assert.rejects(e.storage.setupFirstOwner({ pharmacy, owner })); // already set up
  await assert.rejects(e.storage.createSession({ pharmacyId: e.pharmacyId, userId: e.userId, tokenHash: T1, expiresAt: 1 })); // expired already
  await assert.rejects(e.storage.replacePasswordHash(e.pharmacyId, e.userId, "plain")); // not a password hash
  assert.equal(await e.storage.revokeSession(e.pharmacyId, "no-such-session"), false);
  assert.equal(await e.storage.revokeUserSessions(e.pharmacyId, e.userId), 0);
  const added = e.events(e.pharmacyId).slice(before);
  assert.ok(!added.some((r) => r["outcome"] === "success"), "no success event for a call that did nothing");
  assertChain(e.events(e.pharmacyId));
});

// ---- the chain across pharmacies and concurrency ----

test("each pharmacy has its own chain: seq starts at 1 and prev_hmac never crosses pharmacies", async () => {
  const { storage, pharmacyId, userId, events } = await openAll();
  const second = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await storage.installAccessControl(second, catalog);
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 });
  await storage.installAccessControl(second, catalog);
  const a = events(pharmacyId);
  const b = events(second);
  assert.deepEqual(actions(a), ["owner.setup", "session.create"]);
  assert.deepEqual(actions(b), ["access.install", "access.install"]);
  assertChain(a);
  assertChain(b);
  assert.equal(b[0]!["prev_hmac"], null);
  assert.notEqual(a[0]!["hmac"], b[0]!["hmac"]);
});

test("simultaneous named calls never share a seq, and the chain stays whole", async () => {
  const { storage, pharmacyId, userId, events } = await openAll();
  const base = { pharmacyId, userId, username: owner.username };
  await Promise.all([
    storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 }),
    storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 90_000 }),
    storage.recordLoginAttempt({ ...base, succeeded: false }),
    storage.recordLoginAttempt({ ...base, succeeded: true }),
    storage.installAccessControl(pharmacyId, catalog),
    storage.replacePasswordHash(pharmacyId, userId, NEW_HASH),
    storage.revokeUserSessions(pharmacyId, userId),
  ]);
  const rows = events(pharmacyId);
  assert.equal(rows.length, 8); // owner.setup + the seven calls (calls run in the order they were made, so both sessions were open)
  assert.ok(actions(rows).includes("session.revoke_all"));
  assert.equal(new Set(rows.map((r) => r["seq"])).size, rows.length);
  assertChain(rows);
});

// ---- no secret in any stored event ----

test("no password, hash, token, user name or key appears anywhere in the stored events", async () => {
  const { storage, db, pharmacyId, userId, events } = await openAll();
  const s = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 });
  await storage.revokeSession(pharmacyId, s);
  await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 90_000 });
  await storage.revokeUserSessions(pharmacyId, userId);
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: false });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: true });
  await storage.replacePasswordHash(pharmacyId, userId, NEW_HASH);
  await assert.rejects(storage.recordLoginAttempt({ pharmacyId, userId: "x".repeat(36), username: "ghost-user", succeeded: false }));
  const everything = JSON.stringify(db.prepare("SELECT * FROM audit_events").all());
  assert.ok(events(pharmacyId).length >= 8);
  for (const secret of [HASH, NEW_HASH, T1, T2, T3, KEY, owner.username, owner.display_name, "ghost-user", "argon2id", "disk full", "signer broke"]) {
    assert.ok(!everything.includes(secret), `a secret reached the audit events: ${secret.slice(0, 6)}...`);
  }
});

// ---- without a signer ----

test("without a signer nothing is written and every named method works as before", async () => {
  const { storage, db, pharmacyId, userId } = await openAll({ signed: false, access: false });
  await storage.installAccessControl(pharmacyId, catalog);
  const s = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 });
  assert.equal(await storage.revokeSession(pharmacyId, s), true);
  await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 90_000 });
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 1);
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: false });
  await storage.replacePasswordHash(pharmacyId, userId, NEW_HASH);
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c), 0);
});
