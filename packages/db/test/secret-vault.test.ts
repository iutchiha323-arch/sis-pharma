// Task 2.9.1.2. The secret vault: names, formats, errors without values, and the rules about replacing and deleting.
// Test only: the raw store is an in-memory fake that accepts the same names as SecureStore.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  auditCheckpointKey, createSecretVault, isValidSecretValue, secretName, SecretVaultError, SECRET_KINDS,
  type RawSecretStore, type SecretKind, type SecretRef, type SecretVaultErrorCode,
} from "../src/index.ts";

const SECURE_STORE_NAME = /^[A-Za-z0-9._-]+$/; // what expo-secure-store accepts
const UUID = "00000000-03e8-79a7-b5c6-ad83af97a83f";
const KEY_A = "ab".repeat(32);
const KEY_B = "cd".repeat(32);
const TOKEN = "A".repeat(43);
const TOKEN_2 = "b-_".repeat(14) + "c"; // 43 characters
const POINT = `7:${"ef".repeat(32)}`;
const POINT_2 = `8:${"01".repeat(32)}`;

const REFS: Record<SecretKind, SecretRef> = {
  db_key: { kind: "db_key", database: "sis-pharma.db" },
  audit_key: { kind: "audit_key", database: "sis-pharma.db" },
  audit_checkpoint: { kind: "audit_checkpoint", database: "sis-pharma.db", pharmacyId: UUID },
  session_token: { kind: "session_token" },
};
const SAMPLE: Record<SecretKind, [string, string]> = {
  db_key: [KEY_A, KEY_B], audit_key: [KEY_A, KEY_B], audit_checkpoint: [POINT, POINT_2], session_token: [TOKEN, TOKEN_2],
};

function fakeStore(initial: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(initial));
  const calls: string[] = [];
  const store: RawSecretStore = {
    get: async (name) => { calls.push(`get ${name}`); assert.match(name, SECURE_STORE_NAME); return values.get(name); },
    set: async (name, value) => { calls.push(`set ${name}`); assert.match(name, SECURE_STORE_NAME); values.set(name, value); },
    delete: async (name) => { calls.push(`delete ${name}`); assert.match(name, SECURE_STORE_NAME); values.delete(name); },
  };
  return { store, values, calls };
}

const isError = (code: SecretVaultErrorCode) => (e: unknown) => {
  assert.ok(e instanceof SecretVaultError, "must be a SecretVaultError");
  assert.equal(e.code, code);
  assert.equal(e.message, `secret vault error: ${code}`);
  return true;
};

test("the four names are exactly the ones already in use, and only use characters SecureStore accepts", () => {
  assert.equal(secretName(REFS.db_key), "dbkey.sis-pharma.db");
  assert.equal(secretName(REFS.audit_key), "auditkey.sis-pharma.db");
  assert.equal(secretName(REFS.audit_checkpoint), `auditcp.sis-pharma.db.${UUID}`);
  assert.equal(secretName(REFS.session_token), "sis.session");
  for (const kind of SECRET_KINDS) assert.match(secretName(REFS[kind]), SECURE_STORE_NAME);
});

test("the checkpoint name equals the one createKeyedCheckpointStore builds today", () => {
  assert.equal(secretName(REFS.audit_checkpoint), auditCheckpointKey("auditcp.sis-pharma.db", UUID));
  assert.equal(
    secretName({ kind: "audit_checkpoint", database: "sis-verify.db", pharmacyId: "verify-1" }),
    auditCheckpointKey("auditcp.sis-verify.db", "verify-1"),
  );
});

test("names of different kinds and different databases never collide", () => {
  const names = [
    ...SECRET_KINDS.map((k) => secretName(REFS[k])),
    secretName({ kind: "db_key", database: "sis-verify.db" }),
    secretName({ kind: "audit_key", database: "sis-verify.db" }),
  ];
  assert.equal(new Set(names).size, names.length);
});

test("a malformed reference is refused with invalid_name and the message names nothing", () => {
  const bad: unknown[] = [
    { kind: "db_key", database: "" }, { kind: "db_key", database: "a b" }, { kind: "db_key", database: "../x" },
    { kind: "db_key", database: "a/b" }, { kind: "db_key", database: "a'b" }, { kind: "db_key", database: "a".repeat(91) },
    { kind: "db_key", database: 5 }, { kind: "db_key" }, { kind: "audit_key", database: "x y" },
    { kind: "audit_checkpoint", database: "sis.db", pharmacyId: "a.b" }, { kind: "audit_checkpoint", database: "sis.db", pharmacyId: "" },
    { kind: "audit_checkpoint", database: "sis.db", pharmacyId: "a".repeat(65) }, { kind: "audit_checkpoint", database: "sis.db" },
    { kind: "other" }, { kind: undefined }, {}, null, undefined, "dbkey.x", 42,
  ];
  for (const ref of bad) assert.throws(() => secretName(ref as SecretRef), isError("invalid_name"), JSON.stringify(ref));
  assert.doesNotThrow(() => secretName({ kind: "db_key", database: "a".repeat(90) }));
  assert.doesNotThrow(() => secretName({ kind: "audit_checkpoint", database: "a".repeat(90), pharmacyId: "b".repeat(64) }));
});

test("database and audit keys: exactly 64 lowercase hex characters, never all zeros", () => {
  for (const kind of ["db_key", "audit_key"] as const) {
    assert.equal(isValidSecretValue(kind, KEY_A), true);
    assert.equal(isValidSecretValue(kind, "0".repeat(63) + "1"), true);
    for (const bad of ["0".repeat(64), KEY_A.slice(1), KEY_A + "a", KEY_A.toUpperCase(), "g".repeat(64), "", " " + KEY_A, KEY_A + "\n", 5, null, undefined, {}])
      assert.equal(isValidSecretValue(kind, bad), false, String(bad));
  }
});

test("session token: exactly 43 base64url characters", () => {
  assert.equal(isValidSecretValue("session_token", TOKEN), true);
  assert.equal(isValidSecretValue("session_token", TOKEN_2), true);
  for (const bad of [TOKEN.slice(1), TOKEN + "A", "+".repeat(43), "=".repeat(43), "a b".repeat(15).slice(0, 43), TOKEN + "\n", "", null, 7])
    assert.equal(isValidSecretValue("session_token", bad), false, String(bad));
});

test("audit checkpoint: `<seq>:<64 hex>` with seq from 1, nothing else", () => {
  assert.equal(isValidSecretValue("audit_checkpoint", POINT), true);
  for (const bad of [`0:${"ef".repeat(32)}`, `07:${"ef".repeat(32)}`, `-1:${"ef".repeat(32)}`, `7:${"EF".repeat(32)}`, `7:${"ef".repeat(31)}`, "7", ":", "", POINT + "\n", null])
    assert.equal(isValidSecretValue("audit_checkpoint", bad), false, String(bad));
});

test("an unknown kind is never a valid value", () => {
  assert.equal(isValidSecretValue("nope" as SecretKind, KEY_A), false);
});

test("set then get returns the value for every kind, under the expected name", async () => {
  for (const kind of SECRET_KINDS) {
    const { store, values } = fakeStore();
    const vault = createSecretVault(store);
    assert.equal(await vault.get(REFS[kind]), null);
    await vault.set(REFS[kind], SAMPLE[kind][0]);
    assert.equal(values.get(secretName(REFS[kind])), SAMPLE[kind][0]);
    assert.equal(await vault.get(REFS[kind]), SAMPLE[kind][0]);
  }
});

test("get returns null for a missing value, whether the store says null or undefined", async () => {
  const vault = createSecretVault({ get: async () => null, set: async () => undefined, delete: async () => undefined });
  assert.equal(await vault.get(REFS.db_key), null);
  const vault2 = createSecretVault({ get: async () => undefined, set: async () => undefined, delete: async () => undefined });
  assert.equal(await vault2.get(REFS.db_key), null);
});

test("a damaged stored value is refused on get, never returned and never replaced", async () => {
  for (const kind of SECRET_KINDS) {
    const damaged = "damaged-value-SECRET-123";
    const name = secretName(REFS[kind]);
    const { store, values } = fakeStore({ [name]: damaged });
    const vault = createSecretVault(store);
    await assert.rejects(() => vault.get(REFS[kind]), isError("invalid_value"));
    assert.equal(values.get(name), damaged);
  }
});

test("an invalid value is refused on set before the store is touched", async () => {
  for (const kind of SECRET_KINDS) {
    const { store, calls } = fakeStore();
    const vault = createSecretVault(store);
    for (const bad of ["", "short", "0".repeat(64), 5, null, undefined])
      await assert.rejects(() => vault.set(REFS[kind], bad as string), isError("invalid_value"));
    assert.deepEqual(calls, []);
  }
});

test("a bad reference is refused by get, set and delete before the store is touched", async () => {
  const { store, calls } = fakeStore();
  const vault = createSecretVault(store);
  const bad = { kind: "db_key", database: "a b" } as SecretRef;
  await assert.rejects(() => vault.get(bad), isError("invalid_name"));
  await assert.rejects(() => vault.set(bad, KEY_A), isError("invalid_name"));
  await assert.rejects(() => vault.delete(bad), isError("invalid_name"));
  assert.deepEqual(calls, []);
});

test("a database key or audit key is never replaced: another value throws already_exists, the same value is fine", async () => {
  for (const kind of ["db_key", "audit_key"] as const) {
    const { store, values, calls } = fakeStore();
    const vault = createSecretVault(store);
    const name = secretName(REFS[kind]);
    await vault.set(REFS[kind], KEY_A);
    const writes = calls.filter((c) => c.startsWith("set ")).length;
    await vault.set(REFS[kind], KEY_A);
    assert.equal(calls.filter((c) => c.startsWith("set ")).length, writes, "same value: nothing written again");
    await assert.rejects(() => vault.set(REFS[kind], KEY_B), isError("already_exists"));
    assert.equal(values.get(name), KEY_A);
  }
});

test("an unreadable stored key is not overwritten either", async () => {
  const name = secretName(REFS.db_key);
  const { store, values } = fakeStore({ [name]: "garbage" });
  await assert.rejects(() => createSecretVault(store).set(REFS.db_key, KEY_A), isError("already_exists"));
  assert.equal(values.get(name), "garbage");
});

test("the session token and the audit checkpoint are replaced by set", async () => {
  for (const kind of ["session_token", "audit_checkpoint"] as const) {
    const { store } = fakeStore();
    const vault = createSecretVault(store);
    await vault.set(REFS[kind], SAMPLE[kind][0]);
    await vault.set(REFS[kind], SAMPLE[kind][1]);
    assert.equal(await vault.get(REFS[kind]), SAMPLE[kind][1]);
  }
});

test("delete removes the session token and the checkpoint, and is safe when nothing is stored", async () => {
  for (const kind of ["session_token", "audit_checkpoint"] as const) {
    const { store } = fakeStore();
    const vault = createSecretVault(store);
    await vault.delete(REFS[kind]);
    await vault.set(REFS[kind], SAMPLE[kind][0]);
    await vault.delete(REFS[kind]);
    assert.equal(await vault.get(REFS[kind]), null);
  }
});

test("a database key or audit key cannot be deleted through the vault", async () => {
  for (const kind of ["db_key", "audit_key"] as const) {
    const { store, values, calls } = fakeStore();
    const vault = createSecretVault(store);
    await vault.set(REFS[kind], KEY_A);
    calls.length = 0;
    await assert.rejects(() => vault.delete(REFS[kind]), isError("not_allowed"));
    assert.equal(values.get(secretName(REFS[kind])), KEY_A);
    assert.deepEqual(calls, []);
  }
});

test("a store that throws gives store_failed, and neither the platform message nor any value appears", async () => {
  const boom = () => Promise.reject(new Error(`platform says: ${KEY_A} ${TOKEN}`));
  const getFails = createSecretVault({ get: boom, set: async () => undefined, delete: async () => undefined });
  const setFails = createSecretVault({ get: async () => null, set: boom, delete: async () => undefined });
  const deleteFails = createSecretVault({ get: async () => null, set: async () => undefined, delete: boom });
  const attempts: Array<() => Promise<unknown>> = [
    () => getFails.get(REFS.db_key), () => getFails.set(REFS.db_key, KEY_A), () => setFails.set(REFS.session_token, TOKEN),
    () => setFails.set(REFS.db_key, KEY_A), () => deleteFails.delete(REFS.session_token),
  ];
  for (const attempt of attempts) {
    await assert.rejects(attempt, (e: unknown) => {
      assert.ok(e instanceof SecretVaultError);
      assert.equal(e.code, "store_failed");
      const shown = `${e.message} ${e.stack ?? ""} ${JSON.stringify(e)} ${String(e.cause ?? "")}`;
      assert.ok(!shown.includes(KEY_A) && !shown.includes(TOKEN) && !shown.includes("platform says"));
      return true;
    });
  }
});

test("a store that keeps something else than what was written gives readback_mismatch", async () => {
  const dropped = createSecretVault({ get: async () => null, set: async () => undefined, delete: async () => undefined });
  await assert.rejects(() => dropped.set(REFS.db_key, KEY_A), isError("readback_mismatch"));
  const changed = createSecretVault({ get: async () => KEY_B, set: async () => undefined, delete: async () => undefined });
  await assert.rejects(() => changed.set(REFS.session_token, TOKEN), isError("readback_mismatch"));
});

test("no error from the vault ever contains a stored value or a supplied value", async () => {
  const secret = "ab".repeat(32);
  const { store } = fakeStore({ [secretName(REFS.audit_key)]: secret });
  const vault = createSecretVault(store);
  const errors: unknown[] = [];
  for (const attempt of [
    () => vault.set(REFS.audit_key, KEY_B), () => vault.set(REFS.db_key, "bad-value-xyz"), () => vault.delete(REFS.audit_key),
    () => vault.get({ kind: "db_key", database: "bad name" } as SecretRef),
  ]) await attempt().catch((e) => errors.push(e));
  assert.equal(errors.length, 4);
  for (const e of errors) {
    const shown = `${(e as Error).message} ${JSON.stringify(e)}`;
    for (const value of [secret, KEY_B, "bad-value-xyz", "bad name"]) assert.ok(!shown.includes(value));
  }
});
