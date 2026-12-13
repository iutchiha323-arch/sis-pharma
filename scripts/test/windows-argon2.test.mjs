// Tests for task 3.18.4.3 (the Argon2id engine of the Windows app is the web engine, hash-wasm, inside the WebView; nothing in Rust).
// They check the TEXT and the wiring, and they run the REAL installed library in a child process that cannot call eval or new Function
// (the rule of the window's Content-Security-Policy). They do NOT start Tauri, WebView2 or Windows.
// Run: node --test scripts/test/windows-argon2.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const webFile = noComments(read("apps/mobile/src/argon2.web.ts"));
const doc = read("docs/security/ARGON2ID-WINDOWS.md");

test("the Windows window shows the web export, and Metro picks argon2.web.ts there: there is no separate Windows engine file", () => {
  const files = readdirSync(join(ROOT, "apps/mobile/src")).filter((f) => f.startsWith("argon2"));
  assert.deepEqual(files.sort(), ["argon2.ts", "argon2.web.ts"]);
  const wf = read(".github/workflows/windows-app.yml");
  assert.match(wf, /pnpm --filter @sis\/mobile web:export/);
  assert.match(read("apps/windows/app/tauri.conf.json"), /"frontendDist": "\.\.\/\.\.\/mobile\/dist"/);
  assert.match(webFile, /from "hash-wasm"/);
  assert.match(webFile, /createWasmEngine\(run\)/);
  assert.match(webFile, /secureRandomBytes\(/);
  assert.doesNotMatch(webFile, /Math\.random|__TAURI|invoke|@tauri-apps/);
});

test("the Windows files of the app (bridge, vault) never touch passwords or the engine", () => {
  const bridge = noComments(read("apps/mobile/src/windows-invoke.ts"));
  assert.doesNotMatch(bridge, /argon2|getPasswordDeps|hash-wasm|password/i);
  for (const f of ["packages/db/src/windows-driver.ts", "packages/db/src/windows-secrets.ts"]) {
    assert.doesNotMatch(noComments(read(f)), /argon2|hash-wasm|hashPassword|verifyPassword/i, f);
  }
});

test("nothing in Rust computes Argon2id: no crate, no password in any Rust or Cargo file, and still exactly eight commands", () => {
  const rust = [];
  const walk = (dir) => {
    for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const rel = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!["target", "node_modules"].includes(e.name)) walk(rel); }
      else if (/\.(rs|toml)$|^Cargo\.lock$/.test(e.name)) rust.push(rel);
    }
  };
  walk("apps/windows");
  assert.ok(rust.length >= 10, "the Rust files were found");
  for (const f of rust) assert.doesNotMatch(read(f), /argon2|password-hash|\bpassword\b/i, f);
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(noComments(read("apps/windows/app/src/main.rs")))?.[1] ?? "";
  assert.deepEqual([...handler.matchAll(/(\w+)::(\w+)/g)].map((m) => m[2]), ["db_open", "db_exec", "db_query", "db_run", "db_close", "secret_get", "secret_set", "secret_delete"]);
});

test("the Content-Security-Policy of the window lets WebAssembly run but never eval, inline script or another site's script", () => {
  const csp = JSON.parse(read("apps/windows/app/tauri.conf.json")).app.security.csp;
  const directives = Object.fromEntries(csp.split(";").map((d) => d.trim()).filter(Boolean).map((d) => { const [n, ...v] = d.split(/\s+/); return [n, v]; }));
  assert.deepEqual([...directives["script-src"]].sort(), ["'self'", "'wasm-unsafe-eval'"]);
  assert.ok(!csp.includes("'unsafe-eval'"));
  assert.deepEqual(directives["default-src"], ["'self'"]);
  assert.ok(directives["connect-src"].every((v) => ["'self'", "ipc:", "http://ipc.localhost"].includes(v)));
});

test("the installed hash-wasm is the reviewed one and uses nothing a strict policy blocks", () => {
  const require = createRequire(join(ROOT, "packages/core/package.json"));
  const pkgPath = require.resolve("hash-wasm/package.json");
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  assert.equal(pkg.license, "MIT");
  assert.deepEqual(Object.keys(pkg.dependencies ?? {}), []);
  assert.ok(read("docs/security/ARGON2ID-WEB-LIBRARY.md").includes(`\`hash-wasm\` ${pkg.version} (MIT)`), "the version reviewed in 3.16.4 is the installed one");
  assert.ok(doc.includes(`\`hash-wasm\` ${pkg.version} (MIT)`));
  for (const file of ["index.esm.js", "index.umd.js"]) {
    const code = readFileSync(join(dirname(pkgPath), "dist", file), "utf8");
    for (const re of [/(^|[^.\w$])eval\s*\(/, /new\s+Function\s*\(/, /importScripts/, /new\s+Worker\s*\(/, /XMLHttpRequest/, /(^|[^.\w$])fetch\s*\(/]) assert.doesNotMatch(code, re, `${file} ${re}`);
  }
});

test("the real library gives the Argon2 reference vector in a process that cannot call eval or new Function", () => {
  const require = createRequire(join(ROOT, "packages/core/package.json"));
  const entry = join(dirname(require.resolve("hash-wasm/package.json")), "dist", "index.esm.js");
  const child = `
    import { argon2id } from ${JSON.stringify(entry)};
    let e = false, f = false;
    try { eval("1"); } catch { e = true; }
    try { new Function("return 1"); } catch { f = true; }
    const a = (t) => Uint8Array.from(t, (c) => c.charCodeAt(0));
    const h = await argon2id({ password: a("password"), salt: a("somesalt"), parallelism: 1, iterations: 2, memorySize: 65536, hashLength: 32, outputType: "hex" });
    process.stdout.write(JSON.stringify({ e, f, h }));
  `;
  const run = spawnSync(process.execPath, ["--disallow-code-generation-from-strings", "--input-type=module", "-e", child], { encoding: "utf8", timeout: 120000, stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(run.status, 0, run.stderr);
  const got = JSON.parse(run.stdout.trim().split("\n").pop());
  assert.equal(got.e, true, "eval is blocked in the child");
  assert.equal(got.f, true, "new Function is blocked in the child");
  assert.equal(got.h, "09316115d5cf24ed5a15a31a3ba326e5" + "cf32edc24702987c02b6566f61913cf7");
});

test("the Windows engine document exists, says what was decided and what is not verified, and has no failed line", () => {
  assert.match(doc, /^# Argon2id engine of the Windows app \(task 3\.18\.4\.3\)/);
  assert.match(doc, /## Decision/);
  assert.match(doc, /SAME WebAssembly engine as the web/);
  assert.match(doc, /No Rust Argon2id crate/);
  assert.match(doc, /PASS: license is MIT/);
  assert.match(doc, /PASS: CSP script-src allows 'self' and 'wasm-unsafe-eval' only/);
  assert.doesNotMatch(doc, /FAIL:/);
  assert.match(doc, /## Why not a Rust crate/);
  assert.match(doc, /## Not verified/);
  assert.match(doc, /Nothing ran inside WebView2 or on a real PC/);
  assert.match(doc, /main thread/);
  assert.doesNotMatch(doc, /works on Windows 1[01]|runs on a real PC|is safe on Windows/i);
});

test("the Windows and architecture notes say 3.18.4.3 is code complete, not run in a window, and keep the earlier status", () => {
  const app = read("docs/windows/WINDOWS-APP.md");
  assert.match(app, /^STATUS: 3\.18\.1, 3\.18\.2 and 3\.18\.3 are code complete\. NOT built on Windows yet\. NOT run on a real PC\./m);
  assert.match(app, /3\.18\.4\.3/);
  assert.match(app, /## What 3\.18\.4\.3 contains/);
  assert.match(app, /## Not verified in 3\.18\.4\.3/);
  assert.match(app, /ARGON2ID-WINDOWS\.md/);
  assert.doesNotMatch(app, /3\.18\.4\.3 and 3\.18\.4\.4 not started/);
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /^- 3\.18\.4\.3 \(CODE COMPLETE; NOT RUN IN A TAURI WINDOW\)/m);
  assert.match(arch, /## Stage 3\.18 - first Windows app \(3\.18\.1, 3\.18\.2 AND 3\.18\.3 CODE COMPLETE; NOT BUILT ON WINDOWS; REAL PC NOT TESTED\)/);
  assert.ok(existsSync(join(ROOT, "scripts/verify-argon2-windows.mjs")));
});
