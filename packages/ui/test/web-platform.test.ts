import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { APP_PLATFORMS, CAPABILITY_NAMES, capabilitiesOf, needsLimitNotice, platformFromOs, webLimitLines, webLimitWords } from "../src/index.ts";

test("only android and web are platforms; anything else is not guessed", () => {
  assert.equal(platformFromOs("android"), "android");
  assert.equal(platformFromOs("web"), "web");
  for (const os of ["ios", "windows", "macos", "", "Android", "WEB", "linux"]) assert.equal(platformFromOs(os), null, os);
});

test("web cannot provide encryption, a secret store or native hashing; android can; unknown can provide nothing", () => {
  const web = capabilitiesOf("web");
  for (const name of CAPABILITY_NAMES) assert.equal(web[name], false, `web.${name}`);
  const android = capabilitiesOf("android");
  for (const name of ["encryptedDatabase", "deviceSecretStore", "nativePasswordHashing"] as const) assert.equal(android[name], true, `android.${name}`);
  const unknown = capabilitiesOf(null);
  for (const name of CAPABILITY_NAMES) assert.equal(unknown[name], false, `null.${name}`);
});

test("every platform lists every capability, and the tables cannot be changed", () => {
  for (const platform of [...APP_PLATFORMS, null] as const) {
    const c = capabilitiesOf(platform);
    assert.deepEqual(Object.keys(c).sort(), [...CAPABILITY_NAMES].sort());
    assert.ok(Object.isFrozen(c));
    for (const name of CAPABILITY_NAMES) assert.equal(typeof c[name], "boolean");
  }
  assert.ok(Object.isFrozen(APP_PLATFORMS) && Object.isFrozen(CAPABILITY_NAMES));
});

test("the limits are shown on web and on an unknown platform, not on android", () => {
  assert.equal(needsLimitNotice("web"), true);
  assert.equal(needsLimitNotice(null), true);
  assert.equal(needsLimitNotice("android"), false);
  assert.deepEqual(webLimitLines("android", "ar"), []);
  assert.deepEqual(webLimitLines("android", "en"), []);
});

test("the notice has the same lines in both languages, none empty, and the two languages differ", () => {
  const ar = webLimitWords("ar");
  const en = webLimitWords("en");
  assert.deepEqual(Object.keys(ar), Object.keys(en));
  for (const key of Object.keys(ar) as (keyof typeof ar)[]) {
    assert.ok(ar[key].trim() !== "" && en[key].trim() !== "", key);
    assert.notEqual(ar[key], en[key], key);
  }
  assert.equal(webLimitWords("fr"), ar);
  assert.equal(webLimitWords(""), ar);
  assert.ok(webLimitLines("web", "ar").length >= 3);
  assert.equal(webLimitLines("web", "en").length, webLimitLines("web", "ar").length);
  assert.deepEqual(webLimitLines(null, "en"), [en.unsupported]);
});

test("no line of the notice says the data is encrypted: every line that names encryption denies it or says it was not checked", () => {
  const strip = (s: string) => s.replace(/[\u064B-\u0652\u0640]/g, "");
  for (const lang of ["ar", "en"] as const) {
    const words = webLimitWords(lang);
    for (const [key, text] of Object.entries(words)) {
      const names = lang === "ar" ? /تشفير|تشفر|مشفر|مؤمن/.test(strip(text)) : /encrypt|secure|protected/i.test(text);
      if (!names) continue;
      const denies = lang === "ar" ? /(^|\s)(لا|ليس|غير|بدون|لم)(\s|$)/.test(strip(text)) : /\b(no|not|never|without)\b/i.test(text);
      assert.ok(denies, `${lang}.${key} names encryption without denying it`);
    }
  }
});

test("only apps/mobile/src/platform.ts reads the platform from react-native", () => {
  const root = fileURLToPath(new URL("../../../apps/mobile/", import.meta.url));
  const files: string[] = ["App.tsx", "index.ts"];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      const rel = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(rel);
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(rel);
    }
  };
  walk("src");
  assert.ok(files.includes("src/platform.ts"));
  for (const file of files) {
    const code = readFileSync(join(root, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    const imports = [...code.matchAll(/import\s*\{([^}]*)\}\s*from\s*"react-native"/g)].flatMap((m) => (m[1] ?? "").split(",").map((n) => n.trim().split(/\s+as\s+/)[0]));
    const readsPlatform = imports.includes("Platform") || /\bPlatform\.(OS|select|Version)\b/.test(code);
    if (file === "src/platform.ts") {
      assert.ok(readsPlatform, "platform.ts must read Platform.OS");
      assert.match(code, /platformFromOs\(Platform\.OS, windowsShellOf\(globalThis\)\)/);
    } else {
      assert.equal(readsPlatform, false, `${file} must use ./platform instead of reading Platform itself`);
    }
  }
});

test("task 3.16.5: the web notice says the data may be cleared and that one window may hold it; android and an unknown system do not get these lines", () => {
  for (const lang of ["ar", "en"] as const) {
    const words = webLimitWords(lang);
    const lines = webLimitLines("web", lang);
    assert.ok(lines.includes(words.erasable), `${lang}.erasable`);
    assert.ok(lines.includes(words.oneWindow), `${lang}.oneWindow`);
    assert.ok(lines.indexOf(words.erasable) < lines.indexOf(words.sharedBrowser), "before the closing lines");
    assert.equal(lines.at(-1), words.advice);
    assert.ok(!webLimitLines(null, lang).includes(words.erasable));
    assert.deepEqual(webLimitLines("android", lang), []);
  }
});
