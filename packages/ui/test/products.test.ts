// Task 4.4. The product list: words in both languages, and how the screen is wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { productWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");

test("both languages have the same words", () => {
  assert.deepEqual(Object.keys(productWords("en")), Object.keys(productWords("ar")));
});

test("the screen searches through the core, ignores late results, and holds no Arabic of its own", () => {
  const screen = read("ProductsScreen.tsx");
  assert.match(screen, /searchProducts\(/);
  assert.match(screen, /clearTimeout\(/);
  assert.doesNotMatch(screen, /\bconsole\./);
  assert.doesNotMatch(screen.replace(/\/\/.*$/gm, ""), /[\u0621-\u064A]/);
});
