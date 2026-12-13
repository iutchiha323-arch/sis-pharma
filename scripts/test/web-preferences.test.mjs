// Static checks for task 3.16.3 (preferences and the session token on the web).
// Run: node --test scripts/test/web-preferences.test.mjs
// What these do NOT prove: that the web app runs in a browser (nothing is opened in one), only where the code keeps what it keeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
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
const shipped = [...walk("apps/mobile/src"), ...walk("packages/ui/src"), ...walk("packages/db/src"), ...walk("packages/core/src"), "apps/mobile/App.tsx"];

test("the web has its own secret-store file with the same two exports and types as the Android one", () => {
  const web = noComments(read("apps/mobile/src/secret-store.web.ts"));
  const native = noComments(read("apps/mobile/src/secret-store.ts"));
  for (const code of [web, native]) {
    assert.match(code, /export const deviceStore: RawSecretStore =/);
    assert.match(code, /export const appVault: SecretVault =/);
  }
  assert.doesNotMatch(web, /expo-secure-store|SecureStore|react-native/);
  assert.match(native, /expo-secure-store/);
});

test("on the web the vault sits on the memory-only store, and the preferences on the allow-listed store", () => {
  const web = noComments(read("apps/mobile/src/secret-store.web.ts"));
  assert.match(web, /createSecretVault\(createSessionOnlyStore\(\)\)/);
  assert.match(web, /deviceStore: RawSecretStore = createWebPreferenceStore\(/);
  assert.doesNotMatch(web, /createSecretVault\(deviceStore\)/);
});

test("the browser's own storages and cookies are touched by one file only, and only localStorage", () => {
  const users = (re) => shipped.filter((f) => re.test(noComments(read(f))));
  assert.deepEqual(users(/\blocalStorage\b/), ["apps/mobile/src/secret-store.web.ts"]);
  assert.deepEqual(users(/\b(sessionStorage|indexedDB|document\.cookie|openDatabase)\b/), []);
});

test("the session token has a single home per platform, stated by one function", () => {
  assert.match(read("packages/ui/src/web-platform.ts"), /export function sessionTokenHome\(/);
  assert.match(read("apps/mobile/src/platform.ts"), /currentSessionTokenHome: SessionTokenHome = sessionTokenHome\(currentPlatform\)/);
});

test("both packages export the new modules", () => {
  assert.match(read("packages/ui/src/index.ts"), /export \* from "\.\/web-preferences\.ts"/);
  assert.match(read("packages/db/src/index.ts"), /export \* from "\.\/session-only-store\.ts"/);
});

test("no new dependency was added by this task", () => {
  const deps = Object.keys(JSON.parse(read("apps/mobile/package.json")).dependencies).sort();
  assert.ok(!deps.some((d) => /storage|cookie|async-storage|mmkv/i.test(d)), deps.join(","));
  assert.ok(existsSync(join(ROOT, "docs/security/dependency-review.json")));
});

test("the notes say what 3.16.3 decided and what it does not prove", () => {
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /^- 3\.16\.3 done:/m);
  assert.match(arch, /MEMORY ONLY/);
  assert.match(arch, /Nothing was opened in a browser/);
  assert.match(read("docs/security/SECRETS-INVENTORY.md"), /## 10\. الويب \(المهمة 3\.16\.3\)/);
});
