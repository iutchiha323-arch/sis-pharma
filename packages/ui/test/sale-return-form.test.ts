// Task 4.25. Fixed bilingual words and error messages for sale returns; no raw exception text is exposed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SALE_RETURN_ERROR_CODES, saleReturnErrorMessage, saleReturnWords } from "../src/sale-return-form.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const coreCodes = (): string[] => {
  const source = read("packages/core/src/sale-return.ts");
  const match = source.match(/export type SaleReturnErrorCode =([\s\S]*?);/);
  assert.ok(match, "SaleReturnErrorCode must exist");
  return [...(match[1] as string).matchAll(/"([a-z_]+)"/g)].map((item) => item[1] as string);
};

test("the UI error codes exactly match the core error contract", () => {
  assert.deepEqual([...SALE_RETURN_ERROR_CODES], coreCodes());
});

test("Arabic and English return words have the same complete, non-empty shape", () => {
  const ar = saleReturnWords("ar");
  const en = saleReturnWords("en");
  const flatten = (value: unknown, prefix = ""): string[] => {
    if (typeof value === "string") return [prefix];
    if (typeof value !== "object" || value === null) return [];
    return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key));
  };
  assert.deepEqual(flatten(en).sort(), flatten(ar).sort());
  for (const path of flatten(ar)) {
    const value = path.split(".").reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], ar);
    assert.equal(typeof value, "string", path);
    assert.ok((value as string).trim().length > 0, path);
  }
  assert.notEqual(ar.title, en.title);
});

test("all errors resolve to fixed words in both languages and unknown codes fail closed", () => {
  for (const language of ["ar", "en"] as const) {
    const words = saleReturnWords(language);
    const errors = words.errors as Record<string, string>;
    for (const code of SALE_RETURN_ERROR_CODES) {
      assert.equal(saleReturnErrorMessage(code, language), errors[code]);
    }
    for (const code of [undefined, "raw-private-error", "toString", "constructor", "__proto__", ""]) {
      assert.equal(saleReturnErrorMessage(code, language), errors.failed);
    }
  }
});

test("the return component is integrated into invoice detail and uses the core service", () => {
  const screen = read("apps/mobile/src/SalesHistoryScreen.tsx");
  const component = read("apps/mobile/src/SaleReturnSection.tsx");
  assert.match(screen, /<SaleReturnSection/);
  assert.match(screen, /onCompleted=\{\(\) => \{ retryList\(\); retryDetail\(\); \}\}/);
  assert.match(component, /createSaleReturn\s*\(/);
  assert.match(component, /listSaleReturnAvailability\s*\(/);
  assert.match(component, /getCurrentSession\s*\(/);
  assert.match(component, /sales\.return/);
  assert.doesNotMatch(component, /\.message\b/);
});

test("the UI layer contains no direct database writes, stock mutation or refund calculation", () => {
  const component = read("apps/mobile/src/SaleReturnSection.tsx");
  assert.doesNotMatch(component, /\.(?:insert|update|remove|transaction)\s*\(/);
  assert.doesNotMatch(component, /applyStockMovement|planSaleRefund|splitProportionally/);
});
