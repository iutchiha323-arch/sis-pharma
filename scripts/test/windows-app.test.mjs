// Tests for task 3.18.1 (the first Windows app: Tauri 2 window with the web export inside). Task 3.18.2 added the database commands: the rules for them are in windows-db.test.mjs.
// They check the TEXT of the workflow, the Rust files, the config and the wiring. They do NOT run Rust, Tauri or a window:
// the real test is the workflow `Windows app` on a Windows runner, and then a real Windows PC.
// Run: node --test scripts/test/windows-app.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { review } from "../cargo-licenses.mjs";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const wf = read(".github/workflows/windows-app.yml");
const ci = read(".github/workflows/ci.yml");
const rust = read("apps/windows/app/src/main.rs");
const conf = JSON.parse(read("apps/windows/app/tauri.conf.json"));
const usesOf = (text) => [...text.matchAll(/^\s*-?\s*uses:\s*([^\s@]+)@(\S+)/gm)].map((m) => ({ action: m[1], ref: m[2] }));

test("the workflow is manual only, read-only and secret-free; the export runs on Linux and the program on Windows", () => {
  const on = /^on:\n((?:[ \t]+.*\n)+)/m.exec(wf)?.[1] ?? "";
  assert.deepEqual(on.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")), ["workflow_dispatch:"]);
  assert.match(wf, /^permissions:\n\s+contents: read\n/m);
  assert.doesNotMatch(wf, /secrets\./);
  assert.doesNotMatch(wf, /pull_request_target/);
  assert.equal((wf.match(/runs-on: ubuntu-latest/g) ?? []).length, 1);
  assert.equal((wf.match(/runs-on: windows-latest/g) ?? []).length, 1);
  assert.equal((wf.match(/timeout-minutes: \d+/g) ?? []).length, 2, "every job has a timeout");
  assert.match(wf, /needs: web-export/);
});

test("every action is pinned to a major version and equals the version ci.yml uses when ci.yml uses it", () => {
  const ciVersions = new Map(usesOf(ci).map((u) => [u.action, u.ref]));
  const used = usesOf(wf);
  for (const u of used) {
    assert.match(u.ref, /^v\d+$/, `${u.action} must be pinned to a major version`);
    if (ciVersions.has(u.action)) assert.equal(u.ref, ciVersions.get(u.action), `${u.action} differs from ci.yml`);
  }
  assert.deepEqual([...new Set(used.map((u) => u.action))].sort(),
    ["actions/checkout", "actions/download-artifact", "actions/setup-node", "actions/upload-artifact", "pnpm/action-setup"]);
});

test("the web export is built first, handed over as an artifact, and the program is built with the pages inside", () => {
  assert.match(wf, /pnpm --filter @sis\/mobile web:export/);
  assert.match(wf, /pnpm install --frozen-lockfile/);
  assert.ok(wf.indexOf("web:export") < wf.indexOf("download-artifact"));
  assert.match(wf, /path: apps\/mobile\/dist/);
  assert.ok(wf.indexOf("download-artifact") < wf.indexOf("cargo build"));
  assert.match(wf, /cargo build --release --features custom-protocol --manifest-path apps\/windows\/Cargo\.toml -p sis-windows-app/);
  assert.match(wf, /OPENSSL_SRC_PERL: C:\/Strawberry\/perl\/bin\/perl\.exe/);
  assert.match(wf, /node scripts\/make-spike-icon\.mjs apps\/windows\/app\/icons\/icon\.ico/);
  assert.match(wf, /scripts\/cargo-licenses\.mjs/);
});

test("the workflow says honestly that the program is unsigned and was not started", () => {
  assert.match(wf, /NOT signed/);
  assert.match(wf, /It was NOT started/);
  assert.doesNotMatch(wf, /Start-Process|\.exe'?\s*--|signtool/i, "the runner never starts the program; nothing is signed");
});

test("the Tauri config shows the web export, opens no outside address and keeps a strict policy", () => {
  assert.equal(conf.build.frontendDist, "../../mobile/dist");
  assert.equal(conf.bundle.active, false);
  const csp = conf.app.security.csp;
  assert.match(csp, /^default-src 'self';/);
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval'/, "the Argon2id WebAssembly needs this one word");
  assert.doesNotMatch(csp, /'unsafe-eval'/);
  assert.doesNotMatch(csp, /script-src[^;]*'unsafe-inline'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /https?:\/\/(?!ipc\.localhost)/, "no outside address");
  assert.doesNotMatch(csp, /\*/);
  assert.notEqual(conf.app.withGlobalTauri, true);
  assert.equal(conf.app.windows.length, 1);
  assert.notEqual(conf.app.windows[0].label, "other");
});

test("the Rust program has no key, no printing, no unsafe code and no file access of its own; the commands are only in commands.rs", () => {
  assert.doesNotMatch(rust, /#\[tauri::command/, "commands are written in commands.rs, not in main.rs");
  assert.match(rust, /mod commands;/);
  assert.doesNotMatch(rust, /\bunsafe\b/);
  assert.doesNotMatch(rust, /["'][0-9a-f]{64}["']/i);
  assert.doesNotMatch(rust, /println!|eprintln!|dbg!|std::fs|File::/);
  assert.match(rust, /sis_cipher_check::build_cipher_version\(\)/);
  assert.match(rust, /windows_subsystem = "windows"/);
  assert.match(rust, /tauri::generate_context!\(\)/);
});

test("the crates: one Tauri program, SQLCipher code reused from the spike by path, the custom-protocol feature, no new plain SQLite", () => {
  const ws = read("apps/windows/Cargo.toml");
  assert.match(ws, /members = \["app", "db", "keystore"\]/);
  const m = read("apps/windows/app/Cargo.toml");
  assert.match(m, /name = "sis-windows-app"/);
  assert.match(m, /sis-cipher-check = \{ path = "\.\.\/\.\.\/windows-spike\/cipher-check" \}/);
  assert.match(m, /sis-windows-db = \{ path = "\.\.\/db" \}/);
  assert.match(m, /custom-protocol = \["tauri\/custom-protocol"\]/);
  assert.doesNotMatch(m, /rusqlite|"bundled"/);
  assert.match(read("apps/windows-spike/cipher-check/Cargo.toml"), /bundled-sqlcipher-vendored-openssl/);
  assert.match(read("apps/windows/app/build.rs"), /tauri_build::build\(\)/);
});

test("our new crate is not listed as a third-party package, and a missing license is still refused", () => {
  const meta = { packages: [{ name: "sis-windows-app", version: "0.0.1", license: null }, { name: "x", version: "1.0.0", license: "MIT" }] };
  assert.deepEqual(review(meta).rows.map((r) => r.name), ["x"]);
  assert.equal(review({ packages: [{ name: "y", version: "1.0.0", license: null }] }).problems.length, 1);
});

test("Rust output and generated files of the app are git-ignored", () => {
  const ignored = new Set(read(".gitignore").split("\n").map((l) => l.trim()));
  for (const rule of ["apps/windows/target/", "apps/windows/app/icons/", "apps/windows/app/gen/"]) assert.ok(ignored.has(rule), rule);
});

test("the app knows it is Windows through one function, and the browser database still refuses to open inside the Windows app (3.18.4.4: Windows has its own)", () => {
  assert.match(read("apps/mobile/src/platform.ts"), /platformFromOs\(Platform\.OS, windowsShellOf\(globalThis\)\)/);
  const web = noComments(read("apps/mobile/src/database.web.ts"));
  assert.match(web, /import \{ windowsShellOf \} from "@sis\/ui";/);
  assert.match(web, /if \(windowsShellOf\(globalThis\)\) throw new Error\("windows_browser_database_refused"\);/);
  assert.doesNotMatch(web, /windows_database_not_ready/, "task 3.18.4.4 removed the not-ready code");
  const connect = web.slice(web.indexOf("export async function connect"));
  const open = web.slice(web.indexOf("export async function openAppStorage"));
  assert.ok(connect.indexOf("refuseInWindowsApp();") > 0 && connect.indexOf("refuseInWindowsApp();") < connect.indexOf("SQLite.openDatabaseAsync"), "connect refuses before opening anything");
  const windowsBranch = "if (windowsShellOf(globalThis)) return openWindowsAppStorage(name);";
  assert.ok(open.indexOf(windowsBranch) > 0 && open.indexOf(windowsBranch) < open.indexOf("openWebDriver("), "inside the Windows app openAppStorage hands over to the Windows database before the browser database can open");
  assert.doesNotMatch(web, /\b(encrypted|encrypt|cipher)\b/i, "the web file never claims encryption");
  assert.match(noComments(read("apps/mobile/src/database.ts")), /openEncryptedDriver\(/, "Android is unchanged");
  assert.doesNotMatch(read("apps/mobile/src/database.ts"), /windowsShellOf/);
});

test("the failed-open screen shows the limits notice, and the notice has its own Windows title", () => {
  const app = read("apps/mobile/App.tsx");
  assert.match(app, /import \{ WebLimitNotice \} from "\.\/src\/auth\/WebLimitNotice";/);
  const failed = app.slice(app.indexOf('phase.name === "failed"'), app.indexOf('phase.name === "loading"'));
  assert.ok(failed.indexOf("<WebLimitNotice />") > 0 && failed.indexOf("<WebLimitNotice />") < failed.indexOf("<NoticeCard"));
  const n = noComments(read("apps/mobile/src/auth/WebLimitNotice.tsx"));
  assert.match(n, /currentPlatform === "windows" \? words\.windowsTitle : words\.title/);
  assert.doesNotMatch(n, /[؀-ۿ]/);
});

test("the only Tauri npm dependency is the reviewed @tauri-apps/api (task 3.18.4.1: the commands exist now); 3.18.1 added none", () => {
  const deps = Object.keys(JSON.parse(read("apps/mobile/package.json")).dependencies);
  assert.deepEqual(deps.filter((d) => /tauri/i.test(d)), ["@tauri-apps/api"], "no Tauri plugin and no other Tauri package; the rules of the bridge are in windows-bridge.test.mjs");
});

test("the Windows documents state the status plainly and claim nothing that was not run", () => {
  const doc = read("docs/windows/WINDOWS-APP.md");
  assert.match(doc, /^STATUS: 3\.18\.1, 3\.18\.2 and 3\.18\.3 are code complete\. NOT built on Windows yet\. NOT run on a real PC\./m);
  for (const part of ["3.18.1", "3.18.2", "3.18.3", "3.18.4", "3.18.5"]) assert.ok(doc.includes(`| ${part} |`), part);
  assert.match(doc, /Not verified/i);
  assert.doesNotMatch(doc, /database (is|are) encrypted on Windows|works on Windows 1[01]/i);
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /## Stage 3\.18 - first Windows app \(3\.18\.1, 3\.18\.2 AND 3\.18\.3 CODE COMPLETE; NOT BUILT ON WINDOWS; REAL PC NOT TESTED\)/);
  assert.match(read("docs/windows/WINDOWS-FRAMEWORK.md"), /Cargo\.lock` is still NOT committed/, "the 3.17 record is not rewritten");
});
