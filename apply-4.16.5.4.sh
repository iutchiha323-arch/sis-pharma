#!/usr/bin/env bash
# Task 4.16.5.4: the purchase request / purchase order form (create and edit a draft), the "New" and "Edit" buttons. UI only: the core and the database are NOT changed.
# Safe to run twice. It never exits your terminal: run it with `bash`, as the paste block does.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/purchase-orders.ts "Finish and commit 4.16.2 and 4.16.3 first."
need packages/ui/src/purchase-orders.ts "Finish and commit 4.16.5.1 first."
need apps/mobile/src/PurchaseDocsSection.tsx "Finish and commit 4.16.5.2 first."
need apps/mobile/src/PurchaseDocDetails.tsx "Finish and commit 4.16.5.3 first."
need packages/ui/src/index.ts "Are you in the repo root?"
echo "== writing files"
cat > packages/ui/src/purchase-doc-form.ts <<'SIS_4_16_5_4_FILE_0_EOF'
// Task 4.16.5.4. The purchase request / purchase order FORM: its words (Arabic and English), how typed text becomes the values the core takes,
// which field each error belongs to, and how an existing document fills the form again. Pure: nothing here reads the database, the clock or the permissions.
// The core (purchase-orders.ts) checks every rule again; this only turns text into numbers and names the problem.
import { parseWholeNumber } from "./product-form.ts";
import { parseRequestLine, type PurchaseDocKind } from "./purchase-orders.ts";
import type { AppLanguage } from "./rtl.ts";

/** Same limit as the core: a document has at most 200 lines. */
export const PURCHASE_LINES_MAX = 200;

const AR = {
  newRequest: "طلب شراء جديد",
  newOrder: "أمر شراء جديد",
  editRequest: "تعديل طلب الشراء",
  editOrder: "تعديل أمر الشراء",
  formNote: "يُحفظ المستند مسودة ولا يغيّر المخزون. يمكن تعديله ما دام مسودة، ثم يُعتمد.",
  numberField: "رقم المستند (اختياري)",
  dateHint: "سنة-شهر-يوم. اتركه فارغاً لتاريخ اليوم.",
  dateHintEdit: "سنة-شهر-يوم.",
  expectedDateHint: "اختياري. سنة-شهر-يوم، ولا يسبق تاريخ المستند.",
  invoiceDiscountHint: "اختياري. عدد صحيح بأصغر وحدة من عملة الصيدلية.",
  moneyHint: "عدد صحيح بأصغر وحدة من عملة الصيدلية.",
  pickSupplier: "اختيار المورد",
  changeSupplier: "تغيير المورد",
  clearSupplier: "إزالة المورد",
  supplierSearch: "ابحث باسم المورد أو هاتفه",
  supplierLoading: "جارٍ تحميل الموردين…",
  supplierFailed: "تعذّر عرض الموردين. لم يتغيّر أي شيء في بياناتك.",
  supplierEmpty: "لا يوجد موردون فعّالون. أضف مورداً من الإعدادات أولاً.",
  supplierNoMatch: "لا يوجد مورد يطابق البحث.",
  supplierMore: "عرض المزيد من الموردين",
  addProduct: "إضافة منتج",
  productSearch: "ابحث بالاسم أو الرمز أو الباركود",
  productLoading: "جارٍ تحميل المنتجات…",
  productFailed: "تعذّر عرض المنتجات. لم يتغيّر أي شيء في بياناتك.",
  productEmpty: "لا توجد منتجات فعّالة. أضف منتجاً أولاً.",
  productNoMatch: "لا يوجد منتج فعّال يطابق البحث.",
  productMore: "عرض المزيد من المنتجات",
  noLines: "لم تُضف أسطراً بعد. أضف منتجاً واحداً على الأقل.",
  linesFull: "وصلت إلى الحد الأقصى للأسطر (200).",
  unitChoose: "الوحدة",
  unitsLoading: "جارٍ تحميل وحدات المنتج…",
  unitsFailed: "تعذّر عرض وحدات المنتج. الوحدة المختارة كما هي.",
  closePicker: "إغلاق القائمة",
  saveChanges: "حفظ التعديلات",
  cancelForm: "إلغاء دون حفظ",
  formLoading: "جارٍ فتح النموذج…",
  needCreate: "ليست لديك صلاحية إنشاء مستندات الشراء أو تعديلها.",
  needProducts: "نموذج الشراء يحتاج صلاحية عرض المنتجات لاختيار الأسطر وعرض أسمائها.",
  loadFailed: "تعذّر فتح النموذج. لم يتغيّر أي شيء في بياناتك.",
  back: "رجوع",
};

const EN: typeof AR = {
  newRequest: "New purchase request",
  newOrder: "New purchase order",
  editRequest: "Edit purchase request",
  editOrder: "Edit purchase order",
  formNote: "The document is saved as a draft and changes no stock. It can be edited while it is a draft, then approved.",
  numberField: "Document number (optional)",
  dateHint: "Year-month-day. Leave it empty for today's date.",
  dateHintEdit: "Year-month-day.",
  expectedDateHint: "Optional. Year-month-day, not before the document date.",
  invoiceDiscountHint: "Optional. A whole number in the smallest unit of the pharmacy currency.",
  moneyHint: "A whole number in the smallest unit of the pharmacy currency.",
  pickSupplier: "Choose the supplier",
  changeSupplier: "Change the supplier",
  clearSupplier: "Remove the supplier",
  supplierSearch: "Search by supplier name or phone",
  supplierLoading: "Loading the suppliers…",
  supplierFailed: "The suppliers could not be shown. Nothing in your data was changed.",
  supplierEmpty: "There are no active suppliers. Add a supplier in Settings first.",
  supplierNoMatch: "No supplier matches the search.",
  supplierMore: "Show more suppliers",
  addProduct: "Add a product",
  productSearch: "Search by name, code or barcode",
  productLoading: "Loading the products…",
  productFailed: "The products could not be shown. Nothing in your data was changed.",
  productEmpty: "There are no active products. Add a product first.",
  productNoMatch: "No active product matches the search.",
  productMore: "Show more products",
  noLines: "No lines yet. Add at least one product.",
  linesFull: "You reached the most lines a document can have (200).",
  unitChoose: "Unit",
  unitsLoading: "Loading the units of the product…",
  unitsFailed: "The units of the product could not be shown. The chosen unit is unchanged.",
  closePicker: "Close the list",
  saveChanges: "Save the changes",
  cancelForm: "Cancel without saving",
  formLoading: "Opening the form…",
  needCreate: "You are not allowed to create or edit purchase documents.",
  needProducts: "The purchase form needs the permission to view products, to choose the lines and show their names.",
  loadFailed: "The form could not be opened. Nothing in your data was changed.",
  back: "Back",
};

export type PurchaseDocFormWords = typeof AR;

export function purchaseDocFormWords(language: AppLanguage): PurchaseDocFormWords {
  return language === "en" ? EN : AR;
}

/** The title of the form: a new document, or the edit of one. */
export function purchaseFormTitle(kind: PurchaseDocKind, editing: boolean, language: AppLanguage): string {
  const w = purchaseDocFormWords(language);
  if (kind === "request") return editing ? w.editRequest : w.newRequest;
  return editing ? w.editOrder : w.newOrder;
}

/** "علبة ×10": the name of a pack and how many base units it holds. */
export function purchaseUnitLabel(name: string, factor: number): string {
  return `${name} ×${factor}`;
}

/** "السطر 2" / "Line 2". `number` counts from 1. */
export function purchaseLineHeading(number: number, language: AppLanguage): string {
  return language === "en" ? `Line ${number}` : `السطر ${number}`;
}

/** One line as typed. `key` only tells the lines of the screen apart; it is never saved. */
export interface PurchaseFormLine {
  readonly key: string;
  readonly productId: string;
  readonly productName: string;
  readonly baseUnit: string;
  /** null: the base unit. */
  readonly unitId: string | null;
  readonly unitName: string | null;
  readonly unitQuantity: string;
  /** Orders only. */
  readonly unitPrice: string;
  readonly discount: string;
  readonly tax: string;
  /** Requests only. */
  readonly note: string;
}

export interface PurchaseFormValues {
  readonly number: string;
  readonly businessDate: string;
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly expectedDate: string;
  readonly note: string;
  readonly invoiceDiscount: string;
  readonly lines: readonly PurchaseFormLine[];
}

export const EMPTY_PURCHASE_FORM: PurchaseFormValues = Object.freeze({
  number: "", businessDate: "", supplierId: null, supplierName: null, expectedDate: "", note: "", invoiceDiscount: "", lines: [],
});

/** A new line for a product, in its base unit, with a count of 1. */
export function newPurchaseFormLine(key: string, product: { readonly id: string; readonly name: string; readonly baseUnit: string }): PurchaseFormLine {
  return { key, productId: product.id, productName: product.name, baseUnit: product.baseUnit, unitId: null, unitName: null, unitQuantity: "1", unitPrice: "", discount: "0", tax: "0", note: "" };
}

export function patchPurchaseLine(lines: readonly PurchaseFormLine[], key: string, patch: Partial<Omit<PurchaseFormLine, "key">>): readonly PurchaseFormLine[] {
  return lines.map((l) => (l.key === key ? { ...l, ...patch } : l));
}

export function removePurchaseLine(lines: readonly PurchaseFormLine[], key: string): readonly PurchaseFormLine[] {
  return lines.filter((l) => l.key !== key);
}

type Cell = string | number | null;
/** The shape of PurchaseDocView of @sis/core (a test compares them). */
export interface PurchaseFormSource {
  readonly header: Readonly<Record<string, Cell>>;
  readonly supplierName: string | null;
  readonly lines: readonly {
    readonly row: Readonly<Record<string, Cell>>;
    readonly productName: string | null;
    readonly baseUnit: string | null;
    readonly unitName: string | null;
  }[];
}

const text = (value: Cell | undefined): string => (value === null || value === undefined ? "" : String(value));

/** An existing draft as the form values. A hidden name stays empty (the form is not opened without the right to see products). */
export function purchaseFormFrom(kind: PurchaseDocKind, source: PurchaseFormSource): PurchaseFormValues {
  const head = source.header;
  const lineDiscounts = source.lines.reduce((sum, l) => sum + Number(l.row["discount"] ?? 0), 0);
  return {
    number: text(head[kind === "request" ? "request_no" : "order_no"]),
    businessDate: text(head["business_date"]),
    supplierId: typeof head["supplier_id"] === "string" && head["supplier_id"] !== "" ? head["supplier_id"] : null,
    supplierName: source.supplierName,
    expectedDate: kind === "order" ? text(head["expected_date"]) : "",
    note: text(head["note"]),
    // The discount on the whole document is what is left of the total discount after the lines' own.
    invoiceDiscount: kind === "order" ? String(Math.max(0, Number(head["discount"] ?? 0) - lineDiscounts)) : "",
    lines: source.lines.map((l) => ({
      key: `line-${text(l.row["id"])}`,
      productId: text(l.row["product_id"]),
      productName: l.productName ?? "",
      baseUnit: l.baseUnit ?? "",
      unitId: typeof l.row["product_unit_id"] === "string" && l.row["product_unit_id"] !== "" ? l.row["product_unit_id"] : null,
      unitName: l.unitName,
      unitQuantity: text(l.row["unit_quantity"]),
      unitPrice: kind === "order" ? text(l.row["unit_price"]) : "",
      discount: kind === "order" ? text(l.row["discount"]) || "0" : "0",
      tax: kind === "order" ? text(l.row["tax"]) || "0" : "0",
      note: kind === "request" ? text(l.row["note"]) : "",
    })),
  };
}

export interface ParsedPurchaseLine {
  productId: string;
  unitId: string | null;
  unitQuantity: number;
  unitPrice?: number;
  discount?: number;
  tax?: number;
  note?: string | null;
}

/** Same shape as PurchaseDocInput of @sis/core. */
export interface ParsedPurchaseDoc {
  number?: string;
  businessDate?: string;
  supplierId: string | null;
  note: string | null;
  expectedDate?: string | null;
  invoiceDiscount?: number;
  lines: ParsedPurchaseLine[];
}

export type PurchaseFormField = "number" | "businessDate" | "supplier" | "expectedDate" | "note" | "invoiceDiscount" | "lines";
export type PurchaseFormResult =
  | { readonly ok: true; readonly value: ParsedPurchaseDoc }
  | { readonly ok: false; readonly code: string; readonly field?: PurchaseFormField; readonly line?: number };

const bad = (code: string, where: { field?: PurchaseFormField; line?: number }): PurchaseFormResult => ({ ok: false, code, ...where });

/**
 * Text to values, in the order of the screen: the header first, then the lines from the first.
 * Creating: an empty number or date is left out (the core gives PR-/PO- and today's date). Editing: the number is never sent.
 * An order needs a supplier; a request may have none. A count is from 1; a price is required in an order; an empty discount or tax is 0.
 * The date text is the core's to read (Arabic digits and / or . are accepted there).
 */
export function parsePurchaseDocForm(kind: PurchaseDocKind, values: PurchaseFormValues, mode: "create" | "edit"): PurchaseFormResult {
  const value: ParsedPurchaseDoc = { supplierId: values.supplierId, note: null, lines: [] };
  const number = values.number.trim();
  if (mode === "create" && number !== "") value.number = number;
  const date = values.businessDate.trim();
  if (date !== "") value.businessDate = date;
  if (kind === "order" && values.supplierId === null) return bad("supplier_not_found", { field: "supplier" });
  const note = values.note.trim();
  if ([...note].length > 500) return bad("note_invalid", { field: "note" });
  value.note = note === "" ? null : note;
  if (kind === "order") {
    const expected = values.expectedDate.trim();
    value.expectedDate = expected === "" ? null : expected;
    if (values.invoiceDiscount.trim() === "") value.invoiceDiscount = 0;
    else {
      const extra = parseWholeNumber(values.invoiceDiscount);
      if (extra === undefined) return bad("discount_invalid", { field: "invoiceDiscount" });
      value.invoiceDiscount = extra;
    }
  }
  if (values.lines.length < 1 || values.lines.length > PURCHASE_LINES_MAX) return bad("lines_invalid", { field: "lines" });
  const seen = new Set<string>();
  for (const [index, l] of values.lines.entries()) {
    const key = `${l.productId}|${l.unitId ?? ""}`;
    if (l.productId === "") return bad("line_invalid", { line: index });
    if (seen.has(key)) return bad("duplicate_line", { line: index });
    seen.add(key);
    if (kind === "request") {
      const parsed = parseRequestLine({ unitQuantity: l.unitQuantity, note: l.note });
      if (!parsed.ok) return bad(parsed.code, { line: index });
      value.lines.push({ productId: l.productId, unitId: l.unitId, unitQuantity: parsed.value.unitQuantity, note: parsed.value.note });
      continue;
    }
    const count = parseWholeNumber(l.unitQuantity);
    if (count === undefined || count < 1) return bad("quantity_invalid", { line: index });
    const price = parseWholeNumber(l.unitPrice);
    if (price === undefined) return bad("price_invalid", { line: index });
    const discount = l.discount.trim() === "" ? 0 : parseWholeNumber(l.discount);
    if (discount === undefined) return bad("discount_invalid", { line: index });
    const tax = l.tax.trim() === "" ? 0 : parseWholeNumber(l.tax);
    if (tax === undefined) return bad("tax_invalid", { line: index });
    value.lines.push({ productId: l.productId, unitId: l.unitId, unitQuantity: count, unitPrice: price, discount, tax });
  }
  return { ok: true, value };
}

/** The header field an error of the core belongs to; undefined for errors of the whole form or of one line. */
export function purchaseFormErrorField(code: string): PurchaseFormField | undefined {
  switch (code) {
    case "number_invalid": case "number_taken": return "number";
    case "date_invalid": case "date_future": return "businessDate";
    case "expected_date_invalid": return "expectedDate";
    case "note_invalid": return "note";
    case "supplier_not_found": case "supplier_inactive": return "supplier";
    case "lines_invalid": return "lines";
    default: return undefined;
  }
}

export type PurchaseLineField = "unitQuantity" | "unitPrice" | "discount" | "tax" | "note";

/** The field of a line that a line error belongs to; undefined (for example a repeated line) means the whole line. */
export function purchaseLineErrorField(code: string): PurchaseLineField | undefined {
  switch (code) {
    case "quantity_invalid": return "unitQuantity";
    case "price_invalid": return "unitPrice";
    case "discount_invalid": return "discount";
    case "tax_invalid": return "tax";
    case "note_invalid": return "note";
    default: return undefined;
  }
}
SIS_4_16_5_4_FILE_0_EOF
cat > packages/ui/test/purchase-doc-form.test.ts <<'SIS_4_16_5_4_FILE_1_EOF'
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
SIS_4_16_5_4_FILE_1_EOF
cat > apps/mobile/src/PurchaseSupplierPicker.tsx <<'SIS_4_16_5_4_FILE_2_EOF'
// Task 4.16.5.4. The supplier list inside the purchase form: a search of ACTIVE suppliers; a tap chooses one. Read only.
// The core checks the permission again. Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { listSuppliers, type SupplierPage } from "@sis/core";
import type { Storage } from "@sis/db";
import { layout, purchaseDocFormWords } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 20;
const WAIT_MS = 300; // search after the typing pauses

type State =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly page: SupplierPage; readonly query: string };

interface Props {
  readonly storage: Storage;
  readonly busy: boolean;
  readonly onPick: (supplier: { readonly id: string; readonly name: string }) => void;
  readonly onClose: () => void;
}

export function PurchaseSupplierPicker({ storage, busy, onPick, onClose }: Props) {
  const { language } = useLanguage();
  const words = purchaseDocFormWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [state, setState] = useState<State>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: State) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await listSuppliers(storage, { pharmacyId, userId }, { query, status: "active", limit }) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit]);

  return (
    <View style={{ gap: layout.itemGap }}>
      <TextField label={words.supplierSearch} value={query} kind="search" disabled={busy} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      {state.name === "loading" ? <CardText role="bodySmall">{words.supplierLoading}</CardText> : null}
      {state.name === "failed" ? <NoticeCard notice={{ status: "danger", text: words.supplierFailed }} /> : null}
      {state.name === "ready" && state.page.total === 0 ? <CardText role="bodySmall">{state.query.trim() === "" ? words.supplierEmpty : words.supplierNoMatch}</CardText> : null}
      {state.name === "ready" ? state.page.items.map((s) => (
        <Card key={s.id} elevation="none" onPress={busy ? undefined : () => onPick({ id: s.id, name: s.name })} accessibilityLabel={s.name}>
          <CardText role="label">{s.name}</CardText>
          {s.phone !== null ? <CardText role="bodySmall" muted>{s.phone}</CardText> : null}
        </Card>
      )) : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.supplierMore} variant="secondary" disabled={busy} onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
      <Button label={words.closePicker} variant="ghost" disabled={busy} onPress={onClose} fullWidth />
    </View>
  );
}
SIS_4_16_5_4_FILE_2_EOF
cat > apps/mobile/src/PurchaseDocLines.tsx <<'SIS_4_16_5_4_FILE_3_EOF'
// Task 4.16.5.4. The lines of the purchase form: add a product (a search of ACTIVE products), choose its unit, type the count and, for an order,
// the price, discount and tax (for a request, a note), remove a line. Nothing here saves: the form parses the text and the core checks it again.
// Names and units are read with `products.view` (the form is not opened without it). Nothing typed is shown in an error or logged.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { getProductPackaging, searchProducts, type ProductPage, type ProductUnit } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  layout, newPurchaseFormLine, patchPurchaseLine, purchaseDocFormWords, purchaseLineErrorField, purchaseLineHeading, purchaseOrderWords, purchaseUnitLabel,
  PURCHASE_LINES_MAX, removePurchaseLine, type PurchaseDocKind, type PurchaseFormLine,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 20;
const WAIT_MS = 300; // search after the typing pauses

export interface LineProblem {
  /** The line, counting from 0. */
  readonly line: number;
  readonly code: string;
}

interface Props {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly lines: readonly PurchaseFormLine[];
  readonly problem: LineProblem | null;
  readonly busy: boolean;
  readonly onChange: (lines: readonly PurchaseFormLine[]) => void;
}

export function PurchaseDocLines({ storage, kind, lines, problem, busy, onChange }: Props) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [picking, setPicking] = useState(false);
  const counter = useRef(0);

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.linesTitle}</CardText>
      {lines.length === 0 ? <CardText role="bodySmall">{form.noLines}</CardText> : null}
      {lines.map((line, index) => (
        <LineCard key={line.key} storage={storage} kind={kind} line={line} number={index + 1} busy={busy}
          problemCode={problem !== null && problem.line === index ? problem.code : null}
          onPatch={(patch) => onChange(patchPurchaseLine(lines, line.key, patch))}
          onRemove={() => onChange(removePurchaseLine(lines, line.key))} />
      ))}
      {picking ? (
        <ProductPicker storage={storage} busy={busy} onClose={() => setPicking(false)}
          onPick={(product) => {
            counter.current += 1;
            onChange([...lines, newPurchaseFormLine(`new-${counter.current}`, product)]);
            setPicking(false);
          }} />
      ) : (
        <>
          {lines.length >= PURCHASE_LINES_MAX ? <CardText role="bodySmall">{form.linesFull}</CardText> : null}
          <Button label={form.addProduct} variant="secondary" disabled={busy || lines.length >= PURCHASE_LINES_MAX} onPress={() => setPicking(true)} fullWidth />
        </>
      )}
    </View>
  );
}

interface LineCardProps {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly line: PurchaseFormLine;
  readonly number: number;
  readonly busy: boolean;
  readonly problemCode: string | null;
  readonly onPatch: (patch: Partial<Omit<PurchaseFormLine, "key">>) => void;
  readonly onRemove: () => void;
}

function LineCard({ storage, kind, line, number, busy, problemCode, onPatch, onRemove }: LineCardProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const field = problemCode === null ? undefined : purchaseLineErrorField(problemCode);
  const message = problemCode === null ? undefined : (words.lineErrors[problemCode] ?? words.errors[problemCode] ?? words.errors["failed"]);
  const shown = (name: NonNullable<typeof field>): string | undefined => (field === name ? message : undefined);

  return (
    <Card elevation="none">
      <CardText role="label">{`${purchaseLineHeading(number, language)}: ${line.productName}`}</CardText>
      <UnitChoice storage={storage} line={line} busy={busy} onPatch={onPatch} />
      <TextField label={words.colUnitQuantity} value={line.unitQuantity} kind="integer" disabled={busy} error={shown("unitQuantity")}
        onChangeText={(unitQuantity) => onPatch({ unitQuantity })} />
      {kind === "order" ? (
        <>
          <TextField label={words.colUnitPrice} value={line.unitPrice} kind="integer" disabled={busy} error={shown("unitPrice")}
            onChangeText={(unitPrice) => onPatch({ unitPrice })} />
          <TextField label={words.colDiscount} value={line.discount} kind="integer" disabled={busy} error={shown("discount")}
            onChangeText={(discount) => onPatch({ discount })} />
          <TextField label={words.colTax} value={line.tax} kind="integer" disabled={busy} error={shown("tax")}
            onChangeText={(tax) => onPatch({ tax })} />
        </>
      ) : (
        <TextField label={words.lineNote} value={line.note} disabled={busy} error={shown("note")} onChangeText={(note) => onPatch({ note })} />
      )}
      {problemCode !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={words.removeLine} variant="secondary" disabled={busy} onPress={onRemove} fullWidth />
    </Card>
  );
}

type UnitsState =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly units: readonly ProductUnit[] };

/** The base unit and the active packs of the product; one choice is marked. With only the base unit there is nothing to choose. */
function UnitChoice({ storage, line, busy, onPatch }: {
  readonly storage: Storage;
  readonly line: PurchaseFormLine;
  readonly busy: boolean;
  readonly onPatch: (patch: Partial<Omit<PurchaseFormLine, "key">>) => void;
}) {
  const { language } = useLanguage();
  const form = purchaseDocFormWords(language);
  const [state, setState] = useState<UnitsState>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) { if (active) setState({ name: "failed" }); return; }
        const packaging = await getProductPackaging(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, line.productId);
        if (active) setState({ name: "ready", units: packaging.units.filter((u) => u.status === "active") });
      } catch {
        if (active) setState({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, line.productId]);

  const options: { readonly id: string | null; readonly label: string; readonly name: string | null }[] = [{ id: null, label: line.baseUnit, name: null }];
  if (state.name === "ready") {
    for (const u of state.units) options.push({ id: u.id, label: purchaseUnitLabel(u.name, u.factor), name: u.name });
  }
  // A pack the line already has stays visible even if it cannot be read now (the core refuses it on save if it is inactive).
  if (line.unitId !== null && !options.some((o) => o.id === line.unitId)) options.push({ id: line.unitId, label: line.unitName ?? "", name: line.unitName });

  return (
    <View style={{ gap: layout.itemGap }}>
      {state.name === "loading" ? <CardText role="bodySmall">{form.unitsLoading}</CardText> : null}
      {state.name === "failed" ? <CardText role="bodySmall">{form.unitsFailed}</CardText> : null}
      {options.length > 1 ? <CardText role="bodySmall">{form.unitChoose}</CardText> : null}
      {options.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
          {options.map((o) => {
            const picked = line.unitId === o.id;
            return (
              <Button key={o.id ?? "base"} label={picked ? `${o.label} ✓` : o.label} variant={picked ? "primary" : "secondary"} disabled={busy}
                onPress={() => onPatch({ unitId: o.id, unitName: o.name })} />
            );
          })}
        </View>
      ) : (
        <CardText role="bodySmall" muted>{line.baseUnit}</CardText>
      )}
    </View>
  );
}

type PickState =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly page: ProductPage; readonly query: string };

/** A search of products; only ACTIVE ones are offered (the core refuses an inactive product anyway). */
function ProductPicker({ storage, busy, onPick, onClose }: {
  readonly storage: Storage;
  readonly busy: boolean;
  readonly onPick: (product: { readonly id: string; readonly name: string; readonly baseUnit: string }) => void;
  readonly onClose: () => void;
}) {
  const { language } = useLanguage();
  const form = purchaseDocFormWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [state, setState] = useState<PickState>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: PickState) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchProducts(storage, { pharmacyId, userId }, query, limit) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit]);

  const items = state.name === "ready" ? state.page.items.filter((p) => p.status === "active") : [];
  return (
    <View style={{ gap: layout.itemGap }}>
      <TextField label={form.productSearch} value={query} kind="search" disabled={busy} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      {state.name === "loading" ? <CardText role="bodySmall">{form.productLoading}</CardText> : null}
      {state.name === "failed" ? <NoticeCard notice={{ status: "danger", text: form.productFailed }} /> : null}
      {state.name === "ready" && items.length === 0 && state.page.total <= state.page.items.length
        ? <CardText role="bodySmall">{state.query.trim() === "" ? form.productEmpty : form.productNoMatch}</CardText> : null}
      {items.map((p) => (
        <Card key={p.id} elevation="none" onPress={busy ? undefined : () => onPick({ id: p.id, name: p.name, baseUnit: p.baseUnit })} accessibilityLabel={p.name}>
          <CardText role="label">{p.name}</CardText>
          <CardText role="bodySmall" muted>{`${p.sku} · ${p.baseUnit}`}</CardText>
        </Card>
      ))}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={form.productMore} variant="secondary" disabled={busy} onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
      <Button label={form.closePicker} variant="ghost" disabled={busy} onPress={onClose} fullWidth />
    </View>
  );
}
SIS_4_16_5_4_FILE_3_EOF
cat > apps/mobile/src/PurchaseDocForm.tsx <<'SIS_4_16_5_4_FILE_4_EOF'
// Task 4.16.5.4. The form of a purchase request or a purchase order: a new draft, or the edit of one that is still a draft.
// The text is turned into values in @sis/ui (parsePurchaseDocForm); the core checks every rule and the permissions again and saves the document
// and its audit event in ONE transaction. Nothing here touches stock. An edit quotes the version it opened, so a stale copy is refused (`conflict`).
// The form needs `purchases.create` and `products.view` (to choose lines and show their names); without them it says so and shows no field.
// Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  createPurchaseOrder, createPurchaseRequest, getPurchaseOrderView, getPurchaseRequestView, updatePurchaseOrder, updatePurchaseRequest,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  EMPTY_PURCHASE_FORM, errorCodeOf, layout, parsePurchaseDocForm, purchaseDocActions, purchaseDocFormWords, purchaseFormErrorField, purchaseFormFrom,
  purchaseFormTitle, purchaseOrderWords, type PurchaseDocKind, type PurchaseFormField, type PurchaseFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { PurchaseDocLines, type LineProblem } from "./PurchaseDocLines";
import { PurchaseSupplierPicker } from "./PurchaseSupplierPicker";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

export interface PurchaseDocFormProps {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  /** null: a new document. */
  readonly editId: string | null;
  /** The document was saved (or an edit changed nothing): the screen opens it. */
  readonly onSaved: (id: string, changed: boolean) => void;
  readonly onCancel: () => void;
}

type Load =
  | { readonly name: "loading" }
  | { readonly name: "blocked"; readonly text: string }
  | { readonly name: "ready"; readonly initial: PurchaseFormValues; readonly version: number | null };

export function PurchaseDocForm({ storage, kind, editId, onSaved, onCancel }: PurchaseDocFormProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    const show = (next: Load) => { if (active) setLoad(next); };
    (async () => {
      try {
        show({ name: "loading" });
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "blocked", text: words.errors["forbidden"] ?? words.failed });
        const { pharmacyId, userId } = check.session;
        const granted = await storage.permissionsOf(pharmacyId, userId);
        if (!granted.has("purchases.create")) return show({ name: "blocked", text: form.needCreate });
        if (!granted.has("products.view")) return show({ name: "blocked", text: form.needProducts });
        if (editId === null) return show({ name: "ready", initial: EMPTY_PURCHASE_FORM, version: null });
        const read = kind === "request" ? getPurchaseRequestView : getPurchaseOrderView;
        const view = await read(storage, { pharmacyId, userId }, editId);
        const status = String(view.header["status"]);
        if (!purchaseDocActions(kind, status, granted).edit) return show({ name: "blocked", text: words.errors["not_draft"] ?? words.failed });
        show({ name: "ready", initial: purchaseFormFrom(kind, view), version: Number(view.header["row_version"]) });
      } catch (error) {
        const code = errorCodeOf(error);
        show({ name: "blocked", text: (code === undefined ? undefined : words.errors[code]) ?? form.loadFailed }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, kind, editId, attempt, words, form]);

  const title = purchaseFormTitle(kind, editId !== null, language);
  if (load.name !== "ready") {
    return (
      <Card>
        <CardText role="label">{title}</CardText>
        {load.name === "loading" ? <CardText role="bodySmall">{form.formLoading}</CardText> : null}
        {load.name === "blocked" ? (
          <>
            <NoticeCard notice={{ status: "danger", text: load.text }} />
            <Button label={words.retry} variant="secondary" onPress={() => setAttempt((n) => n + 1)} fullWidth />
          </>
        ) : null}
        <Button label={form.back} variant="secondary" onPress={onCancel} fullWidth />
      </Card>
    );
  }
  return <FormBody storage={storage} kind={kind} editId={editId} initial={load.initial} version={load.version} onSaved={onSaved} onCancel={onCancel} />;
}

interface Problem {
  readonly code: string;
  readonly field?: PurchaseFormField | undefined;
  readonly line?: number | undefined;
}

function FormBody({ storage, kind, editId, initial, version, onSaved, onCancel }: {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly editId: string | null;
  readonly initial: PurchaseFormValues;
  readonly version: number | null;
  readonly onSaved: (id: string, changed: boolean) => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [values, setValues] = useState<PurchaseFormValues>(initial);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickingSupplier, setPickingSupplier] = useState(false);
  const isOrder = kind === "order";
  const editing = editId !== null;
  const change = (patch: Partial<PurchaseFormValues>) => setValues((v) => ({ ...v, ...patch }));
  const message = problem === null ? undefined : (words.errors[problem.code] ?? words.errors["failed"]);
  const field = problem === null ? undefined : (problem.field ?? (problem.line === undefined ? purchaseFormErrorField(problem.code) : undefined));
  const shown = (name: PurchaseFormField): string | undefined => (field === name ? message : undefined);
  const lineProblem: LineProblem | null = problem !== null && problem.line !== undefined ? { line: problem.line, code: problem.code } : null;
  const wholeForm = problem !== null && message !== undefined && field === undefined && problem.line === undefined;

  async function submit(): Promise<void> {
    if (busy) return;
    const parsed = parsePurchaseDocForm(kind, values, editing ? "edit" : "create");
    if (!parsed.ok) { setProblem({ code: parsed.code, field: parsed.field, line: parsed.line }); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem({ code: "forbidden" }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      if (editId === null) {
        const made = await (kind === "request" ? createPurchaseRequest : createPurchaseOrder)(storage, scope, parsed.value);
        onSaved(made.id, true);
      } else {
        const result = await (kind === "request" ? updatePurchaseRequest : updatePurchaseOrder)(storage, scope, editId, {
          ...parsed.value, ...(version === null ? {} : { expectedVersion: version }),
        });
        onSaved(editId, result.changed);
      }
    } catch (error) {
      setProblem({ code: errorCodeOf(error) ?? "failed" }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardText role="label">{purchaseFormTitle(kind, editing, language)}</CardText>
      <CardText role="bodySmall">{form.formNote}</CardText>
      <View style={{ gap: layout.itemGap }}>
        {!editing ? (
          <TextField label={form.numberField} value={values.number} contentLanguage="en" disabled={busy} hint={words.numberHint} error={shown("number")}
            onChangeText={(number) => change({ number })} />
        ) : null}
        <TextField label={words.businessDate} value={values.businessDate} contentLanguage="en" disabled={busy}
          hint={editing ? form.dateHintEdit : form.dateHint} error={shown("businessDate")} onChangeText={(businessDate) => change({ businessDate })} />
        <CardText role="label">{isOrder ? words.supplier : words.supplierOptional}</CardText>
        <CardText role="bodySmall">{values.supplierId === null ? words.noSupplier : (values.supplierName ?? "")}</CardText>
        {shown("supplier") !== undefined ? <NoticeCard notice={{ status: "danger", text: shown("supplier") ?? "" }} /> : null}
        {pickingSupplier ? (
          <PurchaseSupplierPicker storage={storage} busy={busy} onClose={() => setPickingSupplier(false)}
            onPick={(supplier) => { change({ supplierId: supplier.id, supplierName: supplier.name }); setPickingSupplier(false); }} />
        ) : (
          <View style={{ gap: layout.itemGap }}>
            <Button label={values.supplierId === null ? form.pickSupplier : form.changeSupplier} variant="secondary" disabled={busy}
              onPress={() => setPickingSupplier(true)} fullWidth />
            {!isOrder && values.supplierId !== null ? (
              <Button label={form.clearSupplier} variant="ghost" disabled={busy} onPress={() => change({ supplierId: null, supplierName: null })} fullWidth />
            ) : null}
          </View>
        )}
        {isOrder ? (
          <>
            <TextField label={words.expectedDate} value={values.expectedDate} contentLanguage="en" disabled={busy} hint={form.expectedDateHint}
              error={shown("expectedDate")} onChangeText={(expectedDate) => change({ expectedDate })} />
            <TextField label={words.invoiceDiscount} value={values.invoiceDiscount} kind="integer" disabled={busy} hint={form.invoiceDiscountHint}
              error={shown("invoiceDiscount")} onChangeText={(invoiceDiscount) => change({ invoiceDiscount })} />
          </>
        ) : null}
        <TextField label={words.documentNote} value={values.note} kind="multiline" disabled={busy} error={shown("note")} onChangeText={(note) => change({ note })} />
      </View>
      <PurchaseDocLines storage={storage} kind={kind} lines={values.lines} problem={lineProblem} busy={busy} onChange={(lines) => change({ lines })} />
      {field === "lines" && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {wholeForm && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={editing ? form.saveChanges : words.save} onPress={() => { void submit(); }} loading={busy} fullWidth />
      <Button label={form.cancelForm} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </Card>
  );
}
SIS_4_16_5_4_FILE_4_EOF
PATCH_FILE="${TMPDIR:-/tmp}/sis-patch-4.16.5.4.mjs"
cat > "$PATCH_FILE" <<'SIS_4_16_5_4_PATCH_EOF'
// Task 4.16.5.4: small exact edits of two existing screens. Safe to run twice. Fails loudly when an anchor is missing.
import { readFileSync, writeFileSync } from "node:fs";

function edit(file, steps) {
  let text = readFileSync(file, "utf8");
  for (const [marker, from, to] of steps) {
    if (text.includes(marker)) continue; // already applied
    const first = text.indexOf(from);
    if (first === -1 || text.indexOf(from, first + 1) !== -1) {
      console.error(`ERROR: ${file}: the place to edit was not found exactly once:\n${from.slice(0, 120)}`);
      process.exit(1);
    }
    text = text.replace(from, () => to);
  }
  writeFileSync(file, text);
  console.log(`patched ${file}`);
}

edit("apps/mobile/src/PurchaseDocDetails.tsx", [
  ["onEdit?:",
    `  readonly onBack: () => void;\n}`,
    `  readonly onBack: () => void;\n  /** Opens the form for this document (task 4.16.5.4); the button shows only for a draft the person may edit. */\n  readonly onEdit?: (() => void) | undefined;\n  /** A message shown at first, for example after the form saved (task 4.16.5.4). */\n  readonly initialNotice?: "saved" | "unchanged" | undefined;\n}`],
  ["initialNotice }: PurchaseDocDetailsProps",
    `export function PurchaseDocDetails({ storage, kind, id, onBack }: PurchaseDocDetailsProps) {`,
    `export function PurchaseDocDetails({ storage, kind, id, onBack, onEdit, initialNotice }: PurchaseDocDetailsProps) {`],
  ["useState<\"approved\" | \"cancelled\" | \"saved\"",
    `const [notice, setNotice] = useState<"approved" | "cancelled" | null>(null);`,
    `const [notice, setNotice] = useState<"approved" | "cancelled" | "saved" | "unchanged" | null>(initialNotice ?? null);`],
  ["actions.edit && onEdit",
    `          {actions.approve ? <Button label={words.approve}`,
    `          {actions.edit && onEdit !== undefined ? <Button label={words.edit} variant="secondary" onPress={onEdit} fullWidth /> : null}\n          {actions.approve ? <Button label={words.approve}`],
]);

edit("apps/mobile/src/PurchaseDocsSection.tsx", [
  ["import { PurchaseDocForm }",
    `import { PurchaseDocDetails } from "./PurchaseDocDetails";`,
    `import { PurchaseDocDetails } from "./PurchaseDocDetails";\nimport { PurchaseDocForm } from "./PurchaseDocForm";`],
  ["purchaseDocFormWords",
    `import { layout, purchaseDocStatusLabel, purchaseOrderWords, type ColumnDef, type PurchaseDocKind } from "@sis/ui";`,
    `import { layout, purchaseDocFormWords, purchaseDocStatusLabel, purchaseOrderWords, type ColumnDef, type PurchaseDocKind } from "@sis/ui";`],
  ["readonly canCreate: boolean",
    `  | { readonly name: "ready"; readonly rows: readonly DocRow[]; readonly more: boolean };`,
    `  | { readonly name: "ready"; readonly rows: readonly DocRow[]; readonly more: boolean; readonly canCreate: boolean };`],
  ["const form = purchaseDocFormWords",
    `  const words = purchaseOrderWords(language);\n  const [state, setState]`,
    `  const words = purchaseOrderWords(language);\n  const form = purchaseDocFormWords(language);\n  const [state, setState]`],
  ["useState<{ readonly kind: PurchaseDocKind; readonly id: string; readonly notice?",
    `  const [open, setOpen] = useState<{ readonly kind: PurchaseDocKind; readonly id: string } | null>(null);`,
    `  const [open, setOpen] = useState<{ readonly kind: PurchaseDocKind; readonly id: string; readonly notice?: "saved" | "unchanged" } | null>(null);\n  /** The form (task 4.16.5.4): id null is a new document. */\n  const [editing, setEditing] = useState<{ readonly kind: PurchaseDocKind; readonly id: string | null } | null>(null);`],
  ["canCreate: granted.has(",
    `show({ name: "ready", rows, more: found.length > limit });`,
    `show({ name: "ready", rows, more: found.length > limit, canCreate: granted.has("purchases.create") });`],
  ["<PurchaseDocForm storage",
    `  if (open !== null) return <PurchaseDocDetails storage={storage} kind={open.kind} id={open.id} onBack={() => { setOpen(null); retry(); }} />;`,
    `  if (editing !== null) {
    return (
      <PurchaseDocForm storage={storage} kind={editing.kind} editId={editing.id}
        onSaved={(id, changed) => { setEditing(null); setOpen({ kind: editing.kind, id, notice: changed ? "saved" : "unchanged" }); retry(); }}
        onCancel={() => { setEditing(null); if (editing.id !== null) setOpen({ kind: editing.kind, id: editing.id }); }} />
    );
  }
  if (open !== null) {
    return (
      <PurchaseDocDetails storage={storage} kind={open.kind} id={open.id} onBack={() => { setOpen(null); retry(); }}
        onEdit={() => { setEditing({ kind: open.kind, id: open.id }); setOpen(null); }} initialNotice={open.notice} />
    );
  }`],
  ["form.newOrder",
    `      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}`,
    `      {state.name === "ready" && state.canCreate ? (\n        <Button label={kind === "request" ? form.newRequest : form.newOrder} onPress={() => setEditing({ kind, id: null })} fullWidth />\n      ) : null}\n      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}`],
]);
SIS_4_16_5_4_PATCH_EOF
echo "== editing the list and details screens"
node "$PATCH_FILE"
rm -f "$PATCH_FILE"
grep -q 'purchase-doc-form.ts' packages/ui/src/index.ts || echo 'export * from "./purchase-doc-form.ts";' >> packages/ui/src/index.ts
echo "== checking"
LOG_DIR="${TMPDIR:-/tmp}"
NEW_LOG="$LOG_DIR/ui-purchase-doc-form-4.16.5.4.log"
ALL_LOG="$LOG_DIR/ui-all-4.16.5.4.log"
UI_TSC_LOG="$LOG_DIR/typecheck-ui-4.16.5.4.log"
APP_TSC_LOG="$LOG_DIR/typecheck-mobile-4.16.5.4.log"
OK_NEW="NO"; OK_ALL="NO"; OK_UI="NO"; OK_APP="NO"

echo "== 1/4 new tests (purchase-doc-form)"
( cd packages/ui && timeout 120 node --experimental-strip-types --test test/purchase-doc-form.test.ts > "$NEW_LOG" 2>&1 ) && NEW_EXIT=0 || NEW_EXIT=$?
echo "exit: $NEW_EXIT"; grep -E "^# (tests|pass|fail) " "$NEW_LOG" | tail -n 3 || true
[ "$NEW_EXIT" -eq 0 ] && OK_NEW="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$NEW_LOG" | head -n 10 || true; echo "(details: $NEW_LOG)"; }

echo "== 2/4 all @sis/ui tests"
( cd packages/ui && timeout 250 node --experimental-strip-types --test test/*.test.ts > "$ALL_LOG" 2>&1 ) && ALL_EXIT=0 || ALL_EXIT=$?
echo "exit: $ALL_EXIT"; grep -E "^# (tests|pass|fail) " "$ALL_LOG" | tail -n 3 || true
[ "$ALL_EXIT" -eq 0 ] && OK_ALL="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$ALL_LOG" | head -n 10 || true; echo "(details: $ALL_LOG)"; }

echo "== 3/4 typecheck @sis/ui"
if [ -d node_modules ]; then
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$UI_TSC_LOG" 2>&1 ) && OK_UI="YES" || { echo "typecheck FAILED. First lines:"; head -n 15 "$UI_TSC_LOG" || true; echo "(details: $UI_TSC_LOG)"; }
  [ "$OK_UI" = "YES" ] && echo "typecheck OK"
else
  OK_UI="SKIPPED"; echo "SKIPPED: node_modules not found. Run 'pnpm install', then 'pnpm typecheck'."
fi

echo "== 4/4 typecheck @sis/mobile (the new form)"
if [ -d node_modules ]; then
  ( timeout 280 pnpm --filter @sis/mobile typecheck > "$APP_TSC_LOG" 2>&1 ) && OK_APP="YES" || { echo "typecheck FAILED. First lines:"; head -n 20 "$APP_TSC_LOG" || true; echo "(details: $APP_TSC_LOG)"; }
  [ "$OK_APP" = "YES" ] && echo "typecheck OK"
else
  OK_APP="SKIPPED"; echo "SKIPPED: node_modules not found."
fi

echo
echo "RESULT 4.16.5.4: new tests=$OK_NEW | all ui tests=$OK_ALL | typecheck ui=$OK_UI | typecheck mobile=$OK_APP"
if [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_APP" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.16.5.4: purchase request and order form (create and edit a draft)"'
elif [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_UI" = "SKIPPED" ]; then
  echo "Tests passed. Run: pnpm install && pnpm typecheck. If it passes, save with:"
  echo '  git add -A && git commit -m "4.16.5.4: purchase request and order form (create and edit a draft)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files) into the chat."
fi
