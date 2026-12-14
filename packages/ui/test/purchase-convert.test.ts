// Task 4.16.5.5. Converting an approved purchase request into a draft purchase order: words, prices typed per line, error fields,
// and the wiring of the screens (the details button, the list section, the signed-in screen).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  convertErrorField, convertFormFrom, parseConvertForm, patchConvertLine, purchaseConvertWords, purchaseDocActions, purchaseDocFormWords, purchaseOrderWords,
  type ConvertFormValues, type PurchaseFormSource,
} from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/purchase-orders.ts", import.meta.url), "utf8");
const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const source = (): PurchaseFormSource => ({
  header: { id: "r1", status: "approved", supplier_id: "s1", row_version: 3 },
  supplierName: "مورد الشمال",
  lines: [
    { row: { id: "i1", product_id: "p1", product_unit_id: null, unit_quantity: 4, note: "عاجل" }, productName: "بنادول", baseUnit: "علبة", unitName: null },
    { row: { id: "i2", product_id: "p2", product_unit_id: "u9", unit_quantity: 2, note: null }, productName: "أموكسيل", baseUnit: "شريط", unitName: "كرتون" },
  ],
});
const priced = (patch: Partial<ConvertFormValues> = {}): ConvertFormValues => {
  const base = convertFormFrom(source());
  return { ...base, lines: base.lines.map((l, i) => ({ ...l, unitPrice: i === 0 ? "1500" : "٢٥٠٠" })), ...patch };
};

test("both languages have the same convert words, none empty, and they differ", () => {
  const ar = purchaseConvertWords("ar");
  const en = purchaseConvertWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const text of [...Object.values(ar), ...Object.values(en)]) assert.ok(text.length > 0);
  assert.notEqual(ar.title, en.title);
});

test("the request becomes the form: supplier kept, one empty price per line, counts copied, discount and tax 0", () => {
  const form = convertFormFrom(source());
  assert.equal(form.supplierId, "s1");
  assert.equal(form.supplierName, "مورد الشمال");
  assert.equal(form.lines.length, 2);
  assert.deepEqual(form.lines.map((l) => l.requestItemId), ["i1", "i2"]);
  assert.deepEqual(form.lines.map((l) => l.unitPrice), ["", ""]);
  assert.deepEqual(form.lines.map((l) => l.unitQuantity), ["4", "2"]);
  assert.deepEqual(form.lines.map((l) => [l.discount, l.tax]), [["0", "0"], ["0", "0"]]);
  assert.equal(form.lines[1]?.unitName, "كرتون");
  const none = convertFormFrom({ ...source(), header: { id: "r1", status: "approved", supplier_id: null }, supplierName: null });
  assert.equal(none.supplierId, null);
});

test("typed text becomes the numbers the core takes (Arabic digits too); an empty date is left out; empty discount and tax are 0", () => {
  const form = priced({ invoiceDiscount: "٥٠", expectedDate: " 2026-12-30 " });
  const base = form.lines[0]!;
  const result = parseConvertForm({ ...form, lines: [{ ...base, discount: "", tax: "10" }, form.lines[1]!] });
  assert.deepEqual(result, { ok: true, value: {
    supplierId: "s1", expectedDate: "2026-12-30", invoiceDiscount: 50,
    prices: [
      { requestItemId: "i1", unitPrice: 1500, discount: 0, tax: 10 },
      { requestItemId: "i2", unitPrice: 2500, discount: 0, tax: 0 },
    ],
  } });
  const dated = parseConvertForm(priced({ businessDate: " 2026-12-01 " }));
  assert.ok(dated.ok && dated.value.businessDate === "2026-12-01");
  const today = parseConvertForm(priced());
  assert.ok(today.ok && !("businessDate" in today.value) && today.value.expectedDate === null && today.value.invoiceDiscount === 0);
});

test("a supplier and a price for EVERY line are required; each problem names its field or line", () => {
  assert.deepEqual(parseConvertForm(priced({ supplierId: null, supplierName: null })), { ok: false, code: "supplier_not_found", field: "supplier" });
  assert.deepEqual(parseConvertForm(convertFormFrom(source())), { ok: false, code: "price_invalid", line: 0 });
  const second = priced();
  assert.deepEqual(parseConvertForm({ ...second, lines: [second.lines[0]!, { ...second.lines[1]!, unitPrice: "" }] }), { ok: false, code: "price_invalid", line: 1 });
  assert.deepEqual(parseConvertForm({ ...second, lines: [{ ...second.lines[0]!, unitPrice: "12.5" }, second.lines[1]!] }), { ok: false, code: "price_invalid", line: 0 });
  assert.deepEqual(parseConvertForm({ ...second, lines: [{ ...second.lines[0]!, discount: "-1" }, second.lines[1]!] }), { ok: false, code: "discount_invalid", line: 0 });
  assert.deepEqual(parseConvertForm({ ...second, lines: [second.lines[0]!, { ...second.lines[1]!, tax: "x" }] }), { ok: false, code: "tax_invalid", line: 1 });
  assert.deepEqual(parseConvertForm(priced({ invoiceDiscount: "abc" })), { ok: false, code: "discount_invalid", field: "invoiceDiscount" });
  assert.deepEqual(parseConvertForm(priced({ lines: [] })), { ok: false, code: "lines_invalid", field: "lines" });
  // a price of 0 is allowed (the core accepts it)
  const free = priced();
  assert.equal(parseConvertForm({ ...free, lines: [{ ...free.lines[0]!, unitPrice: "0" }, free.lines[1]!] }).ok, true);
});

test("patching a price touches only its line", () => {
  const form = convertFormFrom(source());
  const next = patchConvertLine(form.lines, "i2", { unitPrice: "900" });
  assert.equal(next[0]?.unitPrice, "");
  assert.equal(next[1]?.unitPrice, "900");
  assert.equal(form.lines[1]?.unitPrice, "");
});

test("errors of the core go to their header field; the rest are shown for the whole form", () => {
  assert.equal(convertErrorField("date_invalid"), "businessDate");
  assert.equal(convertErrorField("date_future"), "businessDate");
  assert.equal(convertErrorField("expected_date_invalid"), "expectedDate");
  assert.equal(convertErrorField("supplier_inactive"), "supplier");
  assert.equal(convertErrorField("supplier_not_found"), "supplier");
  assert.equal(convertErrorField("lines_invalid"), "lines");
  for (const code of ["price_invalid", "not_approved", "conflict", "product_inactive", "forbidden", "failed"]) assert.equal(convertErrorField(code), undefined);
});

test("every error the conversion can show has a message in both languages, and the core really raises them", () => {
  for (const language of ["ar", "en"] as const) {
    const words = purchaseOrderWords(language);
    for (const code of ["not_approved", "not_found", "conflict", "supplier_not_found", "supplier_inactive", "date_invalid", "date_future", "expected_date_invalid",
      "price_invalid", "discount_invalid", "tax_invalid", "product_inactive", "amount_too_large", "forbidden", "failed"]) {
      assert.ok(words.errors[code], `${language} ${code}`);
    }
    assert.ok(words.converted.length > 0 && words.convert.length > 0 && words.convertPricesHint.length > 0);
  }
  const start = core.indexOf("export async function convertRequestToOrder");
  assert.ok(start > 0);
  const body = core.slice(start);
  for (const code of ["not_approved", "supplier_not_found", "price_invalid", "product_inactive", "expected_date_invalid"]) assert.match(body, new RegExp(`fail\\("${code}"\\)`), code);
});

test("the shape of the conversion is the one of the core (the same keys)", () => {
  const block = /export interface PurchaseConversion \{([\s\S]*?)\n\}/.exec(core)?.[1] ?? "";
  for (const key of ["supplierId", "businessDate", "expectedDate", "invoiceDiscount", "prices", "expectedVersion"]) assert.match(block, new RegExp(`\\b${key}\\??:`), key);
  for (const key of ["requestItemId", "unitPrice", "discount", "tax"]) assert.match(block, new RegExp(`\\b${key}\\??:`), key);
  assert.match(core, /async function convertRequestToOrder\(\s*store: PurchaseStore, scope: Scope, requestId: string, input: PurchaseConversion/);
});

test("the button to convert follows purchaseDocActions: an approved request and purchases.create only", () => {
  assert.equal(purchaseDocActions("request", "approved", ["purchases.create"]).convert, true);
  assert.equal(purchaseDocActions("request", "approved", ["purchases.void"]).convert, false);
  assert.equal(purchaseDocActions("request", "draft", ["purchases.create"]).convert, false);
  assert.equal(purchaseDocActions("request", "converted", ["purchases.create"]).convert, false);
  assert.equal(purchaseDocActions("order", "approved", ["purchases.create"]).convert, false);
});

test("every word the conversion screen uses exists, in both languages", () => {
  const c = noComments(read("PurchaseConvertForm.tsx"));
  const sets: Record<string, (language: "ar" | "en") => Record<string, unknown>> = {
    words: (l) => purchaseOrderWords(l) as unknown as Record<string, unknown>,
    form: (l) => purchaseDocFormWords(l) as unknown as Record<string, unknown>,
    convert: (l) => purchaseConvertWords(l) as unknown as Record<string, unknown>,
  };
  let count = 0;
  for (const [name, get] of Object.entries(sets)) {
    for (const m of c.matchAll(new RegExp(`\\b${name}\\.([a-zA-Z]+)`, "g"))) {
      count += 1;
      for (const language of ["ar", "en"] as const) assert.ok((m[1] as string) in get(language), `${language} ${name}.${m[1]}`);
    }
  }
  assert.ok(count >= 20);
});

test("only the conversion screen converts; it asks first, passes the version it opened, and never touches the database itself", () => {
  const c = noComments(read("PurchaseConvertForm.tsx"));
  assert.equal((c.match(/\bconvertRequestToOrder\(/g) ?? []).length, 1);
  assert.match(c, /convertRequestToOrder\(storage, scope, requestId, \{ \.\.\.parsed\.value, expectedVersion: version \}\)/);
  assert.match(c, /row_version/);
  assert.match(c, /getPurchaseRequestView/);
  assert.match(c, /"approved"/);
  assert.match(c, /purchases\.create/);
  assert.match(c, /products\.view/);
  // the conversion starts only from the confirmation button, and nothing is pressed twice
  assert.equal((c.match(/void submit\(\)/g) ?? []).length, 1);
  assert.match(c, /confirming \? \([\s\S]*convert\.confirmText[\s\S]*void submit\(\)/);
  assert.match(c, /if \(busy\) return;/);
  assert.doesNotMatch(c, /\.insert\(|\.update\(|\.transaction\(|\.remove\(/);
  for (const file of ["PurchaseDocDetails.tsx", "PurchaseDocsSection.tsx", "SignedInScreen.tsx"]) {
    assert.doesNotMatch(noComments(read(file)), /\bconvertRequestToOrder\b/, file);
  }
});

test("old answers are kept out, no exception text is shown, no console, and no Arabic of its own", () => {
  const c = noComments(read("PurchaseConvertForm.tsx"));
  assert.match(c, /let active = true/);
  assert.match(c, /return \(\) => \{ active = false; \};/);
  assert.doesNotMatch(c, /\bconsole\./);
  assert.doesNotMatch(c, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(c, /[\u0621-\u064A]/);
});

test("the screens are wired: details button -> conversion form -> the new order opens with a notice; the section is in the signed-in screen", () => {
  const details = noComments(read("PurchaseDocDetails.tsx"));
  assert.match(details, /actions\.convert && onConvert !== undefined/);
  assert.match(details, /words\.convert\b/);
  assert.match(details, /"converted"/);
  const list = noComments(read("PurchaseDocsSection.tsx"));
  assert.match(list, /import \{ PurchaseConvertForm \} from "\.\/PurchaseConvertForm";/);
  assert.match(list, /<PurchaseConvertForm storage=\{storage\} requestId=\{converting\}/);
  assert.match(list, /onConvert=\{\(\) => \{ setConverting\(open\.id\); setOpen\(null\); \}\}/);
  assert.match(list, /onConverted=\{\(orderId\) => \{[^}]*setOpen\(\{ kind: "order", id: orderId, notice: "converted" \}\)/);
  assert.match(list, /setKind\("order"\)/);
  // cancelling the conversion goes back to the request
  assert.match(list, /setConverting\(null\); setOpen\(\{ kind: "request", id \}\)/);
  assert.match(read("SignedInScreen.tsx"), /<PurchaseDocsSection storage=\{storage\} \/>/);
});
