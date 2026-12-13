// Task 3.18.1: the Windows app is its own platform. It provides nothing yet and says so; it is never mistaken for the web or Android.
import { test } from "node:test";
import assert from "node:assert/strict";
import { APP_PLATFORMS, CAPABILITY_NAMES, capabilitiesOf, needsLimitNotice, platformFromOs, sessionTokenHome, webLimitLines, webLimitWords, windowsShellOf } from "../src/index.ts";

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

test("windows provides nothing yet, keeps the token in memory and shows the limits notice", () => {
  const c = capabilitiesOf("windows");
  for (const name of CAPABILITY_NAMES) assert.equal(c[name], false, `windows.${name}`);
  assert.ok(Object.isFrozen(c));
  assert.equal(needsLimitNotice("windows"), true);
  assert.equal(sessionTokenHome("windows"), "memory_only");
});

test("the windows lines exist in both languages, say it is a preview, never mention a browser and never claim encryption", () => {
  const strip = (s: string) => s.replace(/[\u064B-\u0652\u0640]/g, "");
  for (const lang of ["ar", "en"] as const) {
    const words = webLimitWords(lang);
    const lines = webLimitLines("windows", lang);
    assert.deepEqual(lines, [words.windowsPreview, words.windowsNoDatabase, words.windowsNoSecretStore, words.windowsSessionEnds]);
    for (const line of lines) {
      assert.ok(line.trim() !== "");
      assert.doesNotMatch(line, lang === "ar" ? /متصفح|الويب/ : /browser|web/i);
      const names = lang === "ar" ? /تشفير|تشفر|مشفر|مؤمن/.test(strip(line)) : /encrypt|secure|protected/i.test(line);
      if (names) assert.ok(lang === "ar" ? /(^|\s)(لا|ليس|غير|بدون)(\s|$)/.test(strip(line)) : /\b(no|not|never|without)\b/i.test(line), `${lang}: names encryption without denying it`);
    }
    assert.ok(words.windowsTitle.trim() !== "");
    assert.notEqual(words.windowsTitle, words.title);
  }
  assert.equal(webLimitLines("windows", "en").length, webLimitLines("windows", "ar").length);
  assert.notEqual(webLimitWords("ar").windowsNoDatabase, webLimitWords("en").windowsNoDatabase);
});

test("the web and android lines did not change", () => {
  assert.deepEqual(webLimitLines("android", "ar"), []);
  const w = webLimitWords("en");
  assert.ok(webLimitLines("web", "en").includes(w.noEncryption));
  assert.ok(!webLimitLines("web", "en").includes(w.windowsPreview));
});
