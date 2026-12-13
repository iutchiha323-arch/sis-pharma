// Task 2.9.1.4. The leak scan. Three kinds of proof that no secret ends up where it must not:
//   A. the CODE: no secret written in a source file, nothing but secret-store.ts touches the device store, names are built in one place,
//      nothing is logged except stable codes;
//   B. the REPOSITORY: no key, keystore, database or .env file is tracked, and the files that must stay out are ignored;
//   C. RUNTIME: every failure of the vault, the database key, the audit key, the checkpoint and the session token is forced with
//      real-looking secret values in play, and neither an error (message, stack, JSON) nor anything printed contains one,
//      and the database file holds no key and no session token.
// What the scan accepts without complaint is listed in docs/security/SECRETS-INVENTORY.md section 3. Test only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import {
  AuditKeyError, EncryptionError, createSecretVault, loadAuditKey, openEncryptedDriver, openStorage, readSessionToken, secretName,
  vaultCheckpointStore, vaultKeyStore,
  type AuditSigner, type RawSecretStore, type SqlDriver,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { createSessionService } from "../../core/src/session.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".expo", "coverage", "android", "build", ".gradle"]);

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}
const rel = (file: string): string => relative(ROOT, file).split(sep).join("/");
const ALL = walk(ROOT).map((f) => ({ path: rel(f), full: f }));
const text = (full: string): string => readFileSync(full, "utf8");

const isTest = (p: string): boolean => /(^|\/)test\//.test(p) || /\.test\.(ts|tsx|mjs)$/.test(p);
const isCode = (p: string): boolean => /\.(ts|tsx|js|mjs|kt|java)$/.test(p);
/** Source that ships in the app: not a test, not a document, not the generated SQL bundle. */
const isShipped = (p: string): boolean =>
  isCode(p) && !isTest(p) && p !== "packages/db/src/migrations.generated.ts" && /^(apps|packages|scripts)\//.test(p);

/** The source without its comments (strings are kept). Good enough for a scan: a comment may mention a name, a string may not hold a secret. */
function stripComments(src: string): string {
  let out = "";
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    const d = src[i + 1];
    if (c === "/" && d === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && d === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") out += "\n"; i++; }
      i += 2;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      out += c;
      i++;
      while (i < src.length && src[i] !== c) {
        if (src[i] === "\\") { out += src[i]!; i++; }
        if (i < src.length) { out += src[i]!; i++; }
      }
      out += c;
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const shipped = ALL.filter((f) => isShipped(f.path)).map((f) => ({ ...f, code: stripComments(text(f.full)) }));

test("A0: the scan sees the code it is meant to scan (an empty scan proves nothing)", () => {
  const paths = shipped.map((f) => f.path);
  for (const must of [
    "apps/mobile/src/secret-store.ts", "apps/mobile/src/database.ts", "apps/mobile/src/session.ts", "apps/mobile/src/verify.ts",
    "packages/db/src/secret-vault.ts", "packages/db/src/encryption.ts", "packages/db/src/audit-key.ts", "packages/core/src/session.ts",
  ]) assert.ok(paths.includes(must), `not scanned: ${must}`);
  assert.ok(shipped.length >= 30, `only ${shipped.length} files scanned`);
  assert.ok(!stripComments("// \"x\"\nconst a = \"//not a comment\"; /* c */ b").includes("x\"\n"), "the comment stripper works");
  assert.ok(stripComments("const a = \"//kept\";").includes("//kept"), "a string is kept whole");
});

// ---------------------------------------------------------------- A. the code

test("A1: nothing but apps/mobile/src/secret-store.ts uses the device secret store", () => {
  // `KeyStore` of @sis/db is an interface of ours and is not matched: only the platform's own stores are.
  const users = shipped.filter((f) => /expo-secure-store|\bSecureStore\b|react-native-keychain|expo-keychain|AndroidKeyStore/.test(f.code)).map((f) => f.path);
  assert.deepEqual(users, ["apps/mobile/src/secret-store.ts"]);
});

test("A2: the names of the secrets are built in secret-vault.ts only", () => {
  const NAME = /(dbkey|auditkey|auditcp)\.|sis\.session/;
  const builders = shipped.filter((f) => NAME.test(f.code)).map((f) => f.path);
  assert.deepEqual(builders, ["packages/db/src/secret-vault.ts"]);
});

test("A3: no secret-shaped value is written in a shipped source file", () => {
  const ALLOWED_REFERENCE = new Set(["apps/mobile/src/verify-argon2.ts"]); // the public Argon2 test vector and the test password (inventory section 3)
  const rules: Array<[string, RegExp, boolean]> = [
    ["a 64-character hex literal (a key?)", /["'`][0-9a-f]{64}["'`]/i, true],
    ["a 43-character token literal (a session token?)", /["'`][A-Za-z0-9_-]{43}["'`]/, true],
    ["a literal password, secret, key or token", /\b(password|passwd|secret|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|store[_-]?password|key[_-]?password)\b["']?\s*[:=]\s*["'`][^"'`\s$]{6,}["'`]/i, true],
  ];
  const hits: string[] = [];
  for (const f of shipped) {
    for (const [label, pattern, allowReference] of rules) {
      if (allowReference && ALLOWED_REFERENCE.has(f.path)) continue;
      if (pattern.test(f.code)) hits.push(`${f.path}: ${label}`);
    }
  }
  assert.deepEqual(hits, []);
});

test("A4: nothing that looks like a private key or a service token is anywhere in the repository (code, tests, documents, workflows)", () => {
  const rules: Array<[string, RegExp]> = [
    ["a private key block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
    ["a GitHub token", /\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/],
    ["an AWS access key", /\bAKIA[0-9A-Z]{16}\b/],
    ["a secret key of an API (sk-...)", /\bsk-[A-Za-z0-9_-]{24,}/],
    ["a Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
    ["a Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
    ["a JSON web token", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
    ["credentials inside a URL", /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"']+:[^\s/@"']{3,}@[^\s/"']+/i],
  ];
  const textual = ALL.filter((f) => /\.(ts|tsx|js|mjs|kt|java|json|yml|yaml|md|sql|gradle|properties|toml|txt|py|sh|example)$/.test(f.path) || /(^|\/)\.[a-z]+(\.example)?$/.test(f.path))
    .filter((f) => f.path !== "pnpm-lock.yaml" && !f.path.endsWith("/pnpm-lock.yaml"));
  const hits: string[] = [];
  for (const f of textual) {
    const body = text(f.full);
    for (const [label, pattern] of rules) if (pattern.test(body)) hits.push(`${f.path}: ${label}`);
  }
  assert.deepEqual(hits, []);
});

test("A5: only reviewed places print or log, and what they print is a stable code, never a value", () => {
  const SENSITIVE = /key|token|secret|password|hash|hmac|value|credential|checkpoint|\.message|\.stack|JSON\.stringify/i;
  const calls: Array<{ path: string; call: string }> = [];
  for (const f of shipped) {
    const pattern = /\b(console\.(?:log|info|warn|error|debug|trace)|logger\.(?:debug|info|warn|error)|log\.(?:debug|info|warn|error))\s*\(/g;
    for (let m = pattern.exec(f.code); m; m = pattern.exec(f.code)) {
      let depth = 1;
      let end = m.index + m[0].length;
      while (end < f.code.length && depth > 0) { const ch = f.code[end]!; if (ch === "(") depth++; else if (ch === ")") depth--; end++; }
      calls.push({ path: f.path, call: f.code.slice(m.index, end) });
    }
  }
  // A new call anywhere else must be reviewed (does it carry a value?) and added here on purpose.
  // Task 3.18.4.4: the Windows storage logs the same line as Android (the same audit failure hook), so it is reviewed here too.
  assert.deepEqual(calls.map((c) => c.path).sort(), ["apps/mobile/src/database.ts", "apps/mobile/src/windows-storage.ts"]);
  for (const { call } of calls) {
    assert.ok(/error\.code/.test(call), "it logs the error code");
    assert.ok(!SENSITIVE.test(call), `the logged text mentions something sensitive: ${call}`);
  }
});

test("A6: the verify screen shows error messages, and every error that can reach it carries no value (codes only)", () => {
  // verify.ts prints `error.message`. That is safe only because of the rule tested in section C: no vault, key or session error has a value in it.
  const verify = shipped.find((f) => f.path === "apps/mobile/src/verify.ts");
  assert.ok(verify);
  assert.ok(/error\.message/.test(verify.code), "this test follows the verify screen: update it if the screen changes");
});

// ---------------------------------------------------------------- B. the repository

function tracked(): string[] | null {
  try {
    return execFileSync("git", ["-C", ROOT, "ls-files"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 20_000 }).split("\n").filter(Boolean);
  } catch {
    return null; // not a git checkout (a zip): the ignore rules below are still checked
  }
}

test("B1: no key, keystore, database or .env file is tracked by git", (t) => {
  const files = tracked();
  if (files === null) { t.skip("not a git checkout"); return; }
  const forbidden = /(^|\/)\.env(\..+)?$|\.(keystore|jks|db|sqlite|sqlite3|pem|p12|pfx|key|p8)$|(^|\/)(id_rsa|id_ed25519)$/;
  assert.deepEqual(files.filter((f) => forbidden.test(f) && !/(^|\/)\.env\.example$/.test(f)), []);
});

test("B2: .gitignore keeps secrets and databases out, and .env.example holds no secret", () => {
  const ignored = new Set(text(join(ROOT, ".gitignore")).split("\n").map((l) => l.trim()).filter(Boolean));
  for (const rule of [".env", ".env.*", "*.keystore", "*.jks", "*.db", "*.sqlite", "!.env.example", "apps/mobile/android/"]) {
    assert.ok(ignored.has(rule), `.gitignore lacks ${rule}`);
  }
  const names = text(join(ROOT, ".env.example")).split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).map((l) => l.split("=")[0]);
  assert.deepEqual(names, ["NODE_ENV", "LOG_LEVEL"]);
});

// ---------------------------------------------------------------- C. runtime

// Real-looking values: if one of them shows up in an error or in the output, this test fails.
const DB = "sis-pharma.db";
const DB_KEY = "5e".repeat(32);
const AUDIT_KEY = "7c".repeat(32);
const SESSION = "Zq9".repeat(14) + "Y"; // 43 characters
const POINT_HMAC = "9d".repeat(32);
const POINT = `12:${POINT_HMAC}`;
const MARK = "LEAKME-8f3a-do-not-print";
const SECRETS = [DB_KEY, AUDIT_KEY, SESSION, POINT_HMAC, MARK];
const NAMES = [`dbkey.${DB}`, `auditkey.${DB}`, `auditcp.${DB}`, "sis.session"];
const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const SIGNER: AuditSigner = { version: 1, sign: createHmacSigner(AUDIT_KEY) };

/** Every text an error can show: message, name, code, stack, String(), JSON (own properties), and its cause. */
function everything(error: unknown, seen = new Set<unknown>()): string {
  if (error === null || error === undefined || seen.has(error)) return "";
  seen.add(error);
  if (typeof error !== "object") return String(error);
  const e = error as Error & { cause?: unknown };
  let json = "";
  try { json = JSON.stringify(error, Object.getOwnPropertyNames(error)); } catch { /* circular: the other forms cover it */ }
  return [e.message, e.name, (e as { code?: string }).code, e.stack, String(error), json, everything(e.cause, seen)].join("\n");
}

function assertClean(label: string, output: string, names: boolean): void {
  for (const secret of SECRETS) {
    assert.ok(!output.includes(secret), `${label}: shows a secret (${secret.slice(0, 6)}…)`);
    assert.ok(!output.includes(secret.slice(0, 16)), `${label}: shows the start of a secret (${secret.slice(0, 6)}…)`);
  }
  if (names) for (const name of NAMES) assert.ok(!output.includes(name), `${label}: shows the name of a secret (${name})`);
}

type Op = "get" | "set" | "delete";
function fakeStore(seeded: Record<string, string> = {}) {
  const values = new Map<string, string>(Object.entries(seeded));
  const control = { failing: (_op: Op, _name: string): boolean => false, dropWrites: false };
  // A real platform error often repeats what it was asked to store: the vault must not pass it on.
  const raw: RawSecretStore = {
    get: async (name) => { if (control.failing("get", name)) throw new Error(`cannot read ${name}: ${[...values.values()].join(" ")} ${MARK}`); return values.get(name); },
    set: async (name, value) => { if (control.failing("set", name)) throw new Error(`cannot write ${name}=${value} ${MARK}`); if (!control.dropWrites) values.set(name, value); },
    delete: async (name) => { if (control.failing("delete", name)) throw new Error(`cannot delete ${name} ${MARK}`); values.delete(name); },
  };
  return { raw, values, control, vault: createSecretVault(raw) };
}

function sqliteDriver(db: DatabaseSync): SqlDriver {
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => undefined,
  };
}
const randomBytes = (n: number): Uint8Array => globalThis.crypto.getRandomValues(new Uint8Array(n));

/** Runs `work` while recording everything the code prints. Restores the console even if `work` throws. */
async function captured<T>(work: () => Promise<T>): Promise<{ result: T; printed: string }> {
  const lines: string[] = [];
  const names = ["log", "info", "warn", "error", "debug", "trace"] as const;
  const original = Object.fromEntries(names.map((n) => [n, console[n]]));
  for (const n of names) console[n] = (...args: unknown[]) => { lines.push(args.map((a) => (typeof a === "string" ? a : everything(a))).join(" ")); };
  try {
    return { result: await work(), printed: lines.join("\n") };
  } finally {
    for (const n of names) console[n] = original[n] as never;
  }
}

test("C1: every failure of the vault is a code: no value, no name, no message of the platform, in any form of the error", async () => {
  const kinds = [
    { kind: "db_key", database: DB, value: DB_KEY, other: "11".repeat(32) },
    { kind: "audit_key", database: DB, value: AUDIT_KEY, other: "22".repeat(32) },
    { kind: "audit_checkpoint", database: DB, pharmacyId: "00000000-03e8-79a7-b5c6-ad83af97a83f", value: POINT, other: `13:${"33".repeat(32)}` },
    { kind: "session_token", value: SESSION, other: "Y".repeat(43) },
  ] as const;
  const collected: string[] = [];
  const collect = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { collected.push(everything(e)); } };

  for (const k of kinds) {
    const ref = k.kind === "audit_checkpoint" ? { kind: k.kind, database: k.database, pharmacyId: k.pharmacyId }
      : k.kind === "session_token" ? { kind: k.kind } : { kind: k.kind, database: k.database };
    const name = secretName(ref);
    // a damaged stored value, then a value of the wrong format
    await collect(() => fakeStore({ [name]: `${MARK}-damaged` }).vault.get(ref));
    await collect(() => fakeStore().vault.set(ref, `${MARK}-bad-format`));
    // a store that fails on every operation, with the stored secret in the platform's own message
    for (const op of ["get", "set", "delete"] as const) {
      const s = fakeStore({ [name]: k.value });
      s.control.failing = (o) => o === op;
      await collect(() => (op === "get" ? s.vault.get(ref) : op === "set" ? s.vault.set(ref, k.other) : s.vault.delete(ref)));
    }
    // a store that loses what is written
    const lossy = fakeStore();
    lossy.control.dropWrites = true;
    await collect(() => lossy.vault.set(ref, k.value));
    // a value that exists and differs (keys), and a delete that is not allowed (keys)
    await collect(() => fakeStore({ [name]: k.value }).vault.set(ref, k.other));
    await collect(() => fakeStore({ [name]: k.value }).vault.delete(ref));
    // a bad reference
    await collect(() => fakeStore().vault.get({ ...ref, database: `bad name ${MARK}`, pharmacyId: `../${MARK}` } as never));
  }
  assert.ok(collected.length >= 20, `only ${collected.length} failures were produced`);
  for (const text of collected) assertClean("vault error", text, true);
});

test("C2: the database key, the audit key, the checkpoint and the session token: every failure path shows no secret, in errors or in what is printed", async () => {
  const collected: string[] = [];
  const collect = async (work: () => Promise<unknown>) => { try { await work(); } catch (e) { collected.push(everything(e)); } };
  const cipher = (opens: boolean): SqlDriver => ({
    exec: async () => undefined, run: async () => ({ changes: 0 }), close: async () => undefined,
    all: async (sql) => { if (/cipher_version/.test(sql)) return [{ cipher_version: "4.5.0" }]; if (!opens) throw new Error(`not a database (${DB_KEY})`); return [{ c: 1 }]; },
  });
  const dbKeys = (s: ReturnType<typeof fakeStore>) => vaultKeyStore(s.vault, { kind: "db_key", database: DB }, () => new EncryptionError("key_invalid"));
  const auditKeys = (s: ReturnType<typeof fakeStore>) => vaultKeyStore(s.vault, { kind: "audit_key", database: DB }, () => new AuditKeyError("key_invalid"));
  const open = (s: ReturnType<typeof fakeStore>, o: { exists: boolean; opens?: boolean }) =>
    openEncryptedDriver({ connect: async () => cipher(o.opens ?? true), databaseExists: async () => o.exists, keyStore: dbKeys(s), randomBytes });
  const signedRows: SqlDriver = {
    exec: async () => undefined, run: async () => ({ changes: 0 }), close: async () => undefined,
    all: async (sql) => (/table_info/.test(sql) ? [{ name: "hmac" }] : [{ x: 1 }]),
  };

  const { printed } = await captured(async () => {
    await collect(() => open(fakeStore(), { exists: true }));                                       // key_missing
    await collect(() => open(fakeStore({ [`dbkey.${DB}`]: `${MARK}-damaged` }), { exists: true }));  // key_invalid
    await collect(() => open(fakeStore({ [`dbkey.${DB}`]: DB_KEY }), { exists: true, opens: false })); // wrong_key
    const broken = fakeStore(); broken.control.failing = (op) => op === "set";
    await collect(() => open(broken, { exists: false }));                                           // store_failed on a new key
    const lossy = fakeStore(); lossy.control.dropWrites = true;
    await collect(() => open(lossy, { exists: false }));                                            // key_invalid: not kept
    await collect(() => loadAuditKey({ driver: signedRows, keyStore: auditKeys(fakeStore()), randomBytes })); // key_missing
    await collect(() => loadAuditKey({ driver: signedRows, keyStore: auditKeys(fakeStore({ [`auditkey.${DB}`]: `${MARK}-damaged` })), randomBytes }));
    const noRead = fakeStore({ "sis.session": SESSION }); noRead.control.failing = (op) => op === "get";
    await collect(() => readSessionToken(noRead.vault));
    // a damaged session token is read as "no token": nothing is thrown, nothing is printed
    assert.equal(await readSessionToken(fakeStore({ "sis.session": `${MARK}-damaged` }).vault), null);

    // the storage layer with checkpoint stores that are damaged or fail, wired as database.ts wires onAuditFailure
    for (const mode of ["damaged", "get", "set"] as const) {
      const s = fakeStore();
      const storage = await openStorage(sqliteDriver(new DatabaseSync(":memory:")), {
        now: () => 1_000, audit: SIGNER, auditCheckpoints: vaultCheckpointStore(s.vault, DB),
        onAuditFailure: (error) => console.warn(`[audit] event not recorded (${error.code})`),
      });
      const { pharmacyId } = await storage.setupFirstOwner({
        pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
      });
      const sys = { pharmacyId, system: true as const };
      if (mode === "damaged") s.values.set(`auditcp.${DB}.${pharmacyId}`, `${MARK}-damaged`);
      else s.control.failing = (op, name) => op === mode && name.startsWith("auditcp.");
      await collect(() => storage.transaction(sys, (tx) => tx.audit({ action: "leak.test" })));
      const verification = await storage.verifyAuditChain(sys);
      collected.push(JSON.stringify(verification)); // what the screen shows about the chain
    }
  });

  assert.ok(collected.length >= 8);
  for (const t of collected) assertClean("error or result", t, false);
  assert.ok(/\[audit\] event not recorded \([a-z_]+\)/.test(printed), "the reporting path was exercised");
  assertClean("printed output", printed, true);
});

test("C3: the database file holds no database key, no audit key and no session token (only the token's hash)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "sis-leak-"));
  try {
    const file = join(dir, "leak.db");
    const db = new DatabaseSync(file);
    const s = fakeStore();
    const storage = await openStorage(sqliteDriver(db), { now: () => 1_000, audit: SIGNER, auditCheckpoints: vaultCheckpointStore(s.vault, DB) });
    const { pharmacyId, userId } = await storage.setupFirstOwner({
      pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
    });
    // The session service of the app, with a source of randomness that produces a known token, so the search below is meaningful.
    const fixed = Uint8Array.from({ length: 32 }, (_, i) => (i * 37 + 11) & 255);
    const service = createSessionService({ store: storage, randomBytes: () => fixed });
    const started = await service.start({ id: userId, pharmacyId });
    assert.match(started.token, /^[A-Za-z0-9_-]{43}$/);
    await s.vault.set({ kind: "session_token" }, started.token);
    await storage.transaction({ pharmacyId, system: true }, (tx) => tx.audit({ action: "leak.test" }));
    db.close();

    const bytes = readFileSync(file);
    const forbidden: Array<[string, Buffer]> = [
      ["the session token", Buffer.from(started.token, "utf8")],
      ["the database key (hex)", Buffer.from(DB_KEY, "utf8")],
      ["the audit key (hex)", Buffer.from(AUDIT_KEY, "utf8")],
      ["the audit key (raw bytes)", Buffer.from(AUDIT_KEY, "hex")],
      ["the database key (raw bytes)", Buffer.from(DB_KEY, "hex")],
    ];
    for (const [label, needle] of forbidden) assert.equal(bytes.includes(needle), false, `the database file contains ${label}`);
    // and the search can find something: the same method finds what is meant to be there
    assert.equal(bytes.includes(Buffer.from("owner", "utf8")), true, "the search itself works");
    const stored = new DatabaseSync(file, { readOnly: true });
    const hashes = stored.prepare("SELECT token_hash FROM user_sessions").all() as Array<{ token_hash: string }>;
    stored.close();
    assert.equal(hashes.length, 1);
    assert.match(hashes[0]!.token_hash, /^[0-9a-f]{64}$/);
    assert.notEqual(hashes[0]!.token_hash, started.token);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
