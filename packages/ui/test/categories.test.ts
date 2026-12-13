// Task 4.3. The categories screen: words in both languages, and how it is wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { categoryWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");

test("every error and status has words in both languages", () => {
  for (const language of ["ar", "en"] as const) {
    const words = categoryWords(language);
    for (const code of ["name_invalid", "name_taken", "not_found", "forbidden", "failed"]) assert.ok(words.errors[code], `${language} ${code}`);
    for (const status of ["active", "inactive"]) assert.ok(words.statuses[status], `${language} ${status}`);
  }
});

test("the screen asks for permission, blocks a double save, and holds no Arabic of its own", () => {
  const screen = read("CategoriesSection.tsx");
  assert.match(screen, /has\("categories\.manage"\)/);
  assert.match(screen, /if \(busy \|\| form === null\) return;/);
  assert.doesNotMatch(screen, /\bconsole\./);
  assert.doesNotMatch(screen.replace(/\/\/.*$/gm, ""), /[\u0621-\u064A]/);
  assert.match(read("SignedInScreen.tsx"), /<CategoriesSection storage=\{storage\} \/>/);
});
