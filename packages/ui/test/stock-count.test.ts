// Task 4.13. The words of the count screens in both languages, and how typed quantities and differences are read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compareCount, countComparisonLabel, parseCountedText, stockCountWords } from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/stock-count.ts", import.meta.url), "utf8");

test("both languages have the same words, statuses and messages, none empty", () => {
  const ar = stockCountWords("ar");
  const en = stockCountWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["statuses", "countedErrors", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.deepEqual(Object.keys(ar.statuses), ["match", "over", "short", "pending"]);
});

test("every error the core can give has a message in both languages, and no message is without a code", () => {
  const union = /export type StockCountErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(stockCountWords(language).errors[c], `${language} ${c}`);
  assert.deepEqual(Object.keys(stockCountWords("ar").errors), codes);
});

test("the line limit written in the words is the limit of the core", () => {
  assert.match(core, /COUNT_LINES_MAX = 500;/);
  assert.match(stockCountWords("ar").errors["lines_invalid"] ?? "", /500/);
  assert.match(stockCountWords("en").errors["lines_invalid"] ?? "", /500/);
});

test("comparing a count with the system", () => {
  assert.deepEqual(compareCount(10, 10), { comparison: "match", difference: 0 });
  assert.deepEqual(compareCount(10, 12), { comparison: "over", difference: 2 });
  assert.deepEqual(compareCount(10, 0), { comparison: "short", difference: -10 });
  assert.deepEqual(compareCount(0, 3), { comparison: "over", difference: 3 });
  assert.deepEqual(compareCount(10, null), { comparison: "pending", difference: 0 });
  assert.deepEqual(compareCount(10, 1.5), { comparison: "pending", difference: 0 });
  assert.deepEqual(compareCount(Number.NaN, 1), { comparison: "pending", difference: 0 });
  assert.equal(countComparisonLabel("short", "en"), "Short");
  assert.equal(countComparisonLabel("mystery", "ar"), "mystery");
});

test("a typed counted quantity: zero is a valid count, everything else is read like the adjustment forms", () => {
  assert.deepEqual(parseCountedText("0"), { ok: true, value: 0 });
  assert.deepEqual(parseCountedText("٠"), { ok: true, value: 0 });
  assert.deepEqual(parseCountedText(" ١٢ "), { ok: true, value: 12 });
  assert.deepEqual(parseCountedText("1,200"), { ok: true, value: 1200 });
  assert.deepEqual(parseCountedText(""), { ok: false, code: "empty" });
  assert.deepEqual(parseCountedText("-1"), { ok: false, code: "negative" });
  assert.deepEqual(parseCountedText("2.5"), { ok: false, code: "not_whole" });
  assert.deepEqual(parseCountedText("99999999999"), { ok: false, code: "too_large" });
  assert.deepEqual(parseCountedText(7), { ok: false, code: "empty" });
});
