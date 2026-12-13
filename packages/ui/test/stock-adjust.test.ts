// Task 4.12. The words of the adjustment and write-off forms, in both languages, and how a typed quantity is read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseQuantityText, QUANTITY_TEXT_MAX, stockAdjustWords, writeoffCategoryLabel } from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/stock-adjust.ts", import.meta.url), "utf8");

test("both languages have the same words, categories, directions and messages, none empty", () => {
  const ar = stockAdjustWords("ar");
  const en = stockAdjustWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["directions", "categories", "quantityErrors", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.deepEqual(Object.keys(ar.directions), ["in", "out"]);
});

test("every error the core can give has a message in both languages", () => {
  const union = /export type StockAdjustErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(stockAdjustWords(language).errors[c], `${language} ${c}`);
  assert.deepEqual(Object.keys(stockAdjustWords("ar").errors), codes, "no message without a code");
});

test("every write-off category of the core has a name in both languages", () => {
  const list = /export const WRITEOFF_CATEGORIES = \[([^\]]+)\]/.exec(core)?.[1] ?? "";
  const categories = [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.equal(categories.length, 3);
  assert.deepEqual(Object.keys(stockAdjustWords("ar").categories), categories);
  for (const c of categories) for (const language of ["ar", "en"] as const) assert.equal(writeoffCategoryLabel(c, language), stockAdjustWords(language).categories[c]);
  assert.equal(writeoffCategoryLabel("mystery", "en"), "mystery", "an unknown category is shown as it is");
});

test("a typed quantity: digits of any script, separators and a plus sign are read; everything else is refused, never rounded", () => {
  const ok = (text: string, value: number) => assert.deepEqual(parseQuantityText(text), { ok: true, value }, text);
  ok("5", 5);
  ok(" 12 ", 12);
  ok("٣٠", 30);
  ok("۴۵", 45);
  ok("1,250", 1250);
  ok("١٬٢٥٠", 1250);
  ok("+7", 7);
  ok("007", 7);
  ok(String(QUANTITY_TEXT_MAX), QUANTITY_TEXT_MAX);
  const no = (text: unknown, code: string) => assert.deepEqual(parseQuantityText(text), { ok: false, code }, String(text));
  no("", "empty");
  no("   ", "empty");
  no(undefined, "empty");
  no(5, "empty");
  no("0", "zero");
  no("٠", "zero");
  no("-3", "negative");
  no("\u22123", "negative");
  no("2.5", "not_whole");
  no("٢٫٥", "not_whole");
  no("5 boxes", "not_whole");
  no("1e3", "not_whole");
  no("0x10", "not_whole");
  no("NaN", "not_whole");
  no(String(QUANTITY_TEXT_MAX + 1), "too_large");
  no("99999999999999999999", "too_large");
});

test("every quantity code has a message in both languages", () => {
  const codes = ["empty", "not_whole", "zero", "negative", "too_large"];
  for (const language of ["ar", "en"] as const) assert.deepEqual(Object.keys(stockAdjustWords(language).quantityErrors), codes);
});
