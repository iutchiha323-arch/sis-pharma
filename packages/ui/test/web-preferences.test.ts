// Task 3.16.3: preferences on the web (language, appearance mode) and where the session token may live.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LANGUAGE_STORAGE_KEY, THEME_STORAGE_KEY, WEB_PREFERENCE_NAMES, WebPreferenceError, createThemeSaver, createWebPreferenceStore,
  loadLanguage, loadThemeMode, saveLanguage, saveThemeMode, sessionTokenHome, webLimitLines, webLimitWords,
  type WebStorageBackend,
} from "../src/index.ts";

function fakeBackend(options: { failSet?: boolean; ignoreSet?: boolean } = {}) {
  const data = new Map<string, string>();
  const backend: WebStorageBackend = {
    getItem: (name) => data.get(name) ?? null,
    setItem: (name, value) => {
      if (options.failSet) throw new Error("QuotaExceededError");
      if (!options.ignoreSet) data.set(name, value);
    },
    removeItem: (name) => { data.delete(name); },
  };
  return { backend, data };
}
const codeOf = async (work: Promise<unknown>): Promise<string | null> => {
  try { await work; return null; } catch (e) { return e instanceof WebPreferenceError ? e.code : `other:${String(e)}`; }
};
const TOKEN = "Zt9_Qw3-Lm7Xc1Vb5Nk8Hj2Gf4Dp6Sa0Ry9Ue3TiOwX"; // 43 characters, shaped like a session token
const HEX_KEY = "5e".repeat(32);

test("the only names the web keeps are the language and the appearance mode", () => {
  assert.deepEqual([...WEB_PREFERENCE_NAMES], [LANGUAGE_STORAGE_KEY, THEME_STORAGE_KEY]);
  assert.ok(Object.isFrozen(WEB_PREFERENCE_NAMES));
});

test("language and mode survive a reload (a new store over the same browser storage)", async () => {
  const { backend } = fakeBackend();
  const first = createWebPreferenceStore(() => backend);
  assert.equal(await saveLanguage(first, "en"), true);
  assert.equal(await saveThemeMode(first, "night"), true);
  const second = createWebPreferenceStore(() => backend);
  assert.equal(await loadLanguage(second), "en");
  assert.deepEqual(await loadThemeMode(second), { mode: "night", source: "stored" });
});

test("nothing stored gives the defaults (Arabic, White)", async () => {
  const store = createWebPreferenceStore(() => fakeBackend().backend);
  assert.equal(await loadLanguage(store), "ar");
  assert.deepEqual(await loadThemeMode(store), { mode: "white", source: "default" });
});

test("the saver keeps the order of the taps on the web store", async () => {
  const { backend } = fakeBackend();
  const saver = createThemeSaver(createWebPreferenceStore(() => backend));
  const results = await Promise.all([saver.save("day"), saver.save("night"), saver.save("black")]);
  assert.deepEqual(results, [true, true, true]);
  assert.equal(backend.getItem(THEME_STORAGE_KEY), "black");
});

test("a secret can never be written: every other name is refused and the browser storage stays empty", async () => {
  const { backend, data } = fakeBackend();
  const store = createWebPreferenceStore(() => backend);
  for (const name of ["sis.session", `dbkey.sis-pharma.db`, "auditkey.sis-pharma.db", "auditcp.sis-pharma.db.p1", "verify.pharmacy", "", "sis.language ", "SIS.LANGUAGE"]) {
    assert.equal(await codeOf(store.set(name, "en")), "name_not_allowed", `set ${JSON.stringify(name)}`);
    assert.equal(await codeOf(store.delete(name)), "name_not_allowed", `delete ${JSON.stringify(name)}`);
  }
  assert.equal(data.size, 0);
});

test("a key or a token cannot be written even under an allowed name: values are short and lower case", async () => {
  const { backend, data } = fakeBackend();
  const store = createWebPreferenceStore(() => backend);
  for (const value of [TOKEN, HEX_KEY, "x".repeat(17), "", "Night", "ar en", "عربي", 5 as unknown as string, null as unknown as string]) {
    assert.equal(await codeOf(store.set(LANGUAGE_STORAGE_KEY, value)), "value_not_allowed", String(value));
  }
  assert.equal(data.size, 0);
  assert.equal(await codeOf(store.set(LANGUAGE_STORAGE_KEY, "x".repeat(16))), null);
});

test("what is not a preference is never read, even when the browser holds it", async () => {
  const { backend, data } = fakeBackend();
  data.set("sis.session", TOKEN);
  data.set("other.app.value", "hello");
  const store = createWebPreferenceStore(() => backend);
  assert.equal(await store.get("sis.session"), null);
  assert.equal(await store.get("other.app.value"), null);
});

test("delete removes an allowed preference only", async () => {
  const { backend, data } = fakeBackend();
  const store = createWebPreferenceStore(() => backend);
  await store.set(THEME_STORAGE_KEY, "black");
  data.set("unrelated", "kept");
  await store.delete(THEME_STORAGE_KEY);
  assert.equal(await store.get(THEME_STORAGE_KEY), null);
  assert.equal(data.get("unrelated"), "kept");
});

test("a missing or blocked browser storage: defaults are shown and the save is reported as failed", async () => {
  const stores = [
    createWebPreferenceStore(() => null),
    createWebPreferenceStore(() => { throw new Error("SecurityError"); }),
  ];
  for (const store of stores) {
    assert.equal(await loadLanguage(store), "ar");
    assert.deepEqual(await loadThemeMode(store), { mode: "white", source: "unreadable" });
    assert.equal(await saveLanguage(store, "en"), false);
    assert.equal(await saveThemeMode(store, "day"), false);
    assert.equal(await codeOf(store.get(LANGUAGE_STORAGE_KEY)), "unavailable");
  }
});

test("a full storage, or one that silently drops the write, is reported as failed", async () => {
  const full = fakeBackend({ failSet: true });
  assert.equal(await saveLanguage(createWebPreferenceStore(() => full.backend), "en"), false);
  const dropping = fakeBackend({ ignoreSet: true });
  assert.equal(await saveThemeMode(createWebPreferenceStore(() => dropping.backend), "night"), false);
});

test("errors carry a fixed code only: no name, no value, no message of the browser", async () => {
  const store = createWebPreferenceStore(() => { throw new Error(`SecurityError ${TOKEN}`); });
  for (const work of [store.get(LANGUAGE_STORAGE_KEY), store.set("dbkey.x", HEX_KEY), store.set(LANGUAGE_STORAGE_KEY, TOKEN)]) {
    try { await work; assert.fail("must reject"); } catch (e) {
      const text = `${(e as Error).message} ${(e as Error).stack ?? ""} ${JSON.stringify(e)}`;
      assert.ok(!text.includes(TOKEN) && !text.includes(HEX_KEY) && !text.includes("dbkey"), text);
    }
  }
});

test("where the session token may live: the secret store on Android, memory only on the web, nowhere on an unknown system", () => {
  assert.equal(sessionTokenHome("android"), "device_secret_store");
  assert.equal(sessionTokenHome("web"), "memory_only");
  assert.equal(sessionTokenHome(null), "none");
});

test("the web notice says the session ends with the page, in both languages; Android has no notice", () => {
  assert.ok(webLimitLines("web", "ar").includes(webLimitWords("ar").sessionEnds));
  assert.ok(webLimitLines("web", "en").includes(webLimitWords("en").sessionEnds));
  assert.deepEqual(webLimitLines("android", "ar"), []);
  assert.ok(!webLimitLines(null, "en").includes(webLimitWords("en").sessionEnds));
});
