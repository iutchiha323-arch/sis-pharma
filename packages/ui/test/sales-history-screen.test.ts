import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { salesHistoryCanView, salesHistoryLoadErrorMessage } from "../src/sales-history-screen.ts";
import { salesHistoryWords } from "../src/sales-history.ts";

const permissions = (...codes: string[]) => ({ has: (code: string) => codes.includes(code) });
const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");
const codesOf = (file: string, type: string): string[] => {
  const m = read(file).match(new RegExp(`export type ${type} = ([^;]+);`));
  assert.ok(m, `${type} not found in ${file}`);
  return [...(m[1] as string).matchAll(/"([a-z_]+)"/g)].map((x) => x[1] as string);
};

test("sales history requires either seller-scoped view or all-sales view permission", () => {
  assert.equal(salesHistoryCanView(permissions("sales.view")), true);
  assert.equal(salesHistoryCanView(permissions("sales.view_all")), true);
  assert.equal(salesHistoryCanView(permissions("sales.view", "sales.view_all")), true);
  assert.equal(salesHistoryCanView(permissions("sales.create")), false);
  assert.equal(salesHistoryCanView(permissions("sales.return")), false);
  assert.equal(salesHistoryCanView(permissions("products.view")), false);
  assert.equal(salesHistoryCanView(permissions()), false);
});

test("the permission codes used by the gate really exist in the core permission list", () => {
  const source = read("packages/core/src/permissions.ts");
  for (const code of ["sales.view", "sales.view_all"]) assert.ok(source.includes(`"${code}"`), code);
});

test("every error code of the core sales-history and sale-detail reads has fixed words in both languages", () => {
  const codes = new Set([
    ...codesOf("packages/core/src/sales-history.ts", "SaleHistoryErrorCode"),
    ...codesOf("packages/core/src/sales-detail.ts", "SaleDetailErrorCode"),
  ]);
  assert.deepEqual([...codes].sort(), ["failed", "filter_invalid", "forbidden", "invalid_id", "not_found"]);
  for (const language of ["ar", "en"] as const) {
    const errors = salesHistoryWords(language).errors as Record<string, string>;
    for (const code of codes) {
      const message = salesHistoryLoadErrorMessage(code, language);
      assert.equal(message, errors[code], `${language}:${code}`);
      assert.notEqual(message.trim(), "");
    }
  }
});

test("unknown, missing and prototype-like codes fall back to the safe fixed message", () => {
  for (const language of ["ar", "en"] as const) {
    const failed = salesHistoryWords(language).errors.failed;
    for (const code of ["unexpected-private-error", "", "toString", "constructor", "__proto__", undefined]) {
      assert.equal(salesHistoryLoadErrorMessage(code, language), failed, `${language}:${String(code)}`);
    }
    assert.equal(salesHistoryLoadErrorMessage(42 as unknown as string, language), failed);
  }
});

test("the helper file is exported from @sis/ui and stays pure (relative imports only; no clock, random, network, storage or log)", () => {
  assert.match(read("packages/ui/src/index.ts"), /^export \* from "\.\/sales-history-screen\.ts";$/m);
  const source = read("packages/ui/src/sales-history-screen.ts").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
  for (const m of source.matchAll(/^\s*import\b[^;]*?from\s+"([^"]+)";/gm)) assert.match(m[1] as string, /^\.\/[a-z-]+\.ts$/, m[1]);
  assert.doesNotMatch(source, /\b(?:Date\.now|new Date|Math\.random|fetch|console|process|localStorage|sessionStorage|require)\b/);
});

test("mobile history screen reads through core and exposes no sale mutation path (4.24.4.2)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /listSales\s*\(/);
  assert.match(source, /getCurrentSession\s*\(/);
  assert.match(source, /salesHistoryCanView\s*\(/);
  assert.match(source, /<DataList/);
  assert.doesNotMatch(source, /\b(?:createSale|updateSale|deleteSale|voidSale|refundSale)\s*\(/);
  assert.doesNotMatch(source, /\b(?:error|err|e)\.message\b/);
});

test("sales workspace keeps the point-of-sale component mounted when history is selected (4.24.4.2)", () => {
  const source = read("apps/mobile/src/SalesWorkspace.tsx");
  assert.match(source, /<PosScreen storage=\{storage\} \/>/);
  assert.match(source, /display:\s*panel\s*===\s*"pos"\s*\?\s*"flex"\s*:\s*"none"/);
  assert.match(source, /<SalesHistoryScreen storage=\{storage\} \/>/);
});
