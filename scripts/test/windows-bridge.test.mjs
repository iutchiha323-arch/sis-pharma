// Tests for task 3.18.4.1 (the TypeScript bridge to the five Rust commands of the Windows app).
// They check the TEXT and the wiring: which file imports the Tauri library, that the driver names exactly the five commands of main.rs,
// that it sends no key and no path, and that the new dependency is reviewed. The behavior of the driver is tested in
// packages/db/test/windows-driver.test.ts (a fake invoke). Nothing here starts Tauri, Rust or a window.
// Run: node --test scripts/test/windows-bridge.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const json = (p) => JSON.parse(read(p));
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const walk = (dir, out = []) => {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (![".expo", "android", "dist", "node_modules"].includes(e.name)) walk(rel, out); }
    else if (/\.(ts|tsx|mjs|js)$/.test(e.name)) out.push(rel);
  }
  return out;
};
const NAME = "@tauri-apps/api";
const COMMANDS = ["db_open", "db_exec", "db_query", "db_run", "db_close"];
const driver = read("packages/db/src/windows-driver.ts");
const bridge = read("apps/mobile/src/windows-invoke.ts");

test("the driver names exactly the five commands that main.rs registers, in the same words as commands.rs", () => {
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(noComments(read("apps/windows/app/src/main.rs")))?.[1] ?? "";
  const registered = [...handler.matchAll(/commands::(\w+)/g)].map((m) => m[1]);
  assert.deepEqual(registered, COMMANDS);
  const code = noComments(driver);
  const named = /WINDOWS_DB_COMMANDS = Object\.freeze\(\{([^}]*)\}/.exec(code)?.[1] ?? "";
  assert.deepEqual([...named.matchAll(/"(\w+)"/g)].map((m) => m[1]), COMMANDS);
  assert.deepEqual([...new Set([...code.matchAll(/"(db_\w+)"/g)].map((m) => m[1]))].sort(), [...COMMANDS].sort(), "no other command name appears");
});

test("the Rust error codes listed in the driver are exactly those of DbError::code", () => {
  const rust = noComments(read("apps/windows/db/src/error.rs"));
  const fromRust = [...rust.matchAll(/DbError::\w+(?:\(_\))? => "(\w+)"/g)].map((m) => m[1]);
  const list = /WINDOWS_RUST_ERROR_CODES = \[([\s\S]*?)\] as const/.exec(noComments(driver))?.[1] ?? "";
  const fromDriver = [...list.matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.ok(fromRust.length >= 16);
  assert.deepEqual([...fromDriver].sort(), [...fromRust].sort());
});

test("the driver sends only `sql` and `params`: no key, no path, no file, and it never applies a key itself", () => {
  const code = noComments(driver);
  const sent = [...code.matchAll(/call\(WINDOWS_DB_COMMANDS\.\w+(?:, (\{[^}]*\}))?\)/g)].map((m) => m[1] ?? "");
  assert.ok(sent.filter(Boolean).length >= 3);
  for (const args of sent) for (const name of args.replace(/[{}]/g, "").split(",").map((s) => s.trim().split(":")[0].trim()).filter(Boolean)) {
    assert.ok(name === "sql" || name === "params", `argument ${name}`);
  }
  assert.doesNotMatch(code, /PRAGMA|cipher_version|dbkey|auditkey|password|credential|localStorage|sessionStorage|indexedDB/i);
  assert.doesNotMatch(code, /console\.|print|log\(/, "nothing is printed or logged");
  assert.doesNotMatch(code, /from "(?!\.\/storage\.ts")/, "the only import is the type file of the storage layer");
  assert.doesNotMatch(code, /@tauri-apps|window\.|globalThis|document\./, "the driver is pure: Tauri is passed in");
});

test("the driver drops what Tauri and Rust say, except the SQLite text of a `sql` error", () => {
  const code = noComments(driver);
  assert.doesNotMatch(code, /cause/, "the original error is not kept as a cause");
  assert.match(code, /code === "sql" && sqliteMessage !== undefined \? sqliteMessage/);
  assert.match(code, /const SQL_MESSAGE_LIMIT = 300;/);
});

test("the Windows driver is exported from @sis/db", () => {
  assert.match(read("packages/db/src/index.ts"), /export \* from "\.\/windows-driver\.ts";/);
});

test("only apps/mobile/src/windows-invoke.ts imports the Tauri library; no package of the repository does", () => {
  const files = [...walk("apps"), ...walk("packages"), ...walk("scripts")].filter((f) => !f.startsWith("scripts/test/") && !/(^|\/)test\//.test(f) && f !== "scripts/verify-tauri-api-lib.mjs");
  const users = files.filter((f) => /@tauri-apps\//.test(noComments(read(f))));
  assert.deepEqual(users, ["apps/mobile/src/windows-invoke.ts"]);
  assert.match(noComments(bridge), /import \{ invoke \} from "@tauri-apps\/api\/core";/);
  assert.doesNotMatch(noComments(bridge), /@tauri-apps\/api\/(?!core")|plugin-/, "only the core module is used");
  for (const pkg of ["packages/db", "packages/core", "packages/ui"]) {
    const j = json(`${pkg}/package.json`);
    for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) assert.ok(!(NAME in (j[section] ?? {})), `${pkg} ${section}`);
  }
});

test("the page has no global Tauri object, and the CSP allows the Tauri IPC", () => {
  const conf = json("apps/windows/app/tauri.conf.json");
  assert.notEqual(conf.app.withGlobalTauri, true);
  assert.match(conf.app.security.csp, /connect-src[^;]*\bipc:/);
  assert.match(conf.app.security.csp, /connect-src[^;]*http:\/\/ipc\.localhost/);
});

test("task 3.18.4.4 wired the bridge: exactly two files import it, and the not-ready code is gone", () => {
  const users = walk("apps/mobile").filter((f) => f !== "apps/mobile/src/windows-invoke.ts" && /windows-invoke/.test(noComments(read(f))));
  assert.deepEqual(users.sort(), ["apps/mobile/src/secret-store.web.ts", "apps/mobile/src/windows-storage.ts"]);
  assert.doesNotMatch(noComments(read("apps/mobile/src/database.web.ts")), /windows_database_not_ready/);
  assert.match(noComments(read("apps/mobile/src/windows-storage.ts")), /connectWindowsDriver|openWindowsStorage\(/);
});

test("the dependency is in apps/mobile as a plain range, reviewed with a license, and the policy lists the combined license text", () => {
  const spec = json("apps/mobile/package.json").dependencies?.[NAME];
  assert.match(String(spec), /^\^2\.\d+\.\d+$/, "a caret range of major version 2 (the Rust tauri crate is 2.x)");
  const manifest = json("docs/security/dependency-review.json");
  const entry = manifest.dependencies.find((e) => e.ecosystem === "npm" && e.name === NAME);
  assert.ok(entry, "listed in dependency-review.json");
  assert.deepEqual(entry.specs, [spec]);
  assert.equal(entry.scope, "runtime");
  assert.ok(entry.reason.length >= 10 && /3\.18\.4\.1/.test(entry.reason));
  assert.ok(manifest.policy.allowedLicenses.includes(entry.license));
  const parts = entry.license.split(/\s+(?:OR|AND)\s+/);
  for (const part of parts) assert.ok(manifest.policy.allowedLicenses.includes(part), `${part} is allowed on its own`);
  assert.ok(existsSync(join(ROOT, "docs/security/TAURI-API-LIBRARY.md")));
  assert.match(read("docs/security/DEPENDENCIES.md"), /`@tauri-apps\/api`/);
});

test("the version in the lockfile is a release of major version 2 and the review document says it passed", () => {
  const lock = read("pnpm-lock.yaml");
  const importer = /\n {2}apps\/mobile:\n[\s\S]*?(?=\n {2}\S|$)/.exec(lock)?.[0] ?? "";
  const resolved = /'@tauri-apps\/api':\n\s+specifier: (\S+)\n\s+version: (\d+\.\d+\.\d+)/.exec(importer);
  assert.ok(resolved, "apps/mobile resolves it in pnpm-lock.yaml");
  assert.equal(resolved[1], json("apps/mobile/package.json").dependencies[NAME]);
  assert.match(resolved[2], /^2\./);
  const doc = read("docs/security/TAURI-API-LIBRARY.md");
  assert.match(doc, /^# Tauri JavaScript library \(task 3\.18\.4\.1\)/);
  assert.doesNotMatch(doc, /- FAIL:/);
  assert.match(doc, /Not verified \(said plainly\)/);
  assert.ok(doc.includes(`${NAME}\` ${resolved[2]} `), "the document names the version of the lockfile");
});
