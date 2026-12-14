// Task 4.16.5.4. The purchase form: words, text to values, error fields, and filling the form from an existing document.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EMPTY_PURCHASE_FORM, newPurchaseFormLine, parsePurchaseDocForm, patchPurchaseLine, purchaseDocFormWords, purchaseFormErrorField, purchaseFormFrom,
  purchaseFormTitle, purchaseLineErrorField, purchaseLineHeading, purchaseOrderWords, purchaseUnitLabel, removePurchaseLine, type PurchaseFormLine, type PurchaseFormValues,
} from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/purchase-orders.ts", import.meta.url), "utf8");

const line = (key: string, patch: Partial<PurchaseFormLine> = {}): PurchaseFormLine => ({
  ...newPurchaseFormLine(key, { id: `p-${key}`, name: `منتج ${key}`, baseUnit: "علبة" }), unitPrice: "1500", ...patch,
});
const form = (patch: Partial<PurchaseFormValues> = {}): PurchaseFormValues => ({ ...EMPTY_PURCHASE_FORM, supplierId: "s1", supplierName: "مورد", lines: [line("a")], ...patch });

test("both languages have the same words, none empty; the titles and small labels follow the kind", () => {
  const ar = purchaseDocFormWords("ar");
  const en = purchaseDocFormWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const text of [...Object.values(ar), ...Object.values(en)]) assert.ok(text.length > 0);
  assert.notEqual(ar.newOrder, en.newOrder);
  assert.equal(purchaseFormTitle("request", false, "en"), en.newRequest);
  assert.equal(purchaseFormTitle("order", false, "ar"), ar.newOrder);
  assert.equal(purchaseFormTitle("request", true, "ar"), ar.editRequest);
  assert.equal(purchaseFormTitle("order", true, "en"), en.editOrder);
  assert.equal(purchaseUnitLabel("علبة", 10), "علبة ×10");
  assert.equal(purchaseLineHeading(2, "ar"), "السطر 2");
  assert.equal(purchaseLineHeading(2, "en"), "Line 2");
});

test("every error the form can show has a message, in both languages", () => {
  for (const language of ["ar", "en"] as const) {
    const words = purchaseOrderWords(language);
    for (const code of ["supplier_not_found", "note_invalid", "discount_invalid", "lines_invalid", "line_invalid", "duplicate_line", "quantity_invalid", "price_invalid", "tax_invalid"]) {
      assert.ok(words.errors[code], `${language} ${code}`);
    }
  }
});

test("an order: text becomes numbers (Arabic digits too); empty discount and tax are 0; the number is left out when empty", () => {
  const result = parsePurchaseDocForm("order", form({ invoiceDiscount: "٥٠", lines: [line("a", { unitQuantity: "٣", unitPrice: "٢٥٠٠", discount: "", tax: "10" })] }), "create");
  assert.deepEqual(result, { ok: true, value: {
    supplierId: "s1", note: null, expectedDate: null, invoiceDiscount: 50,
    lines: [{ productId: "p-a", unitId: null, unitQuantity: 3, unitPrice: 2500, discount: 0, tax: 10 }],
  } });
});

test("creating sends a typed number and date; editing never sends the number; an empty date is left out", () => {
  const typed = form({ number: " PO-77 ", businessDate: "2026-12-01", expectedDate: "2026-12-10", note: "  عاجل  " });
  const created = parsePurchaseDocForm("order", typed, "create");
  assert.ok(created.ok);
  if (created.ok) assert.deepEqual([created.value.number, created.value.businessDate, created.value.expectedDate, created.value.note], ["PO-77", "2026-12-01", "2026-12-10", "عاجل"]);
  const edited = parsePurchaseDocForm("order", typed, "edit");
  assert.ok(edited.ok);
  if (edited.ok) assert.equal("number" in edited.value, false);
  const plain = parsePurchaseDocForm("order", form(), "create");
  assert.ok(plain.ok);
  if (plain.ok) assert.equal("businessDate" in plain.value || "number" in plain.value, false);
});

test("a request may have no supplier and has no money; a line carries a count and a note", () => {
  const result = parsePurchaseDocForm("request", form({ supplierId: null, supplierName: null, lines: [line("a", { unitQuantity: "4", note: " ناقص " })] }), "create");
  assert.deepEqual(result, { ok: true, value: { supplierId: null, note: null, lines: [{ productId: "p-a", unitId: null, unitQuantity: 4, note: "ناقص" }] } });
});

test("an order without a supplier, without lines or with too many lines is refused, with the field", () => {
  assert.deepEqual(parsePurchaseDocForm("order", form({ supplierId: null }), "create"), { ok: false, code: "supplier_not_found", field: "supplier" });
  assert.deepEqual(parsePurchaseDocForm("order", form({ lines: [] }), "create"), { ok: false, code: "lines_invalid", field: "lines" });
  const many = Array.from({ length: 201 }, (_, i) => line(String(i)));
  assert.deepEqual(parsePurchaseDocForm("request", form({ lines: many }), "create"), { ok: false, code: "lines_invalid", field: "lines" });
  assert.equal(parsePurchaseDocForm("request", form({ lines: many.slice(0, 200) }), "create").ok, true);
});

test("bad header text names its field", () => {
  assert.deepEqual(parsePurchaseDocForm("order", form({ invoiceDiscount: "1.5" }), "create"), { ok: false, code: "discount_invalid", field: "invoiceDiscount" });
  assert.deepEqual(parsePurchaseDocForm("order", form({ invoiceDiscount: "-1" }), "create"), { ok: false, code: "discount_invalid", field: "invoiceDiscount" });
  assert.deepEqual(parsePurchaseDocForm("request", form({ note: "x".repeat(501) }), "create"), { ok: false, code: "note_invalid", field: "note" });
  assert.equal(parsePurchaseDocForm("request", form({ note: "x".repeat(500) }), "create").ok, true);
});

test("bad line text names the line (counting from 0) and the code", () => {
  const at = (patch: Partial<PurchaseFormLine>) => parsePurchaseDocForm("order", form({ lines: [line("a"), line("b", patch)] }), "create");
  assert.deepEqual(at({ unitQuantity: "0" }), { ok: false, code: "quantity_invalid", line: 1 });
  assert.deepEqual(at({ unitQuantity: "" }), { ok: false, code: "quantity_invalid", line: 1 });
  assert.deepEqual(at({ unitPrice: "" }), { ok: false, code: "price_invalid", line: 1 });
  assert.deepEqual(at({ unitPrice: "12.5" }), { ok: false, code: "price_invalid", line: 1 });
  assert.deepEqual(at({ discount: "x" }), { ok: false, code: "discount_invalid", line: 1 });
  assert.deepEqual(at({ tax: "-3" }), { ok: false, code: "tax_invalid", line: 1 });
  assert.deepEqual(at({ productId: "" }), { ok: false, code: "line_invalid", line: 1 });
  const request = parsePurchaseDocForm("request", form({ lines: [line("a", { unitQuantity: "0" })] }), "create");
  assert.deepEqual(request, { ok: false, code: "quantity_invalid", line: 0 });
  assert.deepEqual(parsePurchaseDocForm("request", form({ lines: [line("a", { note: "x".repeat(501) })] }), "create"), { ok: false, code: "note_invalid", line: 0 });
});

test("the same product and unit twice is refused on the second line; another unit of the same product is fine", () => {
  const same = parsePurchaseDocForm("order", form({ lines: [line("a"), line("b", { productId: "p-a" })] }), "create");
  assert.deepEqual(same, { ok: false, code: "duplicate_line", line: 1 });
  const other = parsePurchaseDocForm("order", form({ lines: [line("a"), line("b", { productId: "p-a", unitId: "u1", unitName: "كرتون" })] }), "create");
  assert.equal(other.ok, true);
});

test("error fields: header errors go to their field, line errors to their line field, the rest to the whole form", () => {
  assert.equal(purchaseFormErrorField("number_taken"), "number");
  assert.equal(purchaseFormErrorField("date_future"), "businessDate");
  assert.equal(purchaseFormErrorField("expected_date_invalid"), "expectedDate");
  assert.equal(purchaseFormErrorField("supplier_inactive"), "supplier");
  assert.equal(purchaseFormErrorField("lines_invalid"), "lines");
  assert.equal(purchaseFormErrorField("conflict"), undefined);
  assert.equal(purchaseLineErrorField("price_invalid"), "unitPrice");
  assert.equal(purchaseLineErrorField("quantity_invalid"), "unitQuantity");
  assert.equal(purchaseLineErrorField("duplicate_line"), undefined);
});

test("the codes this form names are codes of the core, and the core still takes the same input", () => {
  const union = /export type PurchaseOrderErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = new Set([...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string));
  for (const c of ["number_invalid", "number_taken", "date_invalid", "date_future", "expected_date_invalid", "note_invalid", "supplier_not_found", "supplier_inactive", "lines_invalid", "line_invalid", "duplicate_line", "quantity_invalid", "price_invalid", "discount_invalid", "tax_invalid"]) {
    assert.ok(codes.has(c), c);
  }
  for (const name of ["businessDate", "supplierId", "expectedDate", "invoiceDiscount", "unitQuantity", "unitPrice", "unitId", "productId", "expectedVersion"]) assert.ok(core.includes(name), name);
});

test("an existing order fills the form again; the discount of the whole document is what the lines leave", () => {
  const source = {
    header: { order_no: "PO-000007", business_date: "2026-12-01", supplier_id: "s9", expected_date: "2026-12-09", note: null, discount: 70, status: "draft" },
    supplierName: "مورد الشمال",
    lines: [
      { row: { id: "i1", product_id: "p1", product_unit_id: null, unit_quantity: 2, unit_price: 1000, discount: 20, tax: 0 }, productName: "باراسيتامول", baseUnit: "علبة", unitName: null },
      { row: { id: "i2", product_id: "p2", product_unit_id: "u2", unit_quantity: 1, unit_price: 5000, discount: 0, tax: 100 }, productName: "فيتامين", baseUnit: "حبة", unitName: "كرتون" },
    ],
  } as const;
  const values = purchaseFormFrom("order", source);
  assert.equal(values.number, "PO-000007");
  assert.equal(values.supplierId, "s9");
  assert.equal(values.supplierName, "مورد الشمال");
  assert.equal(values.expectedDate, "2026-12-09");
  assert.equal(values.note, "");
  assert.equal(values.invoiceDiscount, "50");
  assert.deepEqual(values.lines.map((l) => [l.key, l.productId, l.productName, l.unitId, l.unitName, l.unitQuantity, l.unitPrice, l.discount, l.tax]), [
    ["line-i1", "p1", "باراسيتامول", null, null, "2", "1000", "20", "0"],
    ["line-i2", "p2", "فيتامين", "u2", "كرتون", "1", "5000", "0", "100"],
  ]);
  // Filled and parsed again, it is the same document (nothing is lost or changed by opening the form).
  const again = parsePurchaseDocForm("order", values, "edit");
  assert.deepEqual(again, { ok: true, value: {
    businessDate: "2026-12-01", supplierId: "s9", note: null, expectedDate: "2026-12-09", invoiceDiscount: 50,
    lines: [
      { productId: "p1", unitId: null, unitQuantity: 2, unitPrice: 1000, discount: 20, tax: 0 },
      { productId: "p2", unitId: "u2", unitQuantity: 1, unitPrice: 5000, discount: 0, tax: 100 },
    ],
  } });
});

test("an existing request fills the form again, with no money and no supplier when it had none", () => {
  const values = purchaseFormFrom("request", {
    header: { request_no: "PR-000003", business_date: "2026-12-02", supplier_id: null, note: "للأسبوع القادم" },
    supplierName: null,
    lines: [{ row: { id: "r1", product_id: "p1", product_unit_id: null, unit_quantity: 6, note: "ناقص" }, productName: "منتج", baseUnit: "علبة", unitName: null }],
  });
  assert.equal(values.supplierId, null);
  assert.equal(values.note, "للأسبوع القادم");
  assert.equal(values.invoiceDiscount, "");
  assert.deepEqual(values.lines.map((l) => [l.unitQuantity, l.note, l.unitPrice]), [["6", "ناقص", ""]]);
  assert.deepEqual(parsePurchaseDocForm("request", values, "edit"), { ok: true, value: {
    businessDate: "2026-12-02", supplierId: null, note: "للأسبوع القادم", lines: [{ productId: "p1", unitId: null, unitQuantity: 6, note: "ناقص" }],
  } });
});

test("patching and removing a line touch only that line", () => {
  const lines = [line("a"), line("b")];
  const patched = patchPurchaseLine(lines, "b", { unitQuantity: "9", unitId: "u1", unitName: "كرتون" });
  assert.equal(patched[0], lines[0]);
  assert.deepEqual([patched[1]?.unitQuantity, patched[1]?.unitId, patched[1]?.productId], ["9", "u1", "p-b"]);
  assert.deepEqual(removePurchaseLine(patched, "a").map((l) => l.key), ["b"]);
  assert.equal(removePurchaseLine(lines, "zzz").length, 2);
});
