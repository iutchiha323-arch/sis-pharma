// Task 2.8.3.2. storage.verifyAuditChain(scope): reads the audit chain of ONE pharmacy in batches, needs `audit.view`,
// checks rows of older key versions, and reports a summary and the first finding. Test only: the chain is built by the
// real storage (tx.audit) or by the test helper, and tampering is done by hand on the raw database.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type AuditSigner, type SqlDriver, type Storage, type StorageOptions } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { insertSignedAuditRow } from "./helpers/audit-rows.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const KEY1 = "0123456789abcdef".repeat(4);
const KEY2 = "fedcba9876543210".repeat(4);
const mk = (version: number, key: string): AuditSigner => ({ version, sign: createHmacSigner(key) });
const S1 = mk(1, KEY1);
const S2 = mk(2, KEY2);
const forbidden = (permission: string) => (e: unknown) =>
  (e as { code?: string }).code === "forbidden" && (e as { permission?: string }).permission === permission;
const invalid = (e: unknown) => (e as { code?: string }).code === "invalid";

async function setup(options: StorageOptions = { audit: S1 }, prepare?: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(":memory:");
  const selects: number[] = []; // rows returned by every query on audit_events
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => {
      const rows = db.prepare(sql).all(...p).map((r) => ({ ...r }));
      if (/FROM "audit_events"/.test(sql)) selects.push(rows.length);
      return rows;
    },
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage: Storage = await openStorage(driver, { now: () => 1_000, ...options });
  const { pharmacyId, userId: ownerId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  prepare?.(db);
  const sys = { pharmacyId, system: true as const };
  const addUser = (username: string, role?: string) => storage.transaction(sys, async (tx) => {
    const id = await tx.insert("users", { username, display_name: username, password_hash: HASH });
    if (role) await tx.insert("user_roles", { user_id: id, role_id: String((await tx.list("roles", { where: { name: role } }))[0]!["id"]) });
    return id;
  });
  const events = async (n: number) => { for (let i = 0; i < n; i++) await storage.transaction(sys, (tx) => tx.audit({ action: `test.n${i}` })); };
  const count = () => Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c);
  /** Tampering by hand: the append-only triggers are dropped on this connection, as an attacker with file access would. */
  const tamper = (sql: string) => { db.exec("DROP TRIGGER IF EXISTS audit_events_no_update; DROP TRIGGER IF EXISTS audit_events_no_delete;"); db.exec(sql); };
  return { db, storage, pharmacyId, ownerId, sys, addUser, events, count, tamper, selects };
}

test("an honest chain: ok, counts, and the last seq and hmac for the checkpoint of 2.8.3.3", async () => {
  const { storage, sys, events, count, db, pharmacyId } = await setup();
  await events(5);
  const r = await storage.verifyAuditChain(sys);
  const last = db.prepare("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as { seq: number; hmac: string };
  assert.equal(r.ok, true);
  assert.equal(r.checked, count());
  assert.equal(r.signed, count());
  assert.equal(r.unsigned, 0);
  assert.equal(r.issuesTotal, 0);
  assert.equal(r.firstIssue, null);
  assert.deepEqual(r.issues, []);
  assert.equal(r.lastSeq, last.seq);
  assert.equal(r.lastHmac, last.hmac);
});

test("an empty log is ok, with nothing checked", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); }, all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }), close: async () => db.close(),
  };
  const storage = await openStorage(driver, { audit: S1 });
  const pharmacyId = await storage.createPharmacy({ name: "P", currency_code: "YER" });
  const r = await storage.verifyAuditChain({ pharmacyId, system: true });
  assert.deepEqual(r, { ok: true, checkpoint: "unavailable", checked: 0, signed: 0, unsigned: 0, issuesTotal: 0, firstIssue: null, issues: [], lastSeq: 0, lastHmac: null });
});

test("batches: any batch size gives the same answer, and no query returns more rows than the batch", async () => {
  const { storage, sys, events, count, selects } = await setup();
  await events(10);
  const whole = await storage.verifyAuditChain(sys);
  for (const batchSize of [1, 3, 4, count(), 1000]) {
    selects.length = 0;
    assert.deepEqual(await storage.verifyAuditChain(sys, { batchSize }), whole, `batchSize ${batchSize}`);
    assert.ok(selects.every((n) => n <= batchSize), `no query above ${batchSize}`);
    assert.ok(selects.length >= Math.ceil(count() / batchSize), "the log was read in pieces");
  }
});

test("tampering is found whichever batch it is in, with the position of the FIRST finding", async () => {
  const { storage, sys, events, tamper, db, pharmacyId } = await setup();
  await events(8);
  const seqs = (db.prepare("SELECT seq FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as { seq: number }[]).map((x) => x.seq);
  const victim = seqs[5]!; // not in the first batch of 3
  tamper(`UPDATE audit_events SET action = 'x.forged' WHERE pharmacy_id = '${pharmacyId}' AND seq = ${victim}`);
  for (const batchSize of [2, 3, 1000]) {
    const r = await storage.verifyAuditChain(sys, { batchSize });
    assert.equal(r.ok, false);
    assert.deepEqual(r.firstIssue && { code: r.firstIssue.code, seq: r.firstIssue.seq }, { code: "hmac_invalid", seq: victim }, `batchSize ${batchSize}`);
    assert.equal(r.issuesTotal, 1, "one change gives one finding, also across a batch boundary");
  }
});

test("a row deleted from the middle: seq_gap and prev_hmac_mismatch, found across batches", async () => {
  const { storage, sys, events, tamper, db, pharmacyId } = await setup();
  await events(8);
  const seqs = (db.prepare("SELECT seq FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as { seq: number }[]).map((x) => x.seq);
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${pharmacyId}' AND seq = ${seqs[4]}`);
  const r = await storage.verifyAuditChain(sys, { batchSize: 3 });
  assert.equal(r.ok, false);
  assert.equal(r.firstIssue?.code, "seq_gap");
  assert.equal(r.firstIssue?.seq, seqs[5]);
  assert.ok(r.issues.some((i) => i.code === "prev_hmac_mismatch"));
});

test("maxIssues caps the list but not the total", async () => {
  const { storage, sys, events, tamper, pharmacyId } = await setup();
  await events(6);
  tamper(`UPDATE audit_events SET outcome = 'failure' WHERE pharmacy_id = '${pharmacyId}'`);
  const r = await storage.verifyAuditChain(sys, { maxIssues: 2, batchSize: 2 });
  assert.equal(r.issues.length, 2);
  assert.ok(r.issuesTotal > 2);
  assert.deepEqual(r.firstIssue, r.issues[0]);
});

test("permission: audit.view is needed; the refusal is recorded as denied; a system scope and the owner may check", async () => {
  const { storage, pharmacyId, ownerId, sys, addUser, db } = await setup();
  const cashier = await addUser("cashier1", "cashier");
  const before = Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c);
  await assert.rejects(storage.verifyAuditChain({ pharmacyId, userId: cashier }), forbidden("audit.view"));
  const denied = db.prepare("SELECT action, outcome FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as { action: string; outcome: string };
  assert.deepEqual({ ...denied }, { action: "audit.verify", outcome: "denied" });
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c), before + 1);
  await assert.rejects(storage.verifyAuditChain({ pharmacyId }), (e) => (e as { code?: string }).code === "forbidden"); // no user, no system
  assert.equal((await storage.verifyAuditChain({ pharmacyId, userId: ownerId })).ok, true);
  assert.equal((await storage.verifyAuditChain(sys)).ok, true);
});

test("another pharmacy's chain is neither read nor affected", async () => {
  const { storage, sys, db, events, tamper, pharmacyId } = await setup();
  await events(3);
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  const otherScope = { pharmacyId: other, system: true as const };
  await storage.transaction(otherScope, (tx) => tx.audit({ action: "test.other" }));
  await storage.transaction(otherScope, (tx) => tx.audit({ action: "test.other2" }));
  tamper(`UPDATE audit_events SET action = 'x.forged' WHERE pharmacy_id = '${other}' AND seq = 1`);
  assert.equal((await storage.verifyAuditChain(sys)).ok, true);
  const bad = await storage.verifyAuditChain(otherScope);
  assert.equal(bad.checked, 2);
  assert.equal(bad.firstIssue?.code, "hmac_invalid");
  assert.ok(Number((db.prepare("SELECT count(*) AS c FROM audit_events WHERE pharmacy_id = ?").get(pharmacyId) as { c: number }).c) > 3);
});

test("key versions: old rows need their verifier; without it they are reported, not guessed", async () => {
  // rows 1.. signed by version 1 (as written before a key rotation), then the app runs with version 2 and writes more
  const { storage, sys, db, events } = await setup({ audit: S2, auditVerifiers: [S1] });
  await events(2); // version 2
  const v2 = Number((db.prepare("SELECT count(*) AS c FROM audit_events WHERE hmac_version = 2").get() as { c: number }).c);
  assert.ok(v2 >= 3);
  const ok = await storage.verifyAuditChain(sys);
  assert.equal(ok.ok, true);

  const raw = await setup({ audit: S1 });
  await raw.events(3); // version 1 rows
  insertSignedAuditRow(raw.db, S2, raw.pharmacyId, { action: "test.v2" }); // a row of version 2 continues the same chain
  insertSignedAuditRow(raw.db, S2, raw.pharmacyId, { action: "test.v2b" });
  const withoutV2 = await raw.storage.verifyAuditChain(raw.sys); // storage knows only version 1
  assert.equal(withoutV2.ok, false);
  assert.deepEqual([...new Set(withoutV2.issues.map((i) => i.code))], ["unknown_key_version"]);
  assert.equal(withoutV2.issuesTotal, 2);

  // the same database, a storage that knows both versions
  const both = await openStorage({
    exec: async (sql) => { raw.db.exec(sql); }, all: async (sql, p = []) => raw.db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(raw.db.prepare(sql).run(...p).changes) }), close: async () => undefined,
  }, { audit: S2, auditVerifiers: [S1] });
  const all = await both.verifyAuditChain({ pharmacyId: raw.pharmacyId, system: true });
  assert.equal(all.ok, true);
  assert.equal(all.checked, all.signed);
});

test("a verify-only storage (no current signer, only verifiers) can check but cannot write events", async () => {
  const { db, pharmacyId, events } = await setup();
  await events(2);
  const verifyOnly = await openStorage({
    exec: async (sql) => { db.exec(sql); }, all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }), close: async () => undefined,
  }, { auditVerifiers: [S1] });
  assert.equal((await verifyOnly.verifyAuditChain({ pharmacyId, system: true })).ok, true);
  await assert.rejects(verifyOnly.transaction({ pharmacyId, system: true }, (tx) => tx.audit({ action: "test.x" })), invalid);
});

test("wrong arguments are errors: no signer, a bad option, two signers of one version", async () => {
  const { storage, sys } = await setup();
  for (const bad of [0, 1001, 1.5, -1, Number.NaN]) await assert.rejects(storage.verifyAuditChain(sys, { batchSize: bad }), invalid, `batchSize ${bad}`);
  for (const bad of [0, -3, 2.5]) await assert.rejects(storage.verifyAuditChain(sys, { maxIssues: bad }), invalid, `maxIssues ${bad}`);

  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); }, all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }), close: async () => db.close(),
  };
  const none = await openStorage(driver);
  const pharmacyId = await none.createPharmacy({ name: "P", currency_code: "YER" });
  await assert.rejects(none.verifyAuditChain({ pharmacyId, system: true }), invalid);
  await assert.rejects(openStorage(driver, { audit: S1, auditVerifiers: [mk(1, KEY2)] }), invalid);
  await assert.rejects(openStorage(driver, { auditVerifiers: [S2, mk(2, KEY1)] }), invalid);
});

test("the result never contains a field value, a message or a key", async () => {
  const { storage, sys, tamper, pharmacyId } = await setup();
  await storage.transaction(sys, (tx) => tx.audit({ action: "test.secret", entityType: "thing", entityId: "id-12345", metadata: { note: "SECRET-NOTE" } }));
  tamper(`UPDATE audit_events SET metadata = '{"note":"CHANGED"}' WHERE pharmacy_id = '${pharmacyId}' AND action = 'test.secret'`);
  const r = await storage.verifyAuditChain(sys);
  assert.equal(r.ok, false);
  const text = JSON.stringify(r);
  for (const leak of ["SECRET-NOTE", "CHANGED", "test.secret", "id-12345", KEY1]) assert.ok(!text.includes(leak), `leaked ${leak}`);
});

test("KNOWN LIMIT without a checkpoint store: rows deleted from the END leave a chain that still verifies; only lastSeq is lower (see audit-checkpoint.test.ts)", async () => {
  const { storage, sys, events, tamper, pharmacyId } = await setup();
  await events(6);
  const full = await storage.verifyAuditChain(sys);
  tamper(`DELETE FROM audit_events WHERE pharmacy_id = '${pharmacyId}' AND seq > ${full.lastSeq - 2}`);
  const cut = await storage.verifyAuditChain(sys);
  assert.equal(cut.ok, true); // the gap that a checkpoint store (task 2.8.3.3) closes; without one, `checkpoint` says "unavailable"
  assert.equal(cut.checkpoint, "unavailable");
  assert.equal(cut.lastSeq, full.lastSeq - 2);
});
