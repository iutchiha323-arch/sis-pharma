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
