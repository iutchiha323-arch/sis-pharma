// Static checks for task 3.16.4 (Argon2id engine for the web).
// Run: node --test scripts/test/web-argon2.test.mjs
// What these do NOT prove: that the web app runs in a browser (nothing is opened in one). The real-library vector is in packages/core/test/argon2-web.test.ts.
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
    if (e.isDirectory()) { if (!["node_modules", "dist", ".expo", "android", "test"].includes(e.name)) walk(rel, out); }
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
};
const shipped = [...walk("apps/mobile/src"), ...walk("packages/ui/src"), ...walk("packages/db/src"), ...walk("packages/core/src")];

test("the web has its own argon2 file with the same two exports as the Android one", () => {
  const web = noComments(read("apps/mobile/src/argon2.web.ts"));
  const native = noComments(read("apps/mobile/src/argon2.ts"));
  for (const code of [web, native]) {
    assert.match(code, /export function getArgon2Engine\(\): Argon2idEngine/);
    assert.match(code, /export function getPasswordDeps\(\): PasswordDeps/);
  }
});

test("the web file uses hash-wasm through the shared bridge, the browser's own random generator, and nothing platform-specific", () => {
  const web = noComments(read("apps/mobile/src/argon2.web.ts"));
  assert.match(web, /from "hash-wasm"/);
  assert.match(web, /createWasmEngine\(run\)/);
  assert.match(web, /secureRandomBytes\(/);
  assert.doesNotMatch(web, /react-native|expo-secure-store|requireNativeModule|Platform\./);
  assert.doesNotMatch(web, /Math\.random/);
});

test("the Android file is unchanged in kind: native module only, and it never loads the web library", () => {
  const native = noComments(read("apps/mobile/src/argon2.ts"));
  assert.match(native, /requireNativeModule<NativeArgon2>\("SisArgon2"\)/);
  assert.doesNotMatch(native, /hash-wasm|createWasmEngine/);
});

test("only the web file imports hash-wasm (so the Android bundle never contains it)", () => {
  const users = shipped.filter((f) => /from "hash-wasm"|require\("hash-wasm"\)/.test(noComments(read(f))));
  assert.deepEqual(users, ["apps/mobile/src/argon2.web.ts"]);
});

test("the pure bridge has no library import and no weak random source", () => {
  const code = noComments(read("packages/core/src/argon2-web.ts"));
  assert.doesNotMatch(code, /hash-wasm|Math\.random/);
  assert.match(code, /assertArgon2Input\(/);
  assert.match(noComments(read("packages/core/src/argon2-native.ts")), /export function assertArgon2Input\(/);
});

test("hash-wasm is a plain range in @sis/mobile (runtime) and @sis/core (dev), and nowhere else", () => {
  const mobile = json("apps/mobile/package.json");
  const core = json("packages/core/package.json");
  assert.match(mobile.dependencies["hash-wasm"], /^[~^]?\d+\.\d+\.\d+$/);
  assert.equal(core.devDependencies["hash-wasm"], mobile.dependencies["hash-wasm"]);
  for (const p of ["packages/db/package.json", "packages/ui/package.json", "package.json"]) {
    const j = json(p);
    for (const section of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) assert.equal(j[section]?.["hash-wasm"], undefined, `${p} ${section}`);
  }
});

test("hash-wasm is reviewed: MIT (allowed), runtime scope, a reason that names 3.16.4", () => {
  const review = json("docs/security/dependency-review.json");
  const entry = review.dependencies.find((e) => e.ecosystem === "npm" && e.name === "hash-wasm");
  assert.ok(entry, "hash-wasm is not in dependency-review.json");
  assert.deepEqual(entry.specs, [json("apps/mobile/package.json").dependencies["hash-wasm"]]);
  assert.equal(entry.scope, "runtime");
  assert.equal(entry.license, "MIT");
  assert.ok(review.policy.allowedLicenses.includes(entry.license));
  assert.ok(entry.reason.includes("3.16.4") && entry.reason.includes("ARGON2ID-WEB-LIBRARY.md"));
  assert.ok(read("docs/security/DEPENDENCIES.md").includes("`hash-wasm`"));
});

test("the library review document exists and says what is not verified", () => {
  assert.ok(existsSync(join(ROOT, "docs/security/ARGON2ID-WEB-LIBRARY.md")));
  const doc = read("docs/security/ARGON2ID-WEB-LIBRARY.md");
  assert.match(doc, /PASS: license is MIT/);
  assert.doesNotMatch(doc, /FAIL:/);
  assert.match(doc, /## Not verified/);
  assert.match(doc, /Web Worker/);
  assert.match(doc, /wasm-unsafe-eval/);
});

test("the capability table still says the web has NO native password hashing (this engine is WebAssembly, not native)", () => {
  const code = noComments(read("packages/ui/src/web-platform.ts"));
  assert.match(code, /web: NONE/);
});

test("the architecture notes say what 3.16.4 does and does not prove", () => {
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /^- 3\.16\.4 done:/m);
  assert.doesNotMatch(arch, /^- 3\.16\.4 not done/m);
  assert.match(arch, /Nothing was opened in a browser/);
});
