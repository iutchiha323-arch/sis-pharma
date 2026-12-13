// Task 4.6. The units and barcodes section: words in both languages, text to numbers, errors to fields, and how the screen is wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EMPTY_UNIT_FORM, isBarcodeFieldError, parseUnitForm, productUnitsWords, unitErrorField, unitFormFrom,
} from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("both languages have the same words and the same error codes", () => {
  const ar = productUnitsWords("ar");
  const en = productUnitsWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors), Object.keys(ar.errors));
  assert.deepEqual(Object.keys(en.statuses), Object.keys(ar.statuses));
  for (const text of [...Object.values(ar.errors), ...Object.values(en.errors)]) assert.ok(text.length > 0);
});

test("every error the core can give has a message", () => {
  const core = readFileSync(new URL("../../core/src/product-units.ts", import.meta.url), "utf8");
  const union = /export type ProductUnitErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 15);
  for (const c of codes) {
    assert.ok(productUnitsWords("ar").errors[c], c);
    assert.ok(productUnitsWords("en").errors[c], c);
  }
});

test("the unit form becomes values: both numbers are required, digits of any script", () => {
  assert.deepEqual(parseUnitForm({ name: "علبة", factor: "١٢", sellingPrice: "2800" }), { ok: true, value: { name: "علبة", factor: 12, sellingPrice: 2800 } });
  assert.deepEqual(parseUnitForm({ name: "x", factor: "", sellingPrice: "5" }), { ok: false, code: "factor_invalid" });
  assert.deepEqual(parseUnitForm({ name: "x", factor: "1.5", sellingPrice: "5" }), { ok: false, code: "factor_invalid" });
  assert.deepEqual(parseUnitForm({ name: "x", factor: "10", sellingPrice: "-5" }), { ok: false, code: "price_invalid" });
  assert.deepEqual(parseUnitForm(EMPTY_UNIT_FORM), { ok: false, code: "factor_invalid" });
  assert.deepEqual(unitFormFrom({ name: "A", factor: 10, sellingPrice: 7 }), { name: "A", factor: "10", sellingPrice: "7" });
});

test("errors point to their field; whole-section errors point to none", () => {
  assert.equal(unitErrorField("unit_name_taken"), "name");
  assert.equal(unitErrorField("factor_locked"), "factor");
  assert.equal(unitErrorField("price_invalid"), "sellingPrice");
  for (const c of ["conflict", "forbidden", "failed", "unit_not_found", "barcode_taken"]) assert.equal(unitErrorField(c), undefined, c);
  for (const c of ["barcode_invalid", "barcode_checksum", "barcode_taken"]) assert.equal(isBarcodeFieldError(c), true, c);
  assert.equal(isBarcodeFieldError("factor_invalid"), false);
});

test("the screen uses the core, keeps the version, never logs, and holds no Arabic of its own", () => {
  const section = read("ProductUnitsSection.tsx");
  for (const call of ["getProductPackaging\\(", "addProductUnit\\(", "updateProductUnit\\(", "addProductBarcode\\(", "setProductBarcodeStatus\\(", "expectedVersion"]) {
    assert.match(section, new RegExp(call), call);
  }
  assert.match(read("ProductForm.tsx"), /<ProductUnitsSection\b/);
  for (const code of [section, read("ProductForm.tsx")]) {
    assert.doesNotMatch(code, /\bconsole\./);
    assert.doesNotMatch(noComments(code), /[\u0621-\u064A]/);
  }
});
