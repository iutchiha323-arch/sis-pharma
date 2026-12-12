// Task 2.9.1.3. The adapters between the vault and the code that already existed, and the proof that what an installed app
// already stored (under the old names, written by the old code) is found and used exactly as before.
// Test only: the raw store is an in-memory fake; the "SQLCipher" driver is a fake that accepts PRAGMA key.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  AuditKeyError, EncryptionError, createKeyedCheckpointStore, createSecretVault, loadAuditKey, openEncryptedDriver, openStorage,
  readSessionToken, secretName, SecretVaultError, vaultCheckpointStore, vaultKeyStore,
  type AuditSigner, type NamedValueStore, type RawSecretStore, type SqlDriver,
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

/** What expo-secure-store is to the app: names to text values. `seeded` are values an OLD version of the app stored. */
function fakeStore(seeded: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(seeded));
  const writes: string[] = [];
  const raw: RawSecretStore = {
    get: async (name) => values.get(name),
    set: async (name, value) => { writes.push(name); values.set(name, value); },
    delete: async (name) => { values.delete(name); },
  };
  return { raw, values, writes, vault: createSecretVault(raw) };
}

/** A driver that behaves like SQLCipher once given a key: it records every statement. */
function fakeCipherDriver() {
  const statements: string[] = [];
  let closed = false;
  const driver: SqlDriver = {
    exec: async (sql) => { statements.push(sql); },
    all: async (sql) => { statements.push(sql); return /cipher_version/.test(sql) ? [{ cipher_version: "4.5.0" }] : [{ c: 1 }]; },
    run: async () => ({ changes: 0 }),
    close: async () => { closed = true; },
  };
  return { driver, statements, isClosed: () => closed };
}

const keyRef = { kind: "db_key", database: DB } as const;
const dbKeyStore = (vault: ReturnType<typeof fakeStore>["vault"]) => vaultKeyStore(vault, keyRef, () => new EncryptionError("key_invalid"));

test("an app installed before the vault: the stored database key is found and used, nothing is rewritten", async () => {
  const { vault, writes } = fakeStore({ [`dbkey.${DB}`]: KEY });
  const cipher = fakeCipherDriver();
  const driver = await openEncryptedDriver({ connect: async () => cipher.driver, databaseExists: async () => true, keyStore: dbKeyStore(vault), randomBytes });
  assert.equal(driver, cipher.driver);
  assert.ok(cipher.statements.includes(`PRAGMA key = "x'${KEY}'"`));
  assert.deepEqual(writes, []);
});

test("a first run: the key is created once, stored under dbkey.<name>, and the next run uses the same one", async () => {
  const { vault, values, writes } = fakeStore();
  const first = fakeCipherDriver();
  await openEncryptedDriver({ connect: async () => first.driver, databaseExists: async () => false, keyStore: dbKeyStore(vault), randomBytes });
  const created = values.get(`dbkey.${DB}`);
  assert.match(created ?? "", /^[0-9a-f]{64}$/);
  assert.deepEqual(writes, [`dbkey.${DB}`]);
  const second = fakeCipherDriver();
  await openEncryptedDriver({ connect: async () => second.driver, databaseExists: async () => true, keyStore: dbKeyStore(vault), randomBytes });
  assert.ok(second.statements.includes(`PRAGMA key = "x'${created}'"`));
  assert.deepEqual(writes, [`dbkey.${DB}`]);
});

test("database present and key missing: still key_missing, no key is created, the database is not opened", async () => {
  const { vault, writes } = fakeStore();
  let connected = false;
  await assert.rejects(
    openEncryptedDriver({ connect: async () => { connected = true; return fakeCipherDriver().driver; }, databaseExists: async () => true, keyStore: dbKeyStore(vault), randomBytes }),
    (e) => e instanceof EncryptionError && e.code === "key_missing",
  );
  assert.equal(connected, false);
  assert.deepEqual(writes, []);
});

test("a damaged database key is still key_invalid, is not replaced, and the database is not opened", async () => {
  const { vault, values } = fakeStore({ [`dbkey.${DB}`]: "damaged" });
  let connected = false;
  await assert.rejects(
    openEncryptedDriver({ connect: async () => { connected = true; return fakeCipherDriver().driver; }, databaseExists: async () => true, keyStore: dbKeyStore(vault), randomBytes }),
    (e) => e instanceof EncryptionError && e.code === "key_invalid" && !String(e.message).includes("damaged"),
  );
  assert.equal(connected, false);
  assert.equal(values.get(`dbkey.${DB}`), "damaged");
});

test("vaultKeyStore: a failing store passes through as store_failed (never turned into key_invalid), a key that does not read back is key_invalid", async () => {
  const broken = createSecretVault({ get: async () => { throw new Error("locked"); }, set: async () => undefined, delete: async () => undefined });
  const store = vaultKeyStore(broken, keyRef, () => new EncryptionError("key_invalid"));
  await assert.rejects(store.get(), (e) => e instanceof SecretVaultError && e.code === "store_failed");
  const lossy = createSecretVault({ get: async () => null, set: async () => undefined, delete: async () => undefined });
  await assert.rejects(vaultKeyStore(lossy, keyRef, () => new EncryptionError("key_invalid")).set(KEY), (e) => e instanceof EncryptionError && e.code === "key_invalid");
});

test("vaultKeyStore refuses a bad reference when it is made", () => {
  const { vault } = fakeStore();
  assert.throws(() => vaultKeyStore(vault, { kind: "db_key", database: "a b" }, () => new Error("x")), (e) => e instanceof SecretVaultError && e.code === "invalid_name");
});

/** A driver over node:sqlite for the audit key and the storage tests. */
function sqliteDriver(db: DatabaseSync): SqlDriver {
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => undefined,
  };
}
const auditKeyStore = (vault: ReturnType<typeof fakeStore>["vault"]) => vaultKeyStore(vault, { kind: "audit_key", database: DB }, () => new AuditKeyError("key_invalid"));

test("an app installed before the vault: the stored audit key is returned and nothing is rewritten", async () => {
  const { vault, writes } = fakeStore({ [`auditkey.${DB}`]: AUDIT_KEY });
  const key = await loadAuditKey({ driver: sqliteDriver(new DatabaseSync(":memory:")), keyStore: auditKeyStore(vault), randomBytes });
  assert.equal(key, AUDIT_KEY);
  assert.deepEqual(writes, []);
});

test("a first run creates the audit key under auditkey.<name>", async () => {
  const { vault, values } = fakeStore();
  const key = await loadAuditKey({ driver: sqliteDriver(new DatabaseSync(":memory:")), keyStore: auditKeyStore(vault), randomBytes });
  assert.equal(values.get(`auditkey.${DB}`), key);
});

test("audit key missing while signed rows exist: still key_missing, no new key; a damaged key is still key_invalid", async () => {
  const signedRows: SqlDriver = {
    exec: async () => undefined, run: async () => ({ changes: 0 }), close: async () => undefined,
    all: async (sql) => (/table_info/.test(sql) ? [{ name: "hmac" }] : [{ x: 1 }]),
  };
  const missing = fakeStore();
  await assert.rejects(loadAuditKey({ driver: signedRows, keyStore: auditKeyStore(missing.vault), randomBytes }), (e) => e instanceof AuditKeyError && e.code === "key_missing");
  assert.deepEqual(missing.writes, []);
  const damaged = fakeStore({ [`auditkey.${DB}`]: "damaged" });
  await assert.rejects(loadAuditKey({ driver: signedRows, keyStore: auditKeyStore(damaged.vault), randomBytes }), (e) => e instanceof AuditKeyError && e.code === "key_invalid");
  assert.equal(damaged.values.get(`auditkey.${DB}`), "damaged");
});

// ---- checkpoints ----

async function ownerOf(storage: Awaited<ReturnType<typeof openStorage>>) {
  const { pharmacyId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  return { pharmacyId, sys: { pharmacyId, system: true as const } };
}
const asNamedValueStore = (raw: RawSecretStore): NamedValueStore => ({ get: (k) => raw.get(k), set: (k, v) => raw.set(k, v) });

test("the checkpoint store refuses a bad database name when made and a bad pharmacy id when used, touching nothing", async () => {
  const { vault, writes } = fakeStore();
  assert.throws(() => vaultCheckpointStore(vault, "a b"), (e) => e instanceof SecretVaultError && e.code === "invalid_name");
  const store = vaultCheckpointStore(vault, "sis-verify.db");
  await assert.rejects(store.get("../x"), (e) => e instanceof SecretVaultError && e.code === "invalid_name");
  await assert.rejects(store.set("a b", `1:${"ab".repeat(32)}`), (e) => e instanceof SecretVaultError && e.code === "invalid_name");
  assert.deepEqual(writes, []);
});

test("end to end with the vault: the last row is kept outside the database under the old name, and a cut end is found", async () => {
  const { vault, values } = fakeStore();
  const db = new DatabaseSync(":memory:");
  const storage = await openStorage(sqliteDriver(db), { now: () => 1_000, audit: SIGNER, auditCheckpoints: vaultCheckpointStore(vault, "sis-verify.db") });
  const { pharmacyId, sys } = await ownerOf(storage);
  for (let i = 0; i < 4; i++) await storage.transaction(sys, (tx) => tx.audit({ action: `test.n${i}` }));
  const top = db.prepare("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as { seq: number; hmac: string };
  assert.equal(values.get(`auditcp.sis-verify.db.${pharmacyId}`), `${top.seq}:${top.hmac}`);
  const ok = await storage.verifyAuditChain(sys);
  assert.deepEqual([ok.ok, ok.checkpoint], [true, "match"]);
  for (const t of ["audit_events_no_delete", "audit_events_no_update"]) db.exec(`DROP TRIGGER IF EXISTS ${t}`);
  db.prepare("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?").run(pharmacyId, top.seq - 2);
  const cut = await storage.verifyAuditChain(sys);
  assert.deepEqual([cut.ok, cut.checkpoint], [false, "tail_missing"]);
});

test("an app installed before the vault: a checkpoint written by the old store is read, continued and verified by the vault store, in the same database", async () => {
  const { raw, vault, values } = fakeStore();
  const db = new DatabaseSync(":memory:");
  const before = await openStorage(sqliteDriver(db), { now: () => 1_000, audit: SIGNER, auditCheckpoints: createKeyedCheckpointStore("auditcp.sis-pharma.db", asNamedValueStore(raw)) });
  const { pharmacyId, sys } = await ownerOf(before);
  await before.transaction(sys, (tx) => tx.audit({ action: "test.old" }));
  const oldValue = values.get(`auditcp.sis-pharma.db.${pharmacyId}`);
  assert.ok(oldValue);

  const after = await openStorage(sqliteDriver(db), { now: () => 2_000, audit: SIGNER, auditCheckpoints: vaultCheckpointStore(vault, "sis-pharma.db") });
  assert.deepEqual([(await after.verifyAuditChain(sys)).checkpoint], ["match"]);
  await after.transaction(sys, (tx) => tx.audit({ action: "test.new" }));
  const top = db.prepare("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as { seq: number; hmac: string };
  assert.notEqual(values.get(`auditcp.sis-pharma.db.${pharmacyId}`), oldValue, "the checkpoint moved forward");
  assert.equal(values.get(`auditcp.sis-pharma.db.${pharmacyId}`), `${top.seq}:${top.hmac}`);
  const result = await after.verifyAuditChain(sys);
  assert.deepEqual([result.ok, result.checkpoint], [true, "match"]);
});

test("a damaged stored checkpoint is reported as unreadable and is never overwritten; the failure is reported with a code only", async () => {
  const { vault, values } = fakeStore();
  const db = new DatabaseSync(":memory:");
  const failures: string[] = [];
  const storage = await openStorage(sqliteDriver(db), {
    now: () => 1_000, audit: SIGNER, auditCheckpoints: vaultCheckpointStore(vault, "sis-pharma.db"),
    onAuditFailure: (e) => failures.push(`${e.code}:${e.message}`),
  });
  const { pharmacyId, sys } = await ownerOf(storage);
  await storage.transaction(sys, (tx) => tx.audit({ action: "test.one" }));
  values.set(`auditcp.sis-pharma.db.${pharmacyId}`, "SECRET-DAMAGED");
  const result = await storage.verifyAuditChain(sys);
  assert.equal(result.checkpoint, "unreadable");
  await storage.transaction(sys, (tx) => tx.audit({ action: "test.two" }));
  assert.equal(values.get(`auditcp.sis-pharma.db.${pharmacyId}`), "SECRET-DAMAGED");
  assert.ok(failures.length >= 1);
  assert.ok(failures.every((f) => !f.includes("SECRET-DAMAGED")));
});

// ---- session token ----

test("readSessionToken: nothing stored is null, a valid token is returned, a damaged one is deleted and read as no token", async () => {
  const empty = fakeStore();
  assert.equal(await readSessionToken(empty.vault), null);
  const valid = fakeStore({ "sis.session": TOKEN });
  assert.equal(await readSessionToken(valid.vault), TOKEN);
  const damaged = fakeStore({ "sis.session": "damaged-SECRET" });
  assert.equal(await readSessionToken(damaged.vault), null);
  assert.equal(damaged.values.has("sis.session"), false);
});

test("readSessionToken: a failing store is thrown as store_failed, not read as no token", async () => {
  const vault = createSecretVault({ get: async () => { throw new Error("locked"); }, set: async () => undefined, delete: async () => undefined });
  await assert.rejects(readSessionToken(vault), (e) => e instanceof SecretVaultError && e.code === "store_failed");
});

test("the session token is stored under the name it always had", async () => {
  const { vault, values } = fakeStore();
  await vault.set({ kind: "session_token" }, TOKEN);
  assert.equal(values.get("sis.session"), TOKEN);
  assert.equal(secretName({ kind: "session_token" }), "sis.session");
});
