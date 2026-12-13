// Task 3.16.3: the raw store of the web secret vault keeps the session token in memory only and refuses every other secret.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SecretVaultError, createSecretVault, createSessionOnlyStore, readSessionToken, secretName, type SecretRef } from "../src/index.ts";

const TOKEN = "Zt9_Qw3-Lm7Xc1Vb5Nk8Hj2Gf4Dp6Sa0Ry9Ue3TiOwX"; // 43 characters
const OTHER = "Aa1_Bb2-Cc3Dd4Ee5Ff6Gg7Hh8Ii9Jj0Kk1Ll2Mm3Nn";
const KEY = "5e".repeat(32);
const SESSION: SecretRef = { kind: "session_token" };
const code = async (work: Promise<unknown>): Promise<string | null> => {
  try { await work; return null; } catch (e) { return e instanceof SecretVaultError ? e.code : `other:${String(e)}`; }
};

test("the session token is written, read back and deleted through the vault", async () => {
  const vault = createSecretVault(createSessionOnlyStore());
  assert.equal(await readSessionToken(vault), null);
  await vault.set(SESSION, TOKEN);
  assert.equal(await readSessionToken(vault), TOKEN);
  await vault.set(SESSION, OTHER); // a new login replaces it
  assert.equal(await vault.get(SESSION), OTHER);
  await vault.delete(SESSION);
  assert.equal(await vault.get(SESSION), null);
  await vault.delete(SESSION); // safe when nothing is stored
});

test("a database key, an audit key and an audit checkpoint are refused and never kept", async () => {
  const vault = createSecretVault(createSessionOnlyStore());
  const refs: Array<[SecretRef, string]> = [
    [{ kind: "db_key", database: "sis-pharma.db" }, KEY],
    [{ kind: "audit_key", database: "sis-pharma.db" }, KEY],
    [{ kind: "audit_checkpoint", database: "sis-pharma.db", pharmacyId: "p1" }, `7:${KEY}`],
  ];
  for (const [ref, value] of refs) {
    assert.equal(await code(vault.set(ref, value)), "store_failed", ref.kind);
    assert.equal(await vault.get(ref), null, ref.kind); // nothing was kept
  }
});

test("the raw store refuses every name but the session token, with a fixed message", async () => {
  const store = createSessionOnlyStore();
  const name = secretName({ kind: "db_key", database: "sis-pharma.db" });
  for (const work of [store.set(name, KEY), store.delete(name), store.set("sis.language", "en")]) {
    try { await work; assert.fail("must reject"); } catch (e) {
      const text = `${(e as Error).message} ${(e as Error).stack ?? ""} ${JSON.stringify(e)}`;
      assert.ok(!text.includes(KEY) && !text.includes(name), text);
    }
  }
  assert.equal(await store.get(name), null);
});

test("it is memory only: each store starts empty (a reload is a new store) and stores never share a token", async () => {
  const first = createSessionOnlyStore();
  const name = secretName(SESSION);
  await first.set(name, TOKEN);
  const reloaded = createSessionOnlyStore();
  assert.equal(await reloaded.get(name), null);
  assert.equal(await first.get(name), TOKEN);
});

test("the store exposes only get, set and delete: the token is not a readable field", async () => {
  const store = createSessionOnlyStore();
  await store.set(secretName(SESSION), TOKEN);
  assert.deepEqual(Object.keys(store).sort(), ["delete", "get", "set"]);
  assert.ok(!JSON.stringify(store).includes(TOKEN));
});

test("a damaged value cannot be stored through the vault", async () => {
  const vault = createSecretVault(createSessionOnlyStore());
  assert.equal(await code(vault.set(SESSION, "not-a-token")), "invalid_value");
  assert.equal(await vault.get(SESSION), null);
});
