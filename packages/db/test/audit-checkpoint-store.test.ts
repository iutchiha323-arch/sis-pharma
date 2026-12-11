// Task 2.8.3.5. The checkpoint store the app builds on top of a store of named values (SecureStore on Android).
// Test only: the named-value store is an in-memory fake that accepts the same key characters as SecureStore.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { auditCheckpointKey, createKeyedCheckpointStore, openStorage, type NamedValueStore, type AuditSigner, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const SIGNER: AuditSigner = { version: 1, sign: createHmacSigner("0123456789abcdef".repeat(4)) };
const SECURE_STORE_KEY = /^[A-Za-z0-9._-]+$/; // what expo-secure-store accepts
const UUID = "00000000-03e8-79a7-b5c6-ad83af97a83f";

function fakeSecureStore() {
  const values = new Map<string, string>();
  const calls: string[] = [];
  const store: NamedValueStore = {
    get: async (key) => { calls.push(`get ${key}`); assert.match(key, SECURE_STORE_KEY); return values.get(key) ?? null; },
    set: async (key, value) => { calls.push(`set ${key}`); assert.match(key, SECURE_STORE_KEY); values.set(key, value); },
  };
  return { store, values, calls };
}

test("the key is `<prefix>.<pharmacy id>` and uses only characters SecureStore accepts", () => {
  assert.equal(auditCheckpointKey("auditcp.sis-pharma.db", UUID), `auditcp.sis-pharma.db.${UUID}`);
  assert.match(auditCheckpointKey("auditcp.sis-verify.db", UUID), SECURE_STORE_KEY);
});

test("a bad prefix or pharmacy id is refused with StorageError(invalid) and the message names no value", () => {
  const invalid = (e: unknown) => (e as { code?: string }).code === "invalid" && !String((e as Error).message).includes("SECRET");
  for (const bad of ["", "a b", "a/b", "SECRET\n", "x".repeat(101), "é"]) assert.throws(() => auditCheckpointKey(bad, UUID), invalid, `prefix ${JSON.stringify(bad)}`);
  for (const bad of ["", "a b", "a/b", "../SECRET", "x".repeat(65), "a.b", "é"]) assert.throws(() => auditCheckpointKey("auditcp.x", bad), invalid, `pharmacy ${JSON.stringify(bad)}`);
  assert.throws(() => createKeyedCheckpointStore("bad prefix", fakeSecureStore().store), invalid, "refused when the store is made");
});

test("get and set go to the named value of THAT pharmacy; pharmacies do not see each other; nothing stored reads as null", async () => {
  const { store, values } = fakeSecureStore();
  const cp = createKeyedCheckpointStore("auditcp.test.db", store);
  const other = "00000000-03e8-79a7-b5c6-ad83af97a840";
  assert.equal(await cp.get(UUID), null);
  await cp.set(UUID, `3:${"a1".repeat(32)}`);
  assert.equal(await cp.get(UUID), `3:${"a1".repeat(32)}`);
  assert.equal(await cp.get(other), null);
  assert.deepEqual([...values.keys()], [`auditcp.test.db.${UUID}`]);
  // a store that answers undefined (some platforms) is read as "nothing stored"
  const undef = createKeyedCheckpointStore("auditcp.test.db", { get: async () => undefined, set: async () => undefined });
  assert.equal(await undef.get(UUID), null);
});

test("a failing named-value store rejects the call, and a bad pharmacy id rejects instead of touching the store", async () => {
  const { store, calls } = fakeSecureStore();
  const broken = createKeyedCheckpointStore("auditcp.test.db", { get: async () => { throw new Error("keystore locked"); }, set: async () => { throw new Error("keystore full"); } });
  await assert.rejects(broken.get(UUID), /keystore locked/);
  await assert.rejects(broken.set(UUID, "x"), /keystore full/);
  const cp = createKeyedCheckpointStore("auditcp.test.db", store);
  await assert.rejects(cp.get("../x"), (e) => (e as { code?: string }).code === "invalid");
  await assert.rejects(cp.set("a b", "x"), (e) => (e as { code?: string }).code === "invalid");
  assert.deepEqual(calls, []);
});

test("end to end: openStorage with this store keeps the last row outside the database, and a cut end is found", async () => {
  const { store, values } = fakeSecureStore();
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage = await openStorage(driver, { now: () => 1_000, audit: SIGNER, auditCheckpoints: createKeyedCheckpointStore("auditcp.sis-verify.db", store) });
  const { pharmacyId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  const sys = { pharmacyId, system: true as const };
  for (let i = 0; i < 4; i++) await storage.transaction(sys, (tx) => tx.audit({ action: `test.n${i}` }));
  const stored = values.get(`auditcp.sis-verify.db.${pharmacyId}`);
  const top = db.prepare("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as { seq: number; hmac: string };
  assert.equal(stored, `${top.seq}:${top.hmac}`);
  const ok = await storage.verifyAuditChain(sys);
  assert.deepEqual([ok.ok, ok.checkpoint, ok.lastSeq, ok.lastHmac], [true, "match", top.seq, top.hmac]);

  for (const t of ["audit_events_no_delete", "audit_events_no_update"]) db.exec(`DROP TRIGGER IF EXISTS ${t}`);
  db.prepare("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?").run(pharmacyId, top.seq - 2);
  const cut = await storage.verifyAuditChain(sys);
  assert.deepEqual([cut.ok, cut.checkpoint, cut.issuesTotal], [false, "tail_missing", 0]);
});
