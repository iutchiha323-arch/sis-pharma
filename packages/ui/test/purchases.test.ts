// Task 4.14. The words of the purchase invoice screens in both languages, and how typed numbers of a line are read.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parsePurchaseLine, previewLineTotal, purchaseStatusLabel, purchaseWords } from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/purchases.ts", import.meta.url), "utf8");

test("both languages have the same words, statuses and messages, none empty", () => {
  const ar = purchaseWords("ar");
  const en = purchaseWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["statuses", "lineErrors", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.deepEqual(Object.keys(ar.statuses), ["draft", "completed", "void"]);
});

test("every error the core can give has a message in both languages, and no message is without a code", () => {
  const union = /export type PurchaseErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 25);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(purchaseWords(language).errors[c], `${language} ${c}`);
  assert.deepEqual(Object.keys(purchaseWords("ar").errors), codes);
  for (const c of Object.keys(purchaseWords("ar").lineErrors)) assert.ok(codes.includes(c), c);
});

test("the limits written in the words are the limits of the core", () => {
  assert.match(core, /PURCHASE_LINES_MAX = 200;/);
  assert.match(core, /PURCHASE_INVOICE_NO_MAX = 50;/);
  assert.match(core, /PURCHASE_REASON_MAX = 200;/);
  for (const language of ["ar", "en"] as const) {
    const w = purchaseWords(language);
    assert.match(w.errors["lines_invalid"] ?? "", /200/);
    assert.match(w.errors["invoice_invalid"] ?? "", /50/);
    assert.match(w.errors["reason_required"] ?? "", /200/);
    assert.match(w.invoiceNoHint, /50/);
    assert.match(w.cancelReasonHint, /200/);
  }
});

test("the status of the schema is named in both languages, and an unknown one is shown as it is", () => {
  assert.match(core, /PurchaseStatus = "draft" \| "completed" \| "void"/);
  assert.equal(purchaseStatusLabel("draft", "en"), "Draft");
  assert.equal(purchaseStatusLabel("void", "ar"), "ملغاة");
  assert.equal(purchaseStatusLabel("weird", "ar"), "weird");
});

test("typed numbers of a line: digits of both scripts, empty discount and tax are zero, the rest is refused", () => {
  assert.deepEqual(parsePurchaseLine({ unitQuantity: "٣", unitPrice: " 1200 ", discount: "", tax: "" }), { ok: true, value: { unitQuantity: 3, unitPrice: 1200, discount: 0, tax: 0 } });
  assert.deepEqual(parsePurchaseLine({ unitQuantity: "1", unitPrice: "0", discount: "5", tax: "۷" }), { ok: true, value: { unitQuantity: 1, unitPrice: 0, discount: 5, tax: 7 } });
  const bad = (v: Partial<Record<"unitQuantity" | "unitPrice" | "discount" | "tax", string>>) => parsePurchaseLine({ unitQuantity: "1", unitPrice: "10", discount: "", tax: "", ...v });
  assert.deepEqual(bad({ unitQuantity: "0" }), { ok: false, code: "quantity_invalid" });
  assert.deepEqual(bad({ unitQuantity: "" }), { ok: false, code: "quantity_invalid" });
  assert.deepEqual(bad({ unitQuantity: "1.5" }), { ok: false, code: "quantity_invalid" });
  assert.deepEqual(bad({ unitPrice: "" }), { ok: false, code: "price_invalid" });
  assert.deepEqual(bad({ unitPrice: "-3" }), { ok: false, code: "price_invalid" });
  assert.deepEqual(bad({ discount: "x" }), { ok: false, code: "discount_invalid" });
  assert.deepEqual(bad({ tax: "1,5" }), { ok: false, code: "tax_invalid" });
});

test("the line total on the screen follows the core's formula, and is null while the line is not valid", () => {
  assert.equal(previewLineTotal({ unitQuantity: 3, unitPrice: 1000, discount: 100, tax: 50 }), 2950);
  assert.equal(previewLineTotal({ unitQuantity: 1, unitPrice: 100, discount: 100, tax: 0 }), 0);
  assert.equal(previewLineTotal({ unitQuantity: 1, unitPrice: 100, discount: 101, tax: 0 }), null);
  assert.equal(previewLineTotal({ unitQuantity: 9_000_000_000, unitPrice: 9_000_000_000, discount: 0, tax: 0 }), null);
});
