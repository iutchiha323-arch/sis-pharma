// Task 2.9.1.4. The failure policy of docs/security/SECRETS-INVENTORY.md section 7, one test per row, in the same order.
// What each row proves: what the app does when a secret is lost, damaged or cannot be written, and that it never makes
// things worse (no new key over data, no overwrite of a value that cannot be read, no database created with a key nobody kept).
// Test only: the raw store is an in-memory fake that can be told to fail; the database is node:sqlite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  AuditKeyError, EncryptionError, createSecretVault, loadAuditKey, openEncryptedDriver, openStorage, readSessionToken,
  SecretVaultError, vaultCheckpointStore, vaultKeyStore,
  type AuditSigner, type RawSecretStore, type SqlDriver, type Storage,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";

const DB = "sis-pharma.db";
const KEY = "ab".repeat(32);
const AUDIT_KEY = "cd".repeat(32);
const TOKEN = "A".repeat(43);
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const SIGNER: AuditSigner = { version: 1, sign: createHmacSigner(AUDIT_KEY) };
const randomBytes = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

type Op = "get" | "set" | "delete";

/** An in-memory SecureStore. `failing` decides which calls throw (a locked or broken Keystore); `dropWrites` loses what is written. */
function fakeStore(seeded: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(seeded));
  const writes: string[] = [];
  const control = { failing: (_op: Op, _name: string): boolean => false, dropWrites: false };
  const raw: RawSecretStore = {
    get: async (name) => { if (control.failing("get", name)) throw new Error(`keystore locked (${name})`); return values.get(name); },
    set: async (name, value) => {
      if (control.failing("set", name)) throw new Error(`keystore full (${name})`);
      writes.push(name);
      if (!control.dropWrites) values.set(name, value);
    },
    delete: async (name) => { if (control.failing("delete", name)) throw new Error(`keystore locked (${name})`); values.delete(name); },
  };
  return { raw, values, writes, control, vault: createSecretVault(raw) };
}
type Vault = ReturnType<typeof fakeStore>["vault"];

/** A driver that behaves like SQLCipher: `PRAGMA key` is accepted, and the first read works only if `opens` says the key was right. */
function cipherDriver(opens: boolean) {
  const statements: string[] = [];
  let closed = false;
  const driver: SqlDriver = {
    exec: async (sql) => { statements.push(sql); },
    all: async (sql) => {
      statements.push(sql);
      if (/cipher_version/.test(sql)) return [{ cipher_version: "4.5.0" }];
      if (!opens) throw new Error("file is not a database");
      return [{ c: 1 }];
    },
    run: async () => ({ changes: 0 }),
    close: async () => { closed = true; },
  };
  return { driver, statements, isClosed: () => closed };
}

function sqliteDriver(db: DatabaseSync): SqlDriver {
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => undefined,
  };
}

const dbKeys = (vault: Vault) => vaultKeyStore(vault, { kind: "db_key", database: DB }, () => new EncryptionError("key_invalid"));
const auditKeys = (vault: Vault) => vaultKeyStore(vault, { kind: "audit_key", database: DB }, () => new AuditKeyError("key_invalid"));

/** Tries to open the encrypted database; reports whether `connect` was ever called. */
async function tryOpen(vault: Vault, o: { exists: boolean; opens?: boolean }) {
  const cipher = cipherDriver(o.opens ?? true);
  let connected = false;
  const result = await openEncryptedDriver({
    connect: async () => { connected = true; return cipher.driver; }, databaseExists: async () => o.exists, keyStore: dbKeys(vault), randomBytes,
  }).then(() => null, (e: unknown) => e);
  return { error: result, connected, cipher };
}

const code = (e: unknown): string | undefined => (e as { code?: string } | null)?.code;

async function ownerOf(storage: Storage) {
  const { pharmacyId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  return { pharmacyId, sys: { pharmacyId, system: true as const } };
}

// ---- row 1: dbkey missing, database exists ----

test("row 1: database key missing and a database exists: key_missing, not opened, no key is made, and asking again changes nothing", async () => {
  const { vault, values, writes } = fakeStore();
  for (let i = 0; i < 2; i++) {
    const r = await tryOpen(vault, { exists: true });
    assert.ok(r.error instanceof EncryptionError && r.error.code === "key_missing");
    assert.equal(r.connected, false);
  }
  assert.deepEqual(writes, []);
  assert.equal(values.size, 0);
});

// ---- row 2: dbkey damaged ----

test("row 2: a damaged database key (wrong format, or all zeros) is key_invalid, is never replaced, and the database is not opened", async () => {
  for (const damaged of ["damaged", "AB".repeat(32), "ab".repeat(31), "0".repeat(64), ""]) {
    const { vault, values, writes } = fakeStore({ [`dbkey.${DB}`]: damaged });
    for (const exists of [true, false]) { // also when no database exists yet: a key nobody can read is not replaced
      const r = await tryOpen(vault, { exists });
      assert.ok(r.error instanceof EncryptionError && r.error.code === "key_invalid", `damaged=${JSON.stringify(damaged)} exists=${exists}`);
      assert.equal(r.connected, false);
    }
    assert.deepEqual(writes, []);
    assert.equal(values.get(`dbkey.${DB}`), damaged);
  }
});

// ---- row 3: dbkey does not open the database ----

test("row 3: a well-formed key that does not open the database is wrong_key, the connection is closed, and the stored key is untouched", async () => {
  const { vault, values, writes } = fakeStore({ [`dbkey.${DB}`]: KEY });
  const r = await tryOpen(vault, { exists: true, opens: false });
  assert.ok(r.error instanceof EncryptionError && r.error.code === "wrong_key");
  assert.equal(r.connected, true);
  assert.equal(r.cipher.isClosed(), true);
  assert.deepEqual(writes, []);
  assert.equal(values.get(`dbkey.${DB}`), KEY);
  assert.ok(!String((r.error as Error).message).includes(KEY));
});

// ---- rows 4 and 5: auditkey ----

async function signedDatabase() {
  const db = new DatabaseSync(":memory:");
  const storage = await openStorage(sqliteDriver(db), { now: () => 1_000, audit: SIGNER });
  const { sys } = await ownerOf(storage);
  await storage.transaction(sys, (tx) => tx.audit({ action: "test.signed" }));
  return db;
}

test("row 4: audit key missing and signed rows exist: key_missing, no new key, and the key comes back into use as soon as it is restored", async () => {
  const db = await signedDatabase();
  const { vault, values, writes } = fakeStore();
  await assert.rejects(
    loadAuditKey({ driver: sqliteDriver(db), keyStore: auditKeys(vault), randomBytes }),
    (e) => e instanceof AuditKeyError && e.code === "key_missing",
  );
  assert.deepEqual(writes, []);
  assert.equal(values.size, 0);
  values.set(`auditkey.${DB}`, AUDIT_KEY); // what a restore from a backup would do
  assert.equal(await loadAuditKey({ driver: sqliteDriver(db), keyStore: auditKeys(vault), randomBytes }), AUDIT_KEY);
});

test("row 5: audit key missing and no signed rows: a new key is made once (the normal first run)", async () => {
  const { vault, values, writes } = fakeStore();
  const empty = sqliteDriver(new DatabaseSync(":memory:"));
  const key = await loadAuditKey({ driver: empty, keyStore: auditKeys(vault), randomBytes });
  assert.match(key, /^[0-9a-f]{64}$/);
  assert.equal(values.get(`auditkey.${DB}`), key);
  assert.deepEqual(writes, [`auditkey.${DB}`]);
  assert.equal(await loadAuditKey({ driver: empty, keyStore: auditKeys(vault), randomBytes }), key);
  assert.equal(writes.length, 1);
});

// ---- rows 6 and 7: checkpoint ----

async function withCheckpoints(seeded: Record<string, string> = {}) {
  const fake = fakeStore(seeded);
  const failures: string[] = [];
  const db = new DatabaseSync(":memory:");
  const storage = await openStorage(sqliteDriver(db), {
    now: () => 1_000, audit: SIGNER, auditCheckpoints: vaultCheckpointStore(fake.vault, DB),
    onAuditFailure: (e) => failures.push(e.code),
  });
  const { pharmacyId, sys } = await ownerOf(storage);
  await storage.transaction(sys, (tx) => tx.audit({ action: "test.one" }));
  return { ...fake, failures, db, storage, pharmacyId, sys, name: `auditcp.${DB}.${pharmacyId}` };
}

test("row 6: checkpoint missing: the status is none or created (a known limit), the chain itself still verifies, and the operation is not blocked", async () => {
  const t = await withCheckpoints();
  assert.ok(t.values.has(t.name));
  t.values.delete(t.name);
  const result = await t.storage.verifyAuditChain(t.sys);
  assert.ok(result.checkpoint === "none" || result.checkpoint === "created", `got ${result.checkpoint}`);
  assert.equal(result.ok, true);
  await t.storage.transaction(t.sys, (tx) => tx.audit({ action: "test.after_loss" })); // nothing is blocked
  assert.equal((await t.storage.verifyAuditChain(t.sys)).ok, true);
});

test("row 7a: checkpoint damaged: unreadable, never overwritten, and the operation still commits", async () => {
  const t = await withCheckpoints();
  t.values.set(t.name, "damaged");
  assert.equal((await t.storage.verifyAuditChain(t.sys)).checkpoint, "unreadable");
  const written = await t.storage.transaction(t.sys, (tx) => tx.audit({ action: "test.two" }));
  assert.ok(written.seq >= 2, "the event was committed");
  assert.equal(t.values.get(t.name), "damaged");
});

test("row 7b: the store fails when the checkpoint is read: unreadable, and the operation still commits", async () => {
  const t = await withCheckpoints();
  t.control.failing = (op, name) => op === "get" && name.startsWith("auditcp.");
  assert.equal((await t.storage.verifyAuditChain(t.sys)).checkpoint, "unreadable");
  const written = await t.storage.transaction(t.sys, (tx) => tx.audit({ action: "test.two" }));
  assert.ok(written.seq >= 2);
  assert.ok(t.failures.length >= 1, "onAuditFailure was told");
});

test("row 7c: the store fails when the checkpoint is written: the event is still committed, onAuditFailure gets a code, and a later write catches up", async () => {
  const t = await withCheckpoints();
  const before = t.values.get(t.name);
  t.control.failing = (op, name) => op === "set" && name.startsWith("auditcp.");
  const written = await t.storage.transaction(t.sys, (tx) => tx.audit({ action: "test.two" }));
  assert.ok(written.seq >= 2);
  assert.ok(t.failures.length >= 1);
  assert.ok(t.failures.every((c) => /^[a-z_]+$/.test(c)), "codes only");
  assert.equal(t.values.get(t.name), before, "the old checkpoint stays as it was");
  t.control.failing = () => false;
  const later = await t.storage.transaction(t.sys, (tx) => tx.audit({ action: "test.three" }));
  assert.equal(t.values.get(t.name), `${later.seq}:${later.hmac}`);
  assert.equal((await t.storage.verifyAuditChain(t.sys)).checkpoint, "match");
});

// ---- row 8: session token ----

test("row 8: session token missing, damaged or of the wrong format: no token, the damaged one is removed, nothing else is touched", async () => {
  const keep = { [`dbkey.${DB}`]: KEY, [`auditkey.${DB}`]: AUDIT_KEY };
  const missing = fakeStore(keep);
  assert.equal(await readSessionToken(missing.vault), null);
  assert.deepEqual(missing.writes, []);
  for (const damaged of ["damaged", TOKEN + "x", TOKEN.slice(1), "A".repeat(42) + "+", ""]) {
    const { vault, values, writes } = fakeStore({ ...keep, "sis.session": damaged });
    assert.equal(await readSessionToken(vault), null, JSON.stringify(damaged));
    assert.equal(values.has("sis.session"), false);
    assert.equal(values.get(`dbkey.${DB}`), KEY);
    assert.equal(values.get(`auditkey.${DB}`), AUDIT_KEY);
    assert.deepEqual(writes, []);
  }
});

test("row 8b: a store that fails is not read as 'no token' and the token is not deleted", async () => {
  const t = fakeStore({ "sis.session": TOKEN });
  t.control.failing = (op) => op === "get";
  await assert.rejects(readSessionToken(t.vault), (e) => e instanceof SecretVaultError && e.code === "store_failed");
  t.control.failing = () => false;
  assert.equal(t.values.get("sis.session"), TOKEN);
});

// ---- row 9: the store fails when a new key is written ----

test("row 9: the store fails when the new database key is written: the error shows, no database is created, and a later run works", async () => {
  const t = fakeStore();
  t.control.failing = (op, name) => op === "set" && name.startsWith("dbkey.");
  const r = await tryOpen(t.vault, { exists: false });
  assert.ok(r.error instanceof SecretVaultError && r.error.code === "store_failed");
  assert.equal(r.connected, false, "no database without a stored key");
  assert.equal(t.values.size, 0);
  t.control.failing = () => false;
  const again = await tryOpen(t.vault, { exists: false });
  assert.equal(again.error, null);
  assert.equal(again.connected, true);
  assert.match(t.values.get(`dbkey.${DB}`) ?? "", /^[0-9a-f]{64}$/);
});

test("row 9b: a store that loses what it is given is key_invalid, and no database is created", async () => {
  const t = fakeStore();
  t.control.dropWrites = true;
  const r = await tryOpen(t.vault, { exists: false });
  assert.ok(r.error instanceof EncryptionError && r.error.code === "key_invalid");
  assert.equal(r.connected, false);
});

test("row 9c: a store that cannot be READ is never taken for 'no key': no key is made", async () => {
  const t = fakeStore();
  t.control.failing = (op) => op === "get";
  const r = await tryOpen(t.vault, { exists: false });
  assert.ok(r.error instanceof SecretVaultError && r.error.code === "store_failed");
  assert.equal(r.connected, false);
  assert.deepEqual(t.writes, []);
});

test("row 9d: the store fails when the new audit key is written: the error shows and no key is kept", async () => {
  const t = fakeStore();
  t.control.failing = (op, name) => op === "set" && name.startsWith("auditkey.");
  await assert.rejects(
    loadAuditKey({ driver: sqliteDriver(new DatabaseSync(":memory:")), keyStore: auditKeys(t.vault), randomBytes }),
    (e) => e instanceof SecretVaultError && e.code === "store_failed",
  );
  assert.equal(t.values.size, 0);
  t.control.failing = () => false; // and the next call, with a working store, makes the key
  const key = await loadAuditKey({ driver: sqliteDriver(new DatabaseSync(":memory:")), keyStore: auditKeys(t.vault), randomBytes });
  assert.equal(t.values.get(`auditkey.${DB}`), key);
});
