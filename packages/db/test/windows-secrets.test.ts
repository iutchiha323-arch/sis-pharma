// Task 3.18.4.2: the TypeScript side of the Windows secret store. A fake `invoke` stands in for Tauri and plays the Rust rules of
// apps/windows/keystore/src/secrets.rs (written from that code, not recorded from the real program). Like Tauri, the fake turns every argument and
// every reply into JSON and back. What this does NOT prove: that the real Rust commands answer like the fake, that Tauri's rejection has the shape
// assumed here ({ code, message }), or that anything works in a real window (3.18.5).
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SecretVaultError, WINDOWS_SECRET_COMMANDS, WINDOWS_SECRET_RUST_CODES, WindowsSecretError, createSecretVault, createWindowsSecretStore, createWindowsVault,
  isDatabaseKeyName, isPageSecretName, isWindowsSecretName, windowsSecretErrorOf, readSessionToken, type WindowsInvoke,
} from "../src/index.ts";

const KEY_A = "0102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f20";
const KEY_B = "f1e2d3c4b5a69788796a5b4c3d2e1f00ffeeddccbbaa99887766554433221100";
const TOKEN_A = "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789_-AbCdE";
const TOKEN_B = "zYxWvUtSrQpOnMlKjIhGfEdCbA9876543210-_zYxWv";
const HMAC = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const DB = "sis-pharma.db";
const SESSION = { kind: "session_token" } as const;
const AUDIT_KEY = { kind: "audit_key", database: DB } as const;
const CHECKPOINT = { kind: "audit_checkpoint", database: DB, pharmacyId: "pharmacy-1" } as const;

interface Call { command: string; args: Record<string, unknown> }
interface Fake { invoke: WindowsInvoke; calls: Call[]; memory: Map<string, string> }

const rustError = (code: string) => ({ code, message: `secret store error: ${code}` });
const viaJson = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

// The Rust rules, in the fake: three name shapes, `dbkey.` refused, value formats, an audit key written once and never deleted, read back.
const NAME = /^(?:(sis\.session)|auditkey\.[A-Za-z0-9._-]{1,90}|auditcp\.[A-Za-z0-9._-]{1,90}\.[A-Za-z0-9-]{1,64})$/;
function kindOf(name: string): "session" | "audit_key" | "checkpoint" {
  if (name.startsWith("dbkey.")) throw rustError("not_allowed");
  const m = NAME.exec(name);
  if (!m) throw rustError("invalid_name");
  return m[1] ? "session" : name.startsWith("auditkey.") ? "audit_key" : "checkpoint";
}
function validValue(kind: ReturnType<typeof kindOf>, value: string): boolean {
  if (kind === "session") return /^[A-Za-z0-9_-]{43}$/.test(value);
  if (kind === "audit_key") return /^[0-9a-f]{64}$/.test(value) && !/^0+$/.test(value);
  return /^[1-9][0-9]{0,15}:[0-9a-f]{64}$/.test(value) && Number.isSafeInteger(Number(value.split(":")[0]));
}

/** Plays the three Rust commands on a Map. `replies` overrides what a command answers; `delay` makes calls finish out of order unless they are kept in order. */
function fakeRust(options: { delay?: (command: string) => number; replies?: Partial<Record<string, unknown>>; reject?: (command: string) => unknown } = {}): Fake {
  const memory = new Map<string, string>();
  const calls: Call[] = [];
  const handlers: Record<string, (a: Record<string, unknown>) => unknown> = {
    secret_get: (a) => {
      const name = String(a["name"]);
      const kind = kindOf(name);
      const value = memory.get(name);
      if (value === undefined) return null;
      if (!validValue(kind, value)) throw rustError("invalid_value");
      return value;
    },
    secret_set: (a) => {
      const name = String(a["name"]);
      const value = String(a["value"]);
      const kind = kindOf(name);
      if (!validValue(kind, value)) throw rustError("invalid_value");
      if (kind === "audit_key" && memory.has(name)) {
        if (memory.get(name) === value) return null;
        throw rustError("already_exists");
      }
      memory.set(name, value);
      return null;
    },
    secret_delete: (a) => {
      const name = String(a["name"]);
      const kind = kindOf(name);
      if (kind === "audit_key") throw rustError("not_allowed");
      memory.delete(name);
      return null;
    },
  };
  const invoke: WindowsInvoke = async (command, args) => {
    calls.push({ command, args: viaJson(args ?? {}) });
    const wait = options.delay?.(command) ?? 0;
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    const rejection = options.reject?.(command);
    if (rejection !== undefined) throw rejection;
    const handler = handlers[command];
    if (handler === undefined) throw `command ${command} not found`; // Tauri rejects with a plain string for this
    const reply = handler(viaJson(args ?? {}));
    if (command in (options.replies ?? {})) return viaJson(options.replies?.[command]);
    return viaJson(reply);
  };
  return { invoke, calls, memory };
}

const code = async (work: Promise<unknown>): Promise<string> => {
  try { await work; } catch (e) { return (e as { code?: string }).code ?? "no_code"; }
  return "no_error";
};

// ---------------------------------------------------------------- the three commands and the names that are sent

test("the store names exactly the three commands that main.rs registers, and sends only `name` and `value`", () => {
  assert.deepEqual({ ...WINDOWS_SECRET_COMMANDS }, { get: "secret_get", set: "secret_set", delete: "secret_delete" });
  assert.equal(Object.isFrozen(WINDOWS_SECRET_COMMANDS), true);
});

test("session token: written, read, replaced, deleted; the exact names and arguments that reach Rust", async () => {
  const fake = fakeRust();
  const vault = createWindowsVault(fake.invoke);
  assert.equal(await vault.get(SESSION), null);
  await vault.set(SESSION, TOKEN_A);
  assert.equal(await vault.get(SESSION), TOKEN_A);
  await vault.set(SESSION, TOKEN_B);
  assert.equal(await vault.get(SESSION), TOKEN_B);
  await vault.delete(SESSION);
  assert.equal(await vault.get(SESSION), null);
  assert.equal(fake.memory.size, 0);
  const names = new Set(fake.calls.map((c) => c.args["name"]));
  assert.deepEqual([...names], ["sis.session"]);
  for (const call of fake.calls) assert.deepEqual(Object.keys(call.args).sort(), call.command === "secret_set" ? ["name", "value"] : ["name"], call.command);
  assert.ok(fake.calls.every((c) => Object.values(WINDOWS_SECRET_COMMANDS).includes(c.command as never)));
});

test("audit key: written once, the same value again is fine, another value is refused, never deleted", async () => {
  const fake = fakeRust();
  const vault = createWindowsVault(fake.invoke);
  await vault.set(AUDIT_KEY, KEY_A);
  await vault.set(AUDIT_KEY, KEY_A);
  await assert.rejects(vault.set(AUDIT_KEY, KEY_B), (e: unknown) => e instanceof SecretVaultError && e.code === "already_exists");
  await assert.rejects(vault.delete(AUDIT_KEY), (e: unknown) => e instanceof SecretVaultError && e.code === "not_allowed");
  assert.equal(await vault.get(AUDIT_KEY), KEY_A);
  assert.ok(!fake.calls.some((c) => c.command === "secret_delete"), "the delete never reached Rust");
});

test("audit checkpoint: written under auditcp.<database>.<pharmacy>, replaced and deleted", async () => {
  const fake = fakeRust();
  const vault = createWindowsVault(fake.invoke);
  await vault.set(CHECKPOINT, `1:${HMAC}`);
  await vault.set(CHECKPOINT, `2:${HMAC}`);
  assert.equal(await vault.get(CHECKPOINT), `2:${HMAC}`);
  assert.deepEqual([...fake.memory.keys()], [`auditcp.${DB}.pharmacy-1`]);
  await vault.delete(CHECKPOINT);
  assert.equal(await vault.get(CHECKPOINT), null);
});

test("the session token helper of the vault works on top of it: a damaged stored token is deleted and read as no token", async () => {
  const fake = fakeRust();
  const vault = createWindowsVault(fake.invoke);
  assert.equal(await readSessionToken(vault), null);
  await vault.set(SESSION, TOKEN_A);
  assert.equal(await readSessionToken(vault), TOKEN_A);
  fake.memory.set("sis.session", "damaged");
  assert.equal(await readSessionToken(vault), null);
  assert.equal(fake.memory.has("sis.session"), false, "the damaged token was deleted");
});

// ---------------------------------------------------------------- the database key never goes through here

test("a database key name is refused before anything is sent: through the vault and through the raw store", async () => {
  const fake = fakeRust();
  const vault = createWindowsVault(fake.invoke);
  const ref = { kind: "db_key", database: DB } as const;
  assert.equal(await code(vault.get(ref)), "store_failed");
  assert.equal(await code(vault.set(ref, KEY_A)), "store_failed");
  assert.equal(await code(vault.delete(ref)), "not_allowed", "the vault refuses before the store is asked");
  const raw = createWindowsSecretStore(fake.invoke);
  for (const name of ["dbkey.sis-pharma.db", "dbkey.x"]) {
    assert.equal(await code(raw.get(name)), "not_allowed", name);
    assert.equal(await code(raw.set(name, KEY_A)), "not_allowed", name);
    assert.equal(await code(raw.delete(name)), "not_allowed", name);
  }
  for (const name of ["dbkey.", "dbkey.a b"]) { // a malformed database key name is no name at all (Rust says not_allowed for it; either way nothing is sent)
    assert.equal(await code(raw.get(name)), "invalid_name", name);
  }
  assert.equal(fake.calls.length, 0, "nothing was sent to Rust");
});

test("bad names are refused before anything is sent (only the three shapes are names)", async () => {
  const fake = fakeRust();
  const raw = createWindowsSecretStore(fake.invoke);
  const bad = ["", " ", "sis.session ", "database-key-v1", "secret-v1.sis.session", "auditkey.", "auditkey.a b", "auditkey.a/b", "auditcp.db", "auditcp.db.", "auditcp.db.a.b_c",
    "auditkey.\u0627\u062d\u0645\u062f", `auditkey.${"a".repeat(91)}`, `auditcp.db.${"a".repeat(65)}`, "../sis.session", "Sis.Session"];
  for (const name of bad) {
    assert.equal(await code(raw.get(name)), "invalid_name", JSON.stringify(name));
    assert.equal(await code(raw.set(name, TOKEN_A)), "invalid_name", JSON.stringify(name));
    assert.equal(await code(raw.delete(name)), "invalid_name", JSON.stringify(name));
  }
  for (const notAString of [undefined, null, 1, {}, ["sis.session"]]) assert.equal(await code(raw.get(notAString as never)), "invalid_name");
  assert.equal(fake.calls.length, 0);
  assert.equal(isWindowsSecretName("sis.session"), true);
  assert.equal(isWindowsSecretName(`auditcp.${"a".repeat(90)}.${"b".repeat(64)}`), true);
  assert.equal(isWindowsSecretName("dbkey.sis-pharma.db"), false);
});

test("the names of the Windows store are the names of the vault: every ref of every kind is accepted by the Rust-side shape check", () => {
  const refs = [SESSION, AUDIT_KEY, CHECKPOINT, { kind: "audit_checkpoint", database: "a.b.c", pharmacyId: "x-1" }] as const;
  const seen: string[] = [];
  const spy = createSecretVault({ get: async (n) => { seen.push(n); return null; }, set: async () => undefined, delete: async () => undefined });
  return Promise.all(refs.map((r) => spy.get(r))).then(() => {
    assert.equal(seen.length, 4);
    for (const name of seen) assert.equal(isWindowsSecretName(name), true, name);
  });
});

test("a value that is not text, is empty, or has half a surrogate pair is refused before it is sent", async () => {
  const fake = fakeRust();
  const raw = createWindowsSecretStore(fake.invoke);
  for (const value of ["", "\uD800", "a\uDC00b", undefined, null, 5, {}] as unknown[]) assert.equal(await code(raw.set("sis.session", value as string)), "invalid_value");
  assert.equal(fake.calls.length, 0);
});

// ---------------------------------------------------------------- what Rust and Tauri answer

test("every Rust code comes back as the same fixed code, with fixed text", async () => {
  for (const rustCode of WINDOWS_SECRET_RUST_CODES) {
    const fake = fakeRust({ reject: () => rustError(rustCode) });
    const raw = createWindowsSecretStore(fake.invoke);
    // `get` answers a damaged stored value (`invalid_value`) with the empty text that the vault reads as damaged (see the test below).
    const works = rustCode === "invalid_value" ? [raw.set("sis.session", TOKEN_A), raw.delete("sis.session")] : [raw.get("sis.session"), raw.set("sis.session", TOKEN_A), raw.delete("sis.session")];
    for (const work of works) {
      await assert.rejects(work, (e: unknown) => e instanceof WindowsSecretError && e.code === rustCode && e.message === `windows secret error: ${rustCode}`);
    }
  }
});

test("any other rejection is bridge_failed, and nothing of it is kept: not outside Tauri, not a string, not a text with a value", async () => {
  const outsideTauri = new TypeError("Cannot read properties of undefined (reading 'invoke')");
  for (const rejection of [outsideTauri, "command secret_get not found", { code: "boom", message: TOKEN_A }, { code: 5 }, null, 42, new Error(`leak ${KEY_A}`), [rustError("store_failed")]]) {
    const raw = createWindowsSecretStore(fakeRust({ reject: () => rejection }).invoke);
    await assert.rejects(raw.get("sis.session"), (e: unknown) => {
      assert.ok(e instanceof WindowsSecretError);
      assert.equal(e.code, "bridge_failed");
      assert.doesNotMatch(`${e.message} ${JSON.stringify(e)} ${String(e.stack)} ${String((e as { cause?: unknown }).cause)}`, /Cannot read|not found|boom|leak|AbCdEf/);
      assert.equal((e as { cause?: unknown }).cause, undefined, "the original error is not kept as a cause");
      return true;
    });
  }
  assert.equal(windowsSecretErrorOf(new WindowsSecretError("already_exists")).code, "already_exists");
});

test("a reply of the wrong shape is bad_reply, never a guess", async () => {
  for (const reply of [5, {}, [], true, ["a"], { value: TOKEN_A }]) {
    const raw = createWindowsSecretStore(fakeRust({ replies: { secret_get: reply } }).invoke);
    assert.equal(await code(raw.get("sis.session")), "bad_reply", JSON.stringify(reply));
  }
  for (const reply of ["ok", 0, {}, [], true]) {
    const set = createWindowsSecretStore(fakeRust({ replies: { secret_set: reply } }).invoke);
    assert.equal(await code(set.set("sis.session", TOKEN_A)), "bad_reply", JSON.stringify(reply));
    const del = createWindowsSecretStore(fakeRust({ replies: { secret_delete: reply } }).invoke);
    assert.equal(await code(del.delete("sis.session")), "bad_reply", JSON.stringify(reply));
  }
  const nothing = createWindowsSecretStore(fakeRust({ replies: { secret_get: null } }).invoke);
  assert.equal(await nothing.get("sis.session"), null);
});

test("through the vault, a failure of the bridge is store_failed and shows no value, no name and no text from Rust", async () => {
  const fake = fakeRust({ reject: () => ({ code: "store_failed", message: `Windows said no about ${TOKEN_A} for sis.session` }) });
  const vault = createWindowsVault(fake.invoke);
  for (const work of [vault.get(SESSION), vault.set(SESSION, TOKEN_A), vault.delete(SESSION)]) {
    await assert.rejects(work, (e: unknown) => {
      assert.ok(e instanceof SecretVaultError);
      assert.equal(e.code, "store_failed");
      assert.doesNotMatch(`${e.message} ${JSON.stringify(e)} ${String(e.stack)}`, /Windows said|AbCdEf|sis\.session/);
      return true;
    });
  }
});

test("a store that says done and keeps nothing is readback_mismatch through the vault", async () => {
  const fake = fakeRust({ replies: { secret_get: null } });
  const vault = createWindowsVault(fake.invoke);
  await assert.rejects(vault.set(SESSION, TOKEN_A), (e: unknown) => e instanceof SecretVaultError && e.code === "readback_mismatch");
});

test("when Rust says the stored value is damaged, the vault sees invalid_value (not a failed store), and no part of the value is in the answer", async () => {
  const fake = fakeRust({ reject: (command) => (command === "secret_get" ? rustError("invalid_value") : undefined) });
  const raw = createWindowsSecretStore(fake.invoke);
  assert.equal(await raw.get("sis.session"), "", "an empty text: no secret format accepts it");
  const vault = createWindowsVault(fake.invoke);
  for (const ref of [SESSION, AUDIT_KEY, CHECKPOINT]) {
    await assert.rejects(vault.get(ref), (e: unknown) => e instanceof SecretVaultError && e.code === "invalid_value");
  }
  // The session token flow of the app: a damaged token is deleted and read as signed out.
  const flow = fakeRust();
  const flowVault = createWindowsVault(async (command, args) => {
    if (command === "secret_get" && flow.memory.get("sis.session") === "damaged") throw rustError("invalid_value");
    return flow.invoke(command, args);
  });
  flow.memory.set("sis.session", "damaged");
  assert.equal(await readSessionToken(flowVault), null);
  assert.equal(flow.memory.has("sis.session"), false);
});

test("a stored value of the wrong format is invalid_value through the vault and is never returned", async () => {
  const fake = fakeRust({ replies: { secret_get: "damaged" } });
  const vault = createWindowsVault(fake.invoke);
  await assert.rejects(vault.get(SESSION), (e: unknown) => e instanceof SecretVaultError && e.code === "invalid_value");
});

// ---------------------------------------------------------------- order

test("calls run one at a time, in the order they were made, even when an earlier one is slower", async () => {
  const log: string[] = [];
  const fake = fakeRust({ delay: (command) => (command === "secret_set" ? 25 : 0) });
  const spy: WindowsInvoke = async (command, args) => {
    log.push(`start ${command}`);
    const reply = await fake.invoke(command, args);
    log.push(`end ${command}`);
    return reply;
  };
  const raw = createWindowsSecretStore(spy);
  await Promise.all([raw.set("sis.session", TOKEN_A), raw.get("sis.session"), raw.delete("sis.session")]);
  assert.deepEqual(log, ["start secret_set", "end secret_set", "start secret_get", "end secret_get", "start secret_delete", "end secret_delete"]);
});

test("a failed call does not stop the calls after it", async () => {
  let first = true;
  const fake = fakeRust();
  const raw = createWindowsSecretStore(async (command, args) => {
    if (first) { first = false; throw rustError("store_failed"); }
    return fake.invoke(command, args);
  });
  const failed = raw.set("sis.session", TOKEN_A);
  const next = raw.set("sis.session", TOKEN_B);
  await assert.rejects(failed);
  await next;
  assert.equal(fake.memory.get("sis.session"), TOKEN_B);
});

test("without an invoke function the store cannot be made", () => {
  assert.throws(() => createWindowsSecretStore(undefined as never), (e: unknown) => e instanceof WindowsSecretError && e.code === "bridge_failed");
});

test("the Rust codes listed here are the six of the vault", () => {
  assert.deepEqual([...WINDOWS_SECRET_RUST_CODES].sort(), ["already_exists", "invalid_name", "invalid_value", "not_allowed", "readback_mismatch", "store_failed"]);
});

test("the name checks of the vault file: a database key name is not a page secret name, and the three page shapes are", () => {
  assert.equal(isDatabaseKeyName("dbkey.sis-pharma.db"), true);
  assert.equal(isDatabaseKeyName("dbkey."), false);
  assert.equal(isDatabaseKeyName("auditkey.sis-pharma.db"), false);
  assert.equal(isPageSecretName("dbkey.sis-pharma.db"), false);
  for (const name of ["sis.session", "auditkey.sis-pharma.db", "auditcp.a.b.c.pharmacy-1"]) assert.equal(isPageSecretName(name), true, name);
  for (const notAName of [undefined, null, 5, {}, "sis.session\n", "auditkey.a b"]) assert.equal(isPageSecretName(notAName), false);
  assert.equal(isWindowsSecretName, isPageSecretName);
});
