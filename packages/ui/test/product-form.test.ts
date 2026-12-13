// Task 4.5. The add and edit product form: words in both languages, text to numbers, errors to fields, and how the screens are wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EMPTY_PRODUCT_FORM, parseProductForm, parseWholeNumber, productErrorField, productFormFrom, productFormWords, type ProductFormValues,
} from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const filled = (over: Partial<ProductFormValues> = {}): ProductFormValues => ({
  ...EMPTY_PRODUCT_FORM(true), name: "A", sku: "a-1", baseUnit: "box", sellingPrice: "1500", purchasePrice: "1000", ...over,
});

test("both languages have the same words and the same error codes", () => {
  const ar = productFormWords("ar");
  const en = productFormWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors), Object.keys(ar.errors));
  for (const text of [...Object.values(ar.errors), ...Object.values(en.errors)]) assert.ok(text.length > 0);
});

test("every error the core can give has a message", () => {
  const core = readFileSync(new URL("../../core/src/product-manage.ts", import.meta.url), "utf8");
  const union = /export type ProductManageErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 14);
  for (const c of codes) assert.ok(productFormWords("ar").errors[c], c);
});

test("whole numbers: digits of any script, nothing else", () => {
  assert.equal(parseWholeNumber("1500"), 1500);
  assert.equal(parseWholeNumber(" ١٢٣ "), 123);
  assert.equal(parseWholeNumber("۴۵"), 45);
  for (const bad of ["", " ", "-1", "1.5", "1,5", "1e3", "abc", "12a", "12345678901234"]) assert.equal(parseWholeNumber(bad), undefined, bad);
});

test("the form becomes values: required prices, optional maximum, empty minimum is zero", () => {
  const ok = parseProductForm(filled());
  assert.deepEqual(ok, { ok: true, value: { name: "A", sku: "a-1", baseUnit: "box", categoryId: null, sellingPrice: 1500, purchasePrice: 1000, minStock: 0, maxStock: null } });
  assert.deepEqual(parseProductForm(filled({ minStock: "", maxStock: "٩٩" })), {
    ok: true, value: { name: "A", sku: "a-1", baseUnit: "box", categoryId: null, sellingPrice: 1500, purchasePrice: 1000, minStock: 0, maxStock: 99 },
  });
  assert.deepEqual(parseProductForm(filled({ sellingPrice: "" })), { ok: false, code: "price_invalid" });
  assert.deepEqual(parseProductForm(filled({ purchasePrice: "x" })), { ok: false, code: "cost_invalid" });
  assert.deepEqual(parseProductForm(filled({ minStock: "-2" })), { ok: false, code: "min_stock_invalid" });
  assert.deepEqual(parseProductForm(filled({ maxStock: "1.5" })), { ok: false, code: "max_stock_invalid" });
});

test("a person who may not see the cost sends no purchase price at all", () => {
  const form = filled({ purchasePrice: null });
  const result = parseProductForm(form);
  assert.equal(result.ok, true);
  assert.equal(result.ok && "purchasePrice" in result.value, false);
  const loaded = productFormFrom({
    name: "A", sku: "A-1", baseUnit: "box", categoryId: null, sellingPrice: 5, purchasePrice: null, costVisible: false, minStock: 1, maxStock: null,
  });
  assert.equal(loaded.purchasePrice, null);
  assert.equal(loaded.maxStock, "");
  assert.equal(EMPTY_PRODUCT_FORM(false).purchasePrice, null);
});

test("errors point to their field; whole-form errors point to none", () => {
  assert.equal(productErrorField("sku_taken"), "sku");
  assert.equal(productErrorField("cost_invalid"), "purchasePrice");
  assert.equal(productErrorField("max_stock_invalid"), "maxStock");
  for (const code of ["conflict", "forbidden", "failed", "not_found"]) assert.equal(productErrorField(code), undefined);
});

test("the screens use the core, keep the version, never log, and hold no Arabic of their own", () => {
  const form = read("ProductForm.tsx");
  const screen = read("ProductsScreen.tsx");
  assert.match(form, /createProduct\(/);
  assert.match(form, /updateProduct\(/);
  assert.match(form, /expectedVersion/);
  assert.match(screen, /getProductForEdit\(/);
  for (const code of [form, screen]) {
    assert.doesNotMatch(code, /\bconsole\./);
    assert.doesNotMatch(noComments(code), /[\u0621-\u064A]/);
  }
});
