import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  openStorage, loadAuditKey, hasSignedAuditRows, AuditKeyError, canonicalAuditText,
  type SqlDriver, type AuditSigner, type AuditRowFields, type KeyStore,
} from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";
import { insertLegacyAuditRow } from "./helpers/audit-rows.ts";

const HEX64 = /^[0-9a-f]{64}$/;
const code = (c: string) => (e: unknown) => e instanceof AuditKeyError && e.code === c;

function driverOf(db: DatabaseSync, closes = true): SqlDriver {
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => { if (closes) db.close(); },
  };
}

function memoryKeyStore(initial: string | null = null) {
  const state = { value: initial, sets: 0 };
  const store: KeyStore = {
    get: async () => state.value,
    set: async (k) => { state.sets += 1; state.value = k; },
  };
  return { store, state };
}

const randomBytes = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

test("no key yet and no signed rows: a key is created once, stored, and returned again", async () => {
  const db = new DatabaseSync(":memory:");
  const { store, state } = memoryKeyStore();
  const key = await loadAuditKey({ driver: driverOf(db), keyStore: store, randomBytes });
  assert.match(key, HEX64);
  assert.equal(state.value, key);
  assert.equal(state.sets, 1);
  assert.equal(await loadAuditKey({ driver: driverOf(db), keyStore: store, randomBytes }), key);
  assert.equal(state.sets, 1);
});

test("an existing valid key is returned and never replaced", async () => {
  const db = new DatabaseSync(":memory:");
  const existing = "ab".repeat(32);
  const { store, state } = memoryKeyStore(existing);
  assert.equal(await loadAuditKey({ driver: driverOf(db), keyStore: store, randomBytes }), existing);
  assert.equal(state.sets, 0);
});

test("a stored key in the wrong format is refused and left alone", async () => {
  for (const bad of ["", "short", "AB".repeat(32), "0".repeat(64), "g".repeat(64), "ab".repeat(33)]) {
    const db = new DatabaseSync(":memory:");
    const { store, state } = memoryKeyStore(bad);
    await assert.rejects(loadAuditKey({ driver: driverOf(db), keyStore: store, randomBytes }), code("key_invalid"));
    assert.equal(state.value, bad);
    assert.equal(state.sets, 0);
  }
});

test("a randomness source that gives zeros or the wrong length is refused and nothing is stored", async () => {
  for (const source of [(n: number) => new Uint8Array(n), () => new Uint8Array(16), () => new Uint8Array(33).fill(7)]) {
    const db = new DatabaseSync(":memory:");
    const { store, state } = memoryKeyStore();
    await assert.rejects(loadAuditKey({ driver: driverOf(db), keyStore: store, randomBytes: source }), code("key_invalid"));
    assert.equal(state.value, null);
  }
});

test("key lost but signed rows exist: refused, no new key is created", async () => {
  const db = new DatabaseSync(":memory:");
  const key = "12".repeat(32);
  const signer: AuditSigner = { version: 1, sign: createHmacSigner(key) };
  const storage = await openStorage(driverOf(db, false), { audit: signer });
  const pharmacyId = await storage.createPharmacy({ name: "P", currency_code: "YER" });
  await storage.transaction({ pharmacyId, system: true }, (tx) => tx.audit({ action: "test.event" }));
  assert.equal(await hasSignedAuditRows(driverOf(db, false)), true);
  const { store, state } = memoryKeyStore();
  await assert.rejects(loadAuditKey({ driver: driverOf(db, false), keyStore: store, randomBytes }), code("key_missing"));
  assert.equal(state.value, null);
  assert.equal(state.sets, 0);
});

test("only old unsigned rows exist: a key can be created", async () => {
  const db = new DatabaseSync(":memory:");
  const storage = await openStorage(driverOf(db, false));
  const pharmacyId = await storage.createPharmacy({ name: "P", currency_code: "YER" });
  db.exec("DROP TRIGGER IF EXISTS audit_events_require_signature; DROP TRIGGER IF EXISTS audit_events_require_chain;");
  insertLegacyAuditRow(db, pharmacyId);
  assert.equal(await hasSignedAuditRows(driverOf(db, false)), false);
  const { store } = memoryKeyStore();
  assert.match(await loadAuditKey({ driver: driverOf(db, false), keyStore: store, randomBytes }), HEX64);
});

test("hasSignedAuditRows is false on a database with no audit table or no hmac column", async () => {
  const empty = new DatabaseSync(":memory:");
  assert.equal(await hasSignedAuditRows(driverOf(empty, false)), false);
  const old = new DatabaseSync(":memory:");
  old.exec("CREATE TABLE audit_events (id TEXT PRIMARY KEY, action TEXT); INSERT INTO audit_events VALUES ('a', 'old');");
  assert.equal(await hasSignedAuditRows(driverOf(old, false)), false);
});

test("two calls at the same moment create exactly one key", async () => {
  const db = new DatabaseSync(":memory:");
  const state = { value: null as string | null, sets: 0 };
  const slow: KeyStore = {
    get: async () => { await new Promise((r) => setTimeout(r, 5)); return state.value; },
    set: async (k) => { await new Promise((r) => setTimeout(r, 5)); state.sets += 1; state.value = k; },
  };
  const o = { driver: driverOf(db, false), keyStore: slow, randomBytes };
  const keys = await Promise.all([loadAuditKey(o), loadAuditKey(o), loadAuditKey(o)]);
  assert.equal(state.sets, 1);
  assert.equal(new Set(keys).size, 1);
  assert.equal(keys[0], state.value);
});

test("a key store that fails, or does not keep what it was given, is an error and a later call can still succeed", async () => {
  const db = new DatabaseSync(":memory:");
  const failing: KeyStore = { get: async () => null, set: async () => { throw new Error("keystore down"); } };
  await assert.rejects(loadAuditKey({ driver: driverOf(db, false), keyStore: failing, randomBytes }), /keystore down/);
  const forgetful: KeyStore = { get: async () => null, set: async () => undefined };
  await assert.rejects(loadAuditKey({ driver: driverOf(db, false), keyStore: forgetful, randomBytes }), code("key_invalid"));
  const { store } = memoryKeyStore();
  assert.match(await loadAuditKey({ driver: driverOf(db, false), keyStore: store, randomBytes }), HEX64);
});

test("error messages never contain the key", async () => {
  const db = new DatabaseSync(":memory:");
  const secret = "ab".repeat(32) + "zz";
  const { store } = memoryKeyStore(secret);
  await assert.rejects(loadAuditKey({ driver: driverOf(db, false), keyStore: store, randomBytes }), (e: unknown) => {
    assert.ok(e instanceof Error);
    assert.ok(!e.message.includes("abab"));
    return true;
  });
});

test("end to end: key from the store signs the chain, and after a reopen the same key continues it", async () => {
  const db = new DatabaseSync(":memory:");
  const { store } = memoryKeyStore();
  const open = async () => {
    const key = await loadAuditKey({ driver: driverOf(db, false), keyStore: store, randomBytes });
    return { key, storage: await openStorage(driverOf(db, false), { audit: { version: 1, sign: createHmacSigner(key) } }) };
  };
  const first = await open();
  const pharmacyId = await first.storage.createPharmacy({ name: "P", currency_code: "YER" });
  const scope = { pharmacyId, system: true as const };
  const r1 = await first.storage.transaction(scope, (tx) => tx.audit({ action: "device.check" }));
  const second = await open();
  assert.equal(second.key, first.key);
  const r2 = await second.storage.transaction(scope, (tx) => tx.audit({ action: "device.check" }));
  assert.equal(r1.seq, 1);
  assert.equal(r2.seq, 2);
  const rows = db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as Record<string, string | number | null>[];
  const sign = createHmacSigner(first.key);
  let prev: string | null = null;
  for (const r of rows) {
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
  // The key is gone but the rows stay: opening must refuse to start a new chain key.
  const lost = memoryKeyStore();
  await assert.rejects(loadAuditKey({ driver: driverOf(db, false), keyStore: lost.store, randomBytes }), code("key_missing"));
});
