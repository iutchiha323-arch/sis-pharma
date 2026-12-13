// Task 3.18.1: the Windows app is its own platform; it is never mistaken for the web or Android.
// Task 3.18.4.4: its encrypted database and key store are connected, so it CAN provide them; it is still a preview that no PC has run, and says so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_PLATFORMS, CAPABILITY_NAMES, WINDOWS_REAL_PC_CHECKED, capabilitiesOf, needsLimitNotice, platformFromOs, sessionTokenHome, webLimitLines, webLimitWords, windowsShellOf } from "../src/index.ts";

test("windowsShellOf is true only for an object that Tauri marked, and never throws", () => {
  assert.equal(windowsShellOf({ __TAURI_INTERNALS__: {} }), true);
  assert.equal(windowsShellOf({ __TAURI_INTERNALS__: 0 }), true);
  for (const host of [{}, { __TAURI__: {} }, { __TAURI_INTERNALS__: undefined }, null, undefined, "tauri", 1, true]) assert.equal(windowsShellOf(host), false);
  const hostile = new Proxy({}, { get() { throw new Error("blocked"); } });
  assert.equal(windowsShellOf(hostile), false);
});

test("a web page inside the Windows app is the windows platform; the flag never changes android or an unknown system", () => {
  assert.equal(platformFromOs("web", true), "windows");
  assert.equal(platformFromOs("web", false), "web");
  assert.equal(platformFromOs("web"), "web");
  assert.equal(platformFromOs("android", true), "android");
  for (const os of ["windows", "ios", "macos", "", "linux"]) assert.equal(platformFromOs(os, true), null, os);
  assert.ok(APP_PLATFORMS.includes("windows"));
});

test("windows can provide the encrypted database and the device secret store, not native hashing, keeps the token in the secret store and still shows the limits notice", () => {
  const c = capabilitiesOf("windows");
  assert.deepEqual({ ...c }, { encryptedDatabase: true, deviceSecretStore: true, nativePasswordHashing: false, hardwareBackButton: false });
  assert.deepEqual(Object.keys(c).sort(), [...CAPABILITY_NAMES].sort());
  assert.ok(Object.isFrozen(c));
  assert.equal(needsLimitNotice("windows"), true, "nothing ran on a real PC yet: the notice stays until 3.18.5");
  assert.equal(sessionTokenHome("windows"), "device_secret_store");
});

test("the windows lines exist in both languages, say it is a preview, never mention a browser and never claim encryption without saying it was not checked", () => {
  const strip = (s: string) => s.replace(/[\u064B-\u0652\u0640]/g, "");
  for (const lang of ["ar", "en"] as const) {
    const words = webLimitWords(lang);
    const lines = webLimitLines("windows", lang);
    // Task 3.18.5: the database line depends on the real PC flag (false until a PASSED run is recorded).
    assert.deepEqual(lines, [words.windowsPreview, WINDOWS_REAL_PC_CHECKED ? words.windowsDatabaseChecked : words.windowsDatabase, words.windowsSecretStore, words.windowsNoBackup, words.windowsSession]);
    for (const line of lines) {
      assert.ok(line.trim() !== "");
      assert.doesNotMatch(line, lang === "ar" ? /متصفح|الويب/ : /browser|web/i);
      const names = lang === "ar" ? /تشفير|تشفر|مشفر|مؤمن/.test(strip(line)) : /encrypt|secure|protected/i.test(line);
      if (names) assert.ok(lang === "ar" ? /(^|\s)(لا|ليس|غير|بدون|لم)(\s|$)/.test(strip(line)) : /\b(no|not|never|without)\b/i.test(line), `${lang}: names encryption without saying it was not checked`);
    }
    assert.ok(words.windowsTitle.trim() !== "");
    assert.notEqual(words.windowsTitle, words.title);
  }
  assert.equal(webLimitLines("windows", "en").length, webLimitLines("windows", "ar").length);
  assert.notEqual(webLimitWords("ar").windowsDatabase, webLimitWords("en").windowsDatabase);
  // the old "not connected yet" lines are gone: the database and the key store are connected now
  for (const lang of ["ar", "en"] as const) assert.ok(!("windowsNoDatabase" in webLimitWords(lang)) && !("windowsNoSecretStore" in webLimitWords(lang)) && !("windowsSessionEnds" in webLimitWords(lang)));
  // the notice never says the Windows version was checked on a real PC
  assert.match(webLimitWords("en").windowsDatabase, /not checked on a real Windows PC/);
  assert.match(webLimitWords("en").windowsPreview, /Do not use it for real pharmacy data/);
});

test("the web and android lines did not change", () => {
  assert.deepEqual(webLimitLines("android", "ar"), []);
  const w = webLimitWords("en");
  assert.ok(webLimitLines("web", "en").includes(w.noEncryption));
  assert.ok(!webLimitLines("web", "en").includes(w.windowsPreview));
});
