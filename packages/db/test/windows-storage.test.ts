// Task 3.18.4.4: the storage of the Windows app. ONE fake `invoke` stands in for Tauri and plays both sets of Rust commands: the five database
// commands (on a real SQLite FILE of node:sqlite, so a second open sees what the first one wrote; Node's SQLite has no SQLCipher) and the three
// secret commands (the rules of apps/windows/keystore/src/secrets.rs, written from that code, not recorded from the real program).
// Like Tauri, the fake turns every argument and every reply into JSON and back. What this does NOT prove: that the real Rust commands answer
// like the fake, that Tauri's rejection has the shape assumed in 3.18.4.1, or that anything works in a real window (3.18.5).
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AuditKeyError, WINDOWS_DATABASE_NAME, WindowsDbError, createWindowsVault, loadAuditKey, openWindowsStorage,
  type AuditSigner, type SecretVault, type Storage, type WindowsInvoke,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "P", currency_code: "YER" };
const AUDIT_NAME = `auditkey.${WINDOWS_DATABASE_NAME}`;

interface Call { command: string; args: Record<string, unknown> | undefined }
interface Fake { invoke: WindowsInvoke; calls: Call[]; memory: Map<string, string>; isOpen(): boolean }

const rustError = (code: string) => ({ code, message: `error: ${code}` });
const viaJson = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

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

/** `file` is the database file (it lives as long as the test); `memory` is Credential Manager; `openError` makes `db_open` fail like Rust. */
function fakeRust(file: string, memory = new Map<string, string>(), options: { openError?: string } = {}): Fake {
  let db: DatabaseSync | null = null;
  const calls: Call[] = [];
  const open = (): DatabaseSync => { if (db === null) throw rustError("not_open"); return db; };
  const handlers: Record<string, (a: Record<string, unknown>) => unknown> = {
    db_open: () => {
      if (options.openError !== undefined) throw rustError(options.openError);
      if (db !== null) throw rustError("already_open");
      db = new DatabaseSync(file);
      return { cipherVersion: "fake-cipher 4.5.0" };
    },
    db_exec: (a) => { open().exec(String(a["sql"])); return null; },
    db_query: (a) => open().prepare(String(a["sql"])).all(...((a["params"] as never[] | undefined) ?? [])).map((r) => ({ ...r })),
    db_run: (a) => ({ changes: Number(open().prepare(String(a["sql"])).run(...((a["params"] as never[] | undefined) ?? [])).changes) }),
    db_close: () => { open().close(); db = null; return null; },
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
      if (kindOf(name) === "audit_key") throw rustError("not_allowed");
      memory.delete(name);
      return null;
    },
  };
  const invoke: WindowsInvoke = async (command, args) => {
    calls.push({ command, args: args === undefined ? undefined : viaJson(args) });
    const handler = handlers[command];
    if (handler === undefined) throw `command ${command} not found`;
    try {
      return viaJson(handler(viaJson(args ?? {})));
    } catch (error) {
      if (error instanceof Error) throw rustError("sql"); // a SQLite error: Rust sends code `sql`
      throw error;
    }
  };
  return { invoke, calls, memory, isOpen: () => db !== null };
}

/** The signer loader of the app (apps/mobile/src/audit-signer.ts), with the real HMAC of @sis/core. */
async function loadSigner(o: Parameters<typeof loadAuditKey>[0]): Promise<AuditSigner> {
  return { version: 1, sign: createHmacSigner(await loadAuditKey(o)) };
}
const randomBytes = (n: number): Uint8Array => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 13) % 251 + 1);

function scratchFile(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "sis-windows-storage-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "sis-pharma.db");
}

const open = (fake: Fake, extra: { vault?: SecretVault; database?: string } = {}): Promise<Storage> =>
  openWindowsStorage({ invoke: fake.invoke, randomBytes, loadAuditSigner: loadSigner, ...extra });

const codeOf = async (work: Promise<unknown>): Promise<string> => {
  try { await work; return "no error"; } catch (e) { return (e as { code?: string }).code ?? `other:${String(e)}`; }
};
const secretCalls = (fake: Fake): Call[] => fake.calls.filter((c) => c.command.startsWith("secret_"));

test("the first open: db_open comes first with no argument, the audit key is made and kept in the vault, no database key is ever named", async (t) => {
  const fake = fakeRust(scratchFile(t));
  const storage = await open(fake);
  assert.deepEqual(fake.calls[0], { command: "db_open", args: undefined }, "no key and no path are sent");
  const key = fake.memory.get(AUDIT_NAME);
  assert.match(key ?? "", /^[0-9a-f]{64}$/);
  for (const call of secretCalls(fake)) {
    assert.deepEqual(Object.keys(call.args ?? {}).sort(), call.command === "secret_set" ? ["name", "value"] : ["name"]);
    assert.ok(!String(call.args?.["name"]).startsWith("dbkey."), "the database key is Rust's alone");
  }
  assert.ok([...fake.memory.keys()].every((name) => name.startsWith("auditkey.") || name.startsWith("auditcp.") || name === "sis.session"));
  await storage.close();
  assert.equal(fake.isOpen(), false);
});

test("the storage works end to end: the owner setup writes a signed audit row and the checkpoint goes to the vault, not to the database", async (t) => {
  const fake = fakeRust(scratchFile(t));
  const storage = await open(fake);
  const ids = await storage.setupFirstOwner({ pharmacy, owner });
  const checkpoint = fake.memory.get(`auditcp.${WINDOWS_DATABASE_NAME}.${ids.pharmacyId}`);
  assert.match(checkpoint ?? "", /^[1-9][0-9]*:[0-9a-f]{64}$/);
  const verdict = await storage.verifyAuditChain({ pharmacyId: ids.pharmacyId, system: true });
  assert.equal(verdict.ok, true);
  assert.ok(verdict.signed >= 1 && verdict.unsigned === 0, "the rows are signed");
  assert.notEqual(verdict.checkpoint, "unavailable", "the checkpoint store of the vault is in use");
  await storage.close();
});

test("a second open of the same database with the same vault reuses the audit key and keeps the data", async (t) => {
  const file = scratchFile(t);
  const memory = new Map<string, string>();
  const first = fakeRust(file, memory);
  const s1 = await open(first);
  const ids = await s1.setupFirstOwner({ pharmacy, owner });
  await s1.close();
  const keyBefore = memory.get(AUDIT_NAME);
  const second = fakeRust(file, memory);
  const s2 = await open(second);
  assert.equal(memory.get(AUDIT_NAME), keyBefore, "the audit key was not replaced");
  assert.ok(!secretCalls(second).some((c) => c.command === "secret_set" && String(c.args?.["name"]) === AUDIT_NAME), "no write of the audit key");
  assert.equal(await s2.hasAnyUser(), true, "the owner written by the first open is still there");
  const verdict = await s2.verifyAuditChain({ pharmacyId: ids.pharmacyId, system: true });
  assert.equal(verdict.ok, true, "the chain written with the first signer checks with the reloaded key");
  assert.ok(verdict.signed >= 1);
  await s2.close();
});

test("a lost audit key with signed rows: key_missing, the database is closed again, and no new key is made (rule 9)", async (t) => {
  const file = scratchFile(t);
  const memory = new Map<string, string>();
  const s1 = await open(fakeRust(file, memory));
  await s1.setupFirstOwner({ pharmacy, owner });
  await s1.close();
  memory.delete(AUDIT_NAME);
  const fake = fakeRust(file, memory);
  const error = await open(fake).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof AuditKeyError && error.code === "key_missing");
  assert.equal(fake.isOpen(), false, "db_close was sent");
  assert.equal(fake.calls.filter((c) => c.command === "db_close").length, 1);
  assert.equal(memory.has(AUDIT_NAME), false, "no key was made over signed rows");
});

test("a damaged stored audit key: key_invalid, nothing opened, the stored value is left as it is", async (t) => {
  const file = scratchFile(t);
  const memory = new Map<string, string>([[AUDIT_NAME, "DAMAGED-VALUE"]]);
  const fake = fakeRust(file, memory);
  const error = await open(fake).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof AuditKeyError && error.code === "key_invalid");
  assert.equal(memory.get(AUDIT_NAME), "DAMAGED-VALUE");
  assert.equal(fake.isOpen(), false);
  assert.ok(!String((error as Error).message).includes("DAMAGED"));
});

test("when Rust refuses to open (no key for an existing file, a wrong key, no Tauri) the error code is kept and no secret is read or written", async (t) => {
  for (const code of ["key_missing", "wrong_key", "key_store_failed", "cipher_unavailable"]) {
    const fake = fakeRust(scratchFile(t), new Map(), { openError: code });
    assert.equal(await codeOf(open(fake)), code);
    assert.deepEqual(fake.calls.map((c) => c.command), ["db_open"], code);
  }
  const noTauri: WindowsInvoke = async () => { throw new TypeError("no tauri here"); };
  const error = await openWindowsStorage({ invoke: noTauri, randomBytes, loadAuditSigner: loadSigner }).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof WindowsDbError && error.code === "bridge_failed");
});

test("the vault that is passed in is the one used for the audit key and the checkpoints; the audit name follows the database name", async (t) => {
  const fake = fakeRust(scratchFile(t));
  const used: string[] = [];
  const inner = createWindowsVault(fake.invoke);
  const spy: SecretVault = {
    get: (ref) => { used.push(`get:${ref.kind}`); return inner.get(ref); },
    set: (ref, value) => { used.push(`set:${ref.kind}`); return inner.set(ref, value); },
    delete: (ref) => { used.push(`delete:${ref.kind}`); return inner.delete(ref); },
  };
  const storage = await open(fake, { vault: spy, database: "other-name.db" });
  await storage.setupFirstOwner({ pharmacy, owner });
  assert.ok(used.includes("get:audit_key") && used.includes("set:audit_key") && used.some((u) => u.endsWith("audit_checkpoint")), used.join(","));
  assert.ok(!used.some((u) => u.endsWith("db_key")), "the database key never goes through the page's vault");
  assert.ok(fake.memory.has("auditkey.other-name.db"));
  await storage.close();
});

test("a bad database name is refused before anything is written", async (t) => {
  const fake = fakeRust(scratchFile(t));
  const error = await open(fake, { database: "bad name/../x" }).then(() => null, (e: unknown) => e);
  assert.ok(error instanceof Error);
  assert.equal(fake.memory.size, 0);
  assert.equal(fake.isOpen(), false, "the database is closed again");
});
