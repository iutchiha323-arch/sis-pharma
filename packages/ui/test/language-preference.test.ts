import { test } from "node:test";
import assert from "node:assert/strict";
import { loadLanguage, saveLanguage, shellWords } from "../src/index.ts";

const store = (value: string | null = null) => {
  let v = value;
  return { get: async () => v, set: async (_n: string, next: string) => { v = next; } };
};
const broken = { get: async () => { throw new Error("x"); }, set: async () => { throw new Error("x"); } };

test("Arabic unless English was saved", async () => {
  assert.equal(await loadLanguage(store()), "ar");
  assert.equal(await loadLanguage(store("xx")), "ar");
  assert.equal(await loadLanguage(broken), "ar");
  const s = store();
  assert.equal(await saveLanguage(s, "en"), true);
  assert.equal(await loadLanguage(s), "en");
  assert.equal(await saveLanguage(broken, "en"), false);
});

test("shell words exist in both languages", () => {
  assert.deepEqual(Object.keys(shellWords("en")).sort(), Object.keys(shellWords("ar")).sort());
  for (const [k, v] of Object.entries(shellWords("en"))) if (k !== "switchTo") assert.doesNotMatch(v, /[\u0600-\u06FF]/);
});
