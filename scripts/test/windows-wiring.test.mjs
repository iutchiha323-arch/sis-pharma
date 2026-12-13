// Tests for task 3.18.4.4 (the Windows app opens its encrypted database, uses its Credential Manager vault and can sign in).
// They check the TEXT and the wiring: which file chooses the Windows path, that the browser database is never reached inside the Windows app,
// that the database key never passes through the page, and that the notes say plainly what was not run. The behavior of the storage is tested in
// packages/db/test/windows-storage.test.ts (a fake invoke). Nothing here starts Tauri, Rust or a window.
// Run: node --test scripts/test/windows-wiring.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

test("database.web.ts hands over to the Windows database inside the Windows app, before the browser database can open", () => {
  const web = noComments(read("apps/mobile/src/database.web.ts"));
  assert.match(web, /import \{ openWindowsAppStorage \} from "\.\/windows-storage";/);
  const open = web.slice(web.indexOf("export async function openAppStorage"));
  const branch = open.indexOf("if (windowsShellOf(globalThis)) return openWindowsAppStorage(name);");
  assert.ok(branch > 0 && branch < open.indexOf("openWebDriver("));
  assert.ok(branch < open.indexOf("openStorage("));
  const connect = web.slice(web.indexOf("export async function connect"), web.indexOf("export async function openAppStorage"));
  assert.ok(connect.indexOf("refuseInWindowsApp();") > 0 && connect.indexOf("refuseInWindowsApp();") < connect.indexOf("SQLite.openDatabaseAsync"));
  assert.match(web, /throw new Error\("windows_browser_database_refused"\)/);
  assert.doesNotMatch(web, /windows_database_not_ready/);
});

test("Android is untouched: database.ts and secret-store.ts know nothing of Windows", () => {
  for (const f of ["apps/mobile/src/database.ts", "apps/mobile/src/secret-store.ts"]) assert.doesNotMatch(read(f), /windows|tauri/i, f);
  assert.match(noComments(read("apps/mobile/src/database.ts")), /openEncryptedDriver\(/);
});

test("secret-store.web.ts: the Windows app uses the Windows vault, a browser keeps the memory-only token vault", () => {
  const s = noComments(read("apps/mobile/src/secret-store.web.ts"));
  assert.match(s, /import \{ windowsVault \} from "\.\/windows-invoke";/);
  assert.match(s, /export const appVault: SecretVault = windowsShellOf\(globalThis\) \? windowsVault : createSecretVault\(createSessionOnlyStore\(\)\);/);
  assert.match(s, /export const deviceStore: RawSecretStore = createWebPreferenceStore\(browserStorage\);/, "the two preferences stay in the browser's storage");
});

test("apps/mobile/src/windows-storage.ts only wires: the app's invoke and vault, the Android signer loader, the browser random source", () => {
  const code = noComments(read("apps/mobile/src/windows-storage.ts"));
  assert.match(code, /import \{ openWindowsStorage, type Storage \} from "@sis\/db";/);
  assert.match(code, /import \{ windowsInvoke, windowsVault \} from "\.\/windows-invoke";/);
  assert.match(code, /invoke: windowsInvoke,\s*vault: windowsVault,\s*database: name,/);
  assert.match(code, /loadAuditSigner,/);
  assert.doesNotMatch(code, /@tauri-apps|localStorage|sessionStorage|indexedDB|password|argon2|dbkey|db_key/i);
  assert.match(code, /\(\$\{error\.code\}\)/);
  assert.doesNotMatch(code, /error\.message|String\(error\)/, "only the stable code is logged");
});

test("packages/db/src/windows-storage.ts is pure and never touches the database key", () => {
  const code = noComments(read("packages/db/src/windows-storage.ts"));
  assert.doesNotMatch(code, /@tauri-apps|window\.|globalThis|document\.|console\.|localStorage|sessionStorage|indexedDB|password|argon2/i);
  assert.doesNotMatch(code, /db_key|dbkey|PRAGMA/, "the database key and the cipher are Rust's alone");
  assert.deepEqual([...code.matchAll(/kind: "(\w+)"/g)].map((m) => m[1]), ["audit_key"], "the only secret kind this file names directly is the audit key");
  assert.match(code, /await driver\.close\(\)\.catch\(\(\) => undefined\);\s*throw error;/);
  assert.match(read("packages/db/src/index.ts"), /export \* from "\.\/windows-storage\.ts";/);
});

test("still exactly eight Tauri commands and one file that imports the Tauri library: this task added none", () => {
  const main = noComments(read("apps/windows/app/src/main.rs"));
  const handler = /generate_handler!\[([\s\S]*?)\]/.exec(main)?.[1] ?? "";
  assert.equal([...handler.matchAll(/(?:commands|secret_api)::(\w+)/g)].length, 8);
  assert.doesNotMatch(read("apps/mobile/src/windows-storage.ts"), /@tauri-apps/);
  assert.doesNotMatch(read("apps/mobile/src/secret-store.web.ts"), /@tauri-apps/);
  assert.doesNotMatch(read("apps/mobile/src/database.web.ts"), /@tauri-apps/);
});

test("the limits notice of the Windows app does not say anything is 'not connected yet' any more, and still says it is a preview", () => {
  const ui = read("packages/ui/src/web-platform.ts");
  assert.doesNotMatch(ui, /windowsNoDatabase|windowsNoSecretStore|windowsSessionEnds|لم تُربط بعد|not connected yet/);
  assert.match(ui, /windows: Object\.freeze\(\{ encryptedDatabase: true, deviceSecretStore: true, nativePasswordHashing: false, hardwareBackButton: false \}\)/);
  assert.match(ui, /if \(platform === "windows"\) return true;/);
});

test("the notes say what 3.18.4.4 contains and what it does not prove, and claim nothing that was not run", () => {
  const app = read("docs/windows/WINDOWS-APP.md");
  assert.match(app, /^STATUS: 3\.18\.1, 3\.18\.2 and 3\.18\.3 are code complete\. NOT built on Windows yet\. NOT run on a real PC\./m);
  assert.match(app, /## What 3\.18\.4\.4 contains/);
  assert.match(app, /## Not verified in 3\.18\.4\.4/);
  assert.doesNotMatch(app, /3\.18\.4\.4 not started/);
  assert.doesNotMatch(app, /database (is|are) encrypted on Windows|works on Windows 1[01]|runs on a real PC|is safe on Windows/i);
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /^- 3\.18\.4\.4 \(CODE COMPLETE; NOT RUN IN A TAURI WINDOW\)/m);
  assert.match(arch, /## Stage 3\.18 - first Windows app \(3\.18\.1, 3\.18\.2 AND 3\.18\.3 CODE COMPLETE; NOT BUILT ON WINDOWS; REAL PC NOT TESTED\)/);
});
