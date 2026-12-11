// Task 2.8.2.6.4. The storage layer and the database triggers of 0004 work together:
// the trigger messages become StorageError("rule"), every writer of audit rows (tx.audit, the named methods, the
// recording of refusals) passes the triggers, and concurrent transactions never break the chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openStorage, toStorageError, type AuditSigner, type SqlDriver, type StorageError } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const NEW_HASH = "$argon2id$v=19$m=19456,t=2,p=1$BAQEBAQEBAQEBAQEBAQEBA$BQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQU";
const T1 = "a".repeat(64);
const T2 = "b".repeat(64);
const signer: AuditSigner = { version: 1, sign: createHmacSigner("0123456789abcdef".repeat(4)) };
const owner = { username: "ahmed", display_name: "A", password_hash: HASH };
const pharmacy = { name: "P", currency_code: "YER" };
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const rule = (message: string) => (e: unknown) =>
  (e as StorageError).code === "rule" && (e as StorageError).message === message;

// Positions of the values in the INSERT of tx.audit(): id, pharmacy_id, seq, ..., prev_hmac (12), hmac (13), hmac_version (14).
const SEQ = 2;
const HMAC = 13;
type Row = Record<string, string | number | null>;

function nodeDriver(db: DatabaseSync, tamper: { next: ((p: (string | number | null)[]) => void) | null }): SqlDriver {
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => {
      const params = [...p] as (string | number | null)[];
      if (tamper.next && sql.startsWith("INSERT INTO audit_events")) {
        const change = tamper.next;
        tamper.next = null; // one shot: the recording of the refusal that follows is honest
        change(params);
      }
      return { changes: Number(db.prepare(sql).run(...params).changes) };
    },
    close: async () => db.close(),
  };
}

async function open() {
  const db = new DatabaseSync(":memory:");
  const tamper: { next: ((p: (string | number | null)[]) => void) | null } = { next: null };
  const failures: StorageError[] = [];
  const storage = await openStorage(nodeDriver(db, tamper), { now: () => 1_000, audit: signer, onAuditFailure: (e) => { failures.push(e); } });
  const ids = await storage.setupFirstOwner({ pharmacy, owner });
  const rows = (): Row[] => db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(ids.pharmacyId) as Row[];
  return { db, storage, tamper, failures, rows, ...ids, system: { pharmacyId: ids.pharmacyId, system: true as const } };
}

/** The chain as the database sees it: seq is 1..n and every prev_hmac is the previous hmac. */
function assertLinked(rows: Row[]): void {
  let prev: string | null = null;
  rows.forEach((r, i) => {
    assert.equal(r["seq"], i + 1, `seq at position ${i + 1}`);
    assert.equal(r["prev_hmac"], prev, `prev_hmac at seq ${i + 1}`);
    prev = r["hmac"] as string;
  });
}

test("both trigger messages become StorageError(rule) with the rule name only", () => {
  for (const name of ["audit_unsigned", "audit_chain_broken"]) {
    const e = toStorageError(new Error(`${name}`));
    assert.equal(e.code, "rule");
    assert.equal(e.message, name);
  }
  assert.equal(toStorageError(new Error("something else")).code, "unknown");
});

test("tx.audit: a seq that does not continue the chain is refused by the database, as a rule error, and rolls back", async () => {
  const { storage, tamper, rows, failures, system } = await open();
  await storage.transaction(system, (tx) => tx.audit({ action: "test.first" }));
  tamper.next = (p) => { p[SEQ] = 99; };
  await assert.rejects(
    storage.transaction(system, async (tx) => {
      await tx.insert("settings", { key: "k", value: "v" });
      await tx.audit({ action: "test.lost" });
    }),
    rule("audit_chain_broken"),
  );
  assert.equal(await storage.read(system, async (r) => (await r.list("settings")).length), 0); // the whole unit rolled back
  const all = rows();
  assert.deepEqual(all.map((r) => r["action"]), ["owner.setup", "test.first", "operation.failed"]); // the refusal is recorded, honestly
  assertLinked(all);
  assert.equal(failures.length, 0);
});

test("tx.audit: an unsigned row is refused by the database, as a rule error", async () => {
  const { storage, tamper, rows, system } = await open();
  tamper.next = (p) => { p[HMAC] = null; };
  await assert.rejects(storage.transaction(system, (tx) => tx.audit({ action: "test.x" })), rule("audit_unsigned"));
  assert.deepEqual(rows().map((r) => r["action"]), ["owner.setup", "operation.failed"]);
  assertLinked(rows());
});

test("a named method whose event is refused by the database is rolled back with it", async () => {
  const { storage, tamper, rows, db, pharmacyId, userId } = await open();
  tamper.next = (p) => { p[SEQ] = 50; };
  await assert.rejects(storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 }), rule("audit_chain_broken"));
  assert.equal(Number(db.prepare("SELECT count(*) c FROM user_sessions").get()!["c"]), 0);
  assert.deepEqual(rows().map((r) => r["action"]), ["owner.setup"]); // nothing was written, the chain is untouched
  await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 }); // and it works again right after
  assertLinked(rows());
});

test("tx.audit, every named method and the recording of a refusal all pass the triggers in one chain", async () => {
  const { storage, rows, pharmacyId, userId, system } = await open();
  await storage.transaction(system, (tx) => tx.audit({ action: "test.plain" }));
  const s1 = await storage.createSession({ pharmacyId, userId, tokenHash: T1, expiresAt: 90_000 });
  await storage.createSession({ pharmacyId, userId, tokenHash: T2, expiresAt: 90_000 });
  assert.equal(await storage.revokeSession(pharmacyId, s1), true);
  assert.equal(await storage.revokeUserSessions(pharmacyId, userId), 1);
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: false });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: owner.username, succeeded: true });
  await storage.replacePasswordHash(pharmacyId, userId, NEW_HASH);
  await assert.rejects(storage.transaction({ pharmacyId, userId }, (tx) => tx.insert("settings", { key: "k", value: "v" })), code("forbidden")); // denied
  await assert.rejects(storage.transaction(system, async (tx) => { await tx.insert("settings", { key: "a", value: "1" }); await tx.insert("settings", { key: "a", value: "2" }); })); // failure
  const all = rows();
  assert.deepEqual(all.map((r) => r["action"]), [
    "owner.setup", "test.plain", "session.create", "session.create", "session.revoke", "session.revoke_all",
    "login.failed", "login.succeeded", "password.replace", "access.denied", "operation.failed",
  ]);
  assertLinked(all);
});

test("a second pharmacy has its own chain, which starts at 1 with prev_hmac NULL", async () => {
  const { storage, db, pharmacyId } = await open();
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await storage.transaction({ pharmacyId: other, system: true }, (tx) => tx.audit({ action: "test.other" }));
  const q = db.prepare("SELECT seq, prev_hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(other) as Row[];
  assert.deepEqual(q.map((r) => [r["seq"], r["prev_hmac"]]), [[1, null]]);
  assert.notEqual(other, pharmacyId);
});

test("concurrent transactions of one storage do not break the chain", async () => {
  const { storage, rows, system } = await open();
  await Promise.all(Array.from({ length: 25 }, (_, i) => storage.transaction(system, (tx) => tx.audit({ action: `test.n${i}` }))));
  const all = rows();
  assert.equal(all.length, 26);
  assertLinked(all);
});

test("two connections to the same database file: whatever is written stays one unbroken chain", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sis-chain-"));
  const path = join(dir, "t.db");
  const noTamper = { next: null };
  try {
    const first = await openStorage(nodeDriver(new DatabaseSync(path), noTamper), { audit: signer });
    const { pharmacyId } = await first.setupFirstOwner({ pharmacy, owner });
    const second = await openStorage(nodeDriver(new DatabaseSync(path), noTamper), { audit: signer });
    const scope = { pharmacyId, system: true as const };
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, (_, i) => (i % 2 === 0 ? first : second).transaction(scope, (tx) => tx.audit({ action: `test.c${i}` }))),
    );
    for (const r of results) if (r.status === "rejected") assert.equal((r.reason as StorageError).code, "busy"); // a locked file is fine, a broken chain is not
    const written = results.filter((r) => r.status === "fulfilled").length;
    assert.ok(written >= 1);
    const check = new DatabaseSync(path);
    const all = check.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as Row[];
    check.close();
    assert.equal(all.length, 1 + written);
    assertLinked(all);
    await first.close();
    await second.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
