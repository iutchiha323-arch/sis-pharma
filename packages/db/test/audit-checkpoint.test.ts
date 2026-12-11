// Task 2.8.3.3. The checkpoint (last seq + hmac of the chain) kept OUTSIDE the database finds what the chain alone cannot:
// rows cut off its END, and a history replaced by rows that are validly signed. Test only: the store is an in-memory fake,
// tampering is done by hand on the raw database (append-only triggers dropped, like an attacker with the file).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  openStorage, formatAuditCheckpoint, parseAuditCheckpoint, compareAuditCheckpoint, AUDIT_CHECKPOINT_STATUSES,
  type AuditCheckpointStore, type AuditSigner, type SqlDriver, type StorageError,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { insertSignedAuditRow } from "./helpers/audit-rows.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const KEY = "0123456789abcdef".repeat(4);
const SIGNER: AuditSigner = { version: 1, sign: createHmacSigner(KEY) };
const H1 = "a1".repeat(32);
const H2 = "b2".repeat(32);

/** In-memory fake of the platform store. `fail` switches break it at any moment. */
function memoryStore() {
  const values = new Map<string, string>();
  const fail = { get: false, set: false };
  const writes: string[] = [];
  const store: AuditCheckpointStore = {
    get: async (id) => { if (fail.get) throw new Error("store down"); return values.get(id) ?? null; },
    set: async (id, v) => { if (fail.set) throw new Error("store full"); values.set(id, v); writes.push(v); },
  };
  return { store, values, fail, writes };
}

async function setup(withStore = true) {
  const mem = memoryStore();
  const inject = { inserts: 0, failOn: 0 }; // fail the Nth insert into audit_events (0: never)
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => {
      if (sql.startsWith("INSERT INTO audit_events") && (inject.inserts += 1) === inject.failOn) throw new Error("disk full");
      return { changes: Number(db.prepare(sql).run(...p).changes) };
    },
    close: async () => db.close(),
  };
  const failures: StorageError[] = [];
  const storage = await openStorage(driver, {
    now: () => 1_000, audit: SIGNER, ...(withStore ? { auditCheckpoints: mem.store } : {}), onAuditFailure: (e) => failures.push(e),
  });
  const { pharmacyId, userId: ownerId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  const sys = { pharmacyId, system: true as const };
  const events = async (n: number) => { for (let i = 0; i < n; i++) await storage.transaction(sys, (tx) => tx.audit({ action: `test.n${i}` })); };
  const last = () => db.prepare("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as { seq: number; hmac: string };
  const tamper = (sql: string) => { db.exec("DROP TRIGGER IF EXISTS audit_events_no_update; DROP TRIGGER IF EXISTS audit_events_no_delete;"); db.exec(sql); };
  const stored = (id = pharmacyId) => mem.values.get(id) ?? null;
  return { ...mem, inject, db, storage, pharmacyId, ownerId, sys, events, last, tamper, stored, failures };
}

test("pure: the stored text round-trips, anything else is refused, and the comparison has three outcomes", () => {
  assert.equal(formatAuditCheckpoint({ seq: 7, hmac: H1 }), `7:${H1}`);
  assert.deepEqual(parseAuditCheckpoint(`7:${H1}`), { seq: 7, hmac: H1 });
  for (const bad of [null, undefined, 7, "", "7", `0:${H1}`, `07:${H1}`, `-1:${H1}`, `7:${H1.toUpperCase()}`, `7:${H1.slice(1)}`, ` 7:${H1}`, `7:${H1}\n`, `7:${H1}:x`, `${"9".repeat(17)}:${H1}`]) {
    assert.equal(parseAuditCheckpoint(bad), null, String(bad));
  }
  for (const bad of [{ seq: 0, hmac: H1 }, { seq: 1.5, hmac: H1 }, { seq: 1, hmac: "xx" }, { seq: 1, hmac: H1.toUpperCase() }]) {
    assert.throws(() => formatAuditCheckpoint(bad), (e) => (e as { code?: string }).code === "invalid");
  }
  const cp = { seq: 5, hmac: H1 };
  assert.equal(compareAuditCheckpoint(cp, 5, H1), "match");
  assert.equal(compareAuditCheckpoint(cp, 9, H1), "match"); // a longer chain is normal
  assert.equal(compareAuditCheckpoint(cp, 4, null), "tail_missing");
  assert.equal(compareAuditCheckpoint(cp, 5, H2), "mismatch");
  assert.equal(compareAuditCheckpoint(cp, 9, null), "mismatch"); // the row at seq 5 is gone from the middle
  assert.deepEqual([...AUDIT_CHECKPOINT_STATUSES].sort(), ["created", "mismatch", "match", "none", "tail_missing", "unavailable", "unreadable"].sort());
});

test("every committed transaction that appended a row moves the checkpoint to the real last row", async () => {
  const { events, stored, last, storage, sys } = await setup();
  assert.equal(stored(), `${last().seq}:${last().hmac}`); // the first-run setup already wrote one
  await events(3);
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
  const r = await storage.verifyAuditChain(sys);
  assert.deepEqual([r.ok, r.checkpoint], [true, "match"]);
});

test("named methods and the recording of a refusal move it too; concurrent work ends on the real last row", async () => {
  const { storage, pharmacyId, sys, stored, last, db } = await setup();
  const user = await storage.transaction(sys, (tx) => tx.insert("users", { username: "cashier1", display_name: "c", password_hash: HASH }));
  await assert.rejects(storage.verifyAuditChain({ pharmacyId, userId: user })); // no role: refused, the refusal is recorded
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
  await Promise.all(Array.from({ length: 20 }, (_, i) => storage.transaction(sys, (tx) => tx.audit({ action: `test.c${i}` }))));
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
  assert.equal(Number((db.prepare("SELECT count(*) c FROM audit_events").get() as { c: number }).c), last().seq);
});

test("a rolled back transaction leaves no checkpoint of the event it lost", async () => {
  const { storage, sys, events, stored, last } = await setup();
  await events(2);
  const before = stored();
  await assert.rejects(storage.transaction(sys, async (tx) => {
    await tx.audit({ action: "test.lost" });
    throw new Error("boom");
  }));
  // The lost event is gone; what the checkpoint holds is a row that really exists (the failure event written after the rollback).
  assert.notEqual(stored(), null);
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
  assert.ok(Number(stored()!.split(":")[0]) >= Number(before!.split(":")[0]));
  assert.equal((await storage.verifyAuditChain(sys)).checkpoint, "match");
});

test("rows cut off the END are found: tail_missing, with a chain that is itself still intact", async () => {
  const { storage, sys, events, tamper, pharmacyId, last } = await setup();
  await events(6);
  const top = last().seq;
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${pharmacyId}' AND seq > ${top - 2}`);
  const r = await storage.verifyAuditChain(sys);
  assert.equal(r.issuesTotal, 0); // the chain alone cannot see it
  assert.equal(r.checkpoint, "tail_missing");
  assert.equal(r.ok, false);
  assert.equal(r.lastSeq, top - 2);
});

test("cut and grown again: the checkpoint stays as evidence, is not lowered, and a mismatch is reported", async () => {
  const { storage, sys, events, tamper, pharmacyId, last, stored, failures } = await setup();
  await events(6);
  const top = last().seq;
  const evidence = stored();
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${pharmacyId}' AND seq > ${top - 2}`);
  await events(1); // the new row has a seq below the checkpoint
  assert.equal(stored(), evidence);
  await events(4); // now the chain is longer than before, but its row at `top` is another one
  assert.ok(last().seq > top);
  assert.equal(stored(), evidence, "the checkpoint must not move over a history that disagrees with it");
  const r = await storage.verifyAuditChain(sys);
  assert.equal(r.issuesTotal, 0);
  assert.equal(r.checkpoint, "mismatch");
  assert.equal(r.ok, false);
  assert.ok(failures.some((f) => f.code === "rule" && f.message === "audit_checkpoint_mismatch"), "the writer told onAuditFailure");
});

test("a tail rewritten with VALID signatures (the key is known, the store is not) still ends in mismatch", async () => {
  const { storage, sys, events, tamper, pharmacyId, last, db } = await setup();
  await events(5);
  const top = last().seq;
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${pharmacyId}' AND seq > ${top - 2}`);
  insertSignedAuditRow(db, SIGNER, pharmacyId, { action: "test.forged1" });
  insertSignedAuditRow(db, SIGNER, pharmacyId, { action: "test.forged2" });
  assert.equal(last().seq, top);
  const r = await storage.verifyAuditChain(sys);
  assert.equal(r.issuesTotal, 0, "every signature and link is right");
  assert.equal(r.checkpoint, "mismatch");
  assert.equal(r.ok, false);
});

test("no checkpoint yet: none, then created on an intact chain, then match; a broken chain is never blessed", async () => {
  const { storage, sys, events, values, stored, last } = await setup();
  await events(3);
  values.clear(); // a store that was emptied, or an app updated from before 2.8.3.3
  const first = await storage.verifyAuditChain(sys);
  assert.deepEqual([first.ok, first.checkpoint], [true, "created"]);
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
  assert.equal((await storage.verifyAuditChain(sys)).checkpoint, "match");

  const other = await setup();
  await other.events(3);
  other.values.clear();
  other.tamper(`UPDATE audit_events SET action = 'x.forged' WHERE pharmacy_id = '${other.pharmacyId}' AND seq = 2`);
  const bad = await other.storage.verifyAuditChain(other.sys);
  assert.deepEqual([bad.ok, bad.checkpoint], [false, "none"]);
  assert.equal(other.stored(), null);
});

test("a damaged stored value is reported, never repaired by later writes; a failing store is reported too", async () => {
  const { storage, sys, events, values, pharmacyId, fail, stored } = await setup();
  await events(2);
  values.set(pharmacyId, "garbage");
  const damaged = await storage.verifyAuditChain(sys);
  assert.deepEqual([damaged.ok, damaged.checkpoint], [false, "unreadable"]);
  await events(2);
  assert.equal(stored(), "garbage", "writing a fresh checkpoint over damage would hide a deletion");
  assert.equal((await storage.verifyAuditChain(sys)).checkpoint, "unreadable");

  values.delete(pharmacyId);
  fail.get = true;
  const down = await storage.verifyAuditChain(sys);
  assert.deepEqual([down.ok, down.checkpoint], [false, "unreadable"]);
  assert.equal(down.issuesTotal, 0);
});

test("a store that fails to WRITE never breaks the operation; onAuditFailure is told; the old checkpoint stays valid", async () => {
  const { storage, sys, events, fail, failures, stored, last } = await setup();
  await events(2);
  const good = stored();
  fail.set = true;
  await events(2); // must not throw
  assert.ok(failures.length >= 2);
  assert.ok(failures.every((f) => !/store full/.test(f.message)), "no message from the store is passed on");
  assert.equal(stored(), good);
  const r = await storage.verifyAuditChain(sys);
  assert.deepEqual([r.ok, r.checkpoint], [true, "match"]);
  fail.set = false;
  await events(1);
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
});

test("checkpoints are per pharmacy: cutting one chain does not touch or accuse the other", async () => {
  const { storage, sys, events, tamper, stored } = await setup();
  await events(3);
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  const otherScope = { pharmacyId: other, system: true as const };
  for (let i = 0; i < 4; i++) await storage.transaction(otherScope, (tx) => tx.audit({ action: `test.o${i}` }));
  assert.notEqual(stored(other), null);
  assert.notEqual(stored(other), stored());
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${other}' AND seq > 2`);
  assert.equal((await storage.verifyAuditChain(sys)).checkpoint, "match");
  assert.equal((await storage.verifyAuditChain(otherScope)).checkpoint, "tail_missing");
});

test("without a store: unavailable, ok follows the chain only, and nothing is written anywhere", async () => {
  const { storage, sys, events, writes, tamper, pharmacyId, last } = await setup(false);
  await events(4);
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${pharmacyId}' AND seq > ${last().seq - 2}`);
  const r = await storage.verifyAuditChain(sys);
  assert.deepEqual([r.ok, r.checkpoint], [true, "unavailable"]); // the limit that a store removes
  assert.equal(writes.length, 0);
});

test("a store without get and set is refused when the storage opens", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); }, all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }), close: async () => db.close(),
  };
  await assert.rejects(openStorage(driver, { audit: SIGNER, auditCheckpoints: {} as unknown as AuditCheckpointStore }), (e) => (e as { code?: string }).code === "invalid");
});

test("what is stored holds only the seq and the hmac of the last row", async () => {
  const { storage, sys, events, writes, values } = await setup();
  await storage.transaction(sys, (tx) => tx.audit({ action: "test.secret", metadata: { note: "SECRET-NOTE" } }));
  await events(1);
  for (const v of [...writes, ...values.values()]) assert.match(v, /^[1-9][0-9]*:[0-9a-f]{64}$/);
  assert.ok(!JSON.stringify(await storage.verifyAuditChain(sys)).includes("SECRET-NOTE"));
});

test("a rolled back event whose refusal could not be recorded leaves nothing behind for the next commit to publish", async () => {
  const { storage, sys, events, stored, inject, last } = await setup();
  await events(2);
  const before = stored();
  inject.inserts = 0;
  inject.failOn = 2; // the 1st insert is the event of the transaction, the 2nd is the recording of its refusal
  await assert.rejects(storage.transaction(sys, async (tx) => { await tx.audit({ action: "test.lost" }); throw new Error("boom"); }));
  assert.equal(stored(), before);
  await storage.transaction(sys, (tx) => tx.insert("categories", { name: "no audit event here" })); // commits, appends nothing
  assert.equal(stored(), before, "a checkpoint of a row that was rolled back would be an alarm about nothing");
  assert.equal(stored(), `${last().seq}:${last().hmac}`);
  assert.equal((await storage.verifyAuditChain(sys)).checkpoint, "match");
});
