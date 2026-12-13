// Static checks for task 3.16.5 (web storage: SQLite WASM kept in the browser, plain, one page at a time).
// Run: node --test scripts/test/web-storage.test.mjs
// What these do NOT prove: that SQLite WASM opens or keeps its data in a real browser (nothing is opened in one). The behaviour of the
// pure rules is in packages/db/test/web-database.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const walk = (dir, out = []) => {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (!["node_modules", "dist", ".expo", "android", "test"].includes(e.name)) walk(rel, out); }
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
};

test("the web has its own database file with the same three exports as the Android one", () => {
  const web = noComments(read("apps/mobile/src/database.web.ts"));
  const native = noComments(read("apps/mobile/src/database.ts"));
  for (const code of [web, native]) {
    assert.match(code, /export const databaseFile\b/);
    assert.match(code, /export async function connect\(name: string\): Promise<SqlDriver>/);
    assert.match(code, /export async function openAppStorage\(name = "sis-pharma\.db"\): Promise<Storage>/);
  }
});

test("the Android database file still opens an encrypted database with keys from the vault, and is not touched by the web rules", () => {
  const native = noComments(read("apps/mobile/src/database.ts"));
  assert.match(native, /openEncryptedDriver\(/);
  assert.match(native, /vaultKeyStore\(appVault/);
  assert.match(native, /vaultCheckpointStore\(appVault/);
  assert.doesNotMatch(native, /openWebDriver|webEnvironmentOf|WebDatabaseError/);
});

test("the web file opens plain SQLite through the shared rules: no key, no vault, no audit signer, no checkpoint, no logging, no browser storage of its own", () => {
  const web = noComments(read("apps/mobile/src/database.web.ts"));
  assert.match(web, /from "expo-sqlite"/);
  assert.match(web, /openWebDriver\(/);
  assert.match(web, /webEnvironmentOf\(globalThis\)/);
  assert.match(web, /webLocksOf\(globalThis\)/);
  assert.match(web, /openStorage\(driver\)/);
  assert.doesNotMatch(web, /secret-store|appVault|deviceStore|SecureStore|expo-secure-store/);
  assert.doesNotMatch(web, /openEncryptedDriver|applyKey|vaultKeyStore|vaultCheckpointStore|loadAuditSigner|audit-signer|auditCheckpoints|audit:/);
  assert.doesNotMatch(web, /PRAGMA\s+key|useNewConnection|expo-file-system|expo-crypto|expo-secure-store/i);
  assert.doesNotMatch(web, /\bconsole\b|localStorage|sessionStorage|indexedDB|document\.cookie/);
  assert.doesNotMatch(web, /\b(encrypted|encrypt|cipher)\b/i, "the web file never claims encryption");
});

test("the browser's own storages stay where 3.16.3 put them: localStorage in one file, nothing else touches indexedDB, cookies or an old database API", () => {
  const shipped = [...walk("apps/mobile/src"), ...walk("packages/ui/src"), ...walk("packages/db/src"), ...walk("packages/core/src"), "apps/mobile/App.tsx"];
  const users = (re) => shipped.filter((f) => re.test(noComments(read(f))));
  assert.deepEqual(users(/\blocalStorage\b/), ["apps/mobile/src/secret-store.web.ts"]);
  assert.deepEqual(users(/\b(sessionStorage|indexedDB|document\.cookie|openDatabase)\b/), []);
});

test("the pure rules are exported by @sis/db and read no clock, no chance, no network and no console", () => {
  assert.match(read("packages/db/src/index.ts"), /export \* from "\.\/web-database\.ts"/);
  const code = noComments(read("packages/db/src/web-database.ts"));
  assert.doesNotMatch(code, /Date\.now\(|new Date\(|Math\.random\(|\bconsole\.|fetch\(|localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(code, /PRAGMA\s+key|cipher_version/i);
});

test("the dev server sends the two isolation headers that SQLite WASM needs, and the wasm asset type stays", () => {
  const code = noComments(read("apps/mobile/metro.config.js"));
  assert.match(code, /assetExts\.push\("wasm"\)/);
  assert.match(code, /"Cross-Origin-Opener-Policy", "same-origin"/);
  assert.match(code, /"Cross-Origin-Embedder-Policy", "require-corp"/);
});

test("no new dependency: the browser database is the one expo-sqlite already brings, and no other database or storage library is added", () => {
  const deps = Object.keys(JSON.parse(read("apps/mobile/package.json")).dependencies);
  assert.ok(deps.includes("expo-sqlite"));
  assert.ok(!deps.some((d) => /wa-sqlite|sql\.js|sqlite-wasm|sqlite3|dexie|idb|localforage|pouchdb|rxdb|opfs/i.test(d)), deps.join(","));
});

test("the web platform still provides no encrypted database and no secret store", () => {
  const code = noComments(read("packages/ui/src/web-platform.ts"));
  assert.match(code, /web: NONE/);
});

test("the notes say what 3.16.5 decided and what it does not prove", () => {
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /^- 3\.16\.5 done:/m);
  assert.doesNotMatch(arch, /^- 3\.16\.5 not done:/m);
  assert.match(arch, /Nothing was opened in a browser/);
  assert.match(arch, /PLAIN SQLite/);
  const db = read("docs/db/DATABASE-ARCHITECTURE.md");
  assert.match(db, /## 18\. الويب \(المهمة 3\.16\.5\)/);
  assert.match(db, /لا يُشفَّر/);
});
