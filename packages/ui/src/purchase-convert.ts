// Task 4.16.5.5. Converting an APPROVED purchase request into a draft purchase order: its words (Arabic and English), the form values
// (one price for every line of the request), how typed text becomes the values the core takes, and which field an error belongs to.
// Pure: nothing here reads the database, the clock or the permissions. The core (convertRequestToOrder) checks every rule again.
import { parseWholeNumber } from "./product-form.ts";
import type { PurchaseFormSource } from "./purchase-doc-form.ts";
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "تحويل الطلب إلى أمر شراء",
  note: "يُنشأ أمر شراء مسودة بأسطر الطلب نفسها، ويُغلق الطلب ولا يمكن إعادته. لا يتغيّر المخزون.",
  pricesTitle: "أسعار الأسطر",
  priceHint: "عدد صحيح بأصغر وحدة من عملة الصيدلية.",
  orderDateHint: "سنة-شهر-يوم. اتركه فارغاً لتاريخ اليوم.",
  submit: "إنشاء أمر الشراء",
  confirmText: "سيُنشأ أمر شراء مسودة ويُغلق الطلب نهائياً. هل تريد المتابعة؟",
  cancel: "رجوع دون تحويل",
  loading: "جارٍ فتح التحويل…",
  loadFailed: "تعذّر فتح التحويل. لم يتغيّر أي شيء في بياناتك.",
  needPermission: "التحويل يحتاج صلاحية إنشاء مستندات الشراء وصلاحية عرض المنتجات.",
  countLine: "العدد المطلوب",
};

const EN: typeof AR = {
  title: "Convert the request to a purchase order",
  note: "A draft purchase order is created with the same lines as the request, and the request is closed and cannot be reopened. Stock does not change.",
  pricesTitle: "Prices of the lines",
  priceHint: "A whole number in the smallest unit of the pharmacy currency.",
  orderDateHint: "Year-month-day. Leave it empty for today's date.",
  submit: "Create the purchase order",
  confirmText: "A draft purchase order will be created and the request will be closed for good. Continue?",
  cancel: "Back without converting",
  loading: "Opening the conversion…",
  loadFailed: "The conversion could not be opened. Nothing in your data was changed.",
  needPermission: "Converting needs the permission to create purchase documents and the permission to view products.",
  countLine: "Requested count",
};

export type PurchaseConvertWords = typeof AR;

export function purchaseConvertWords(language: AppLanguage): PurchaseConvertWords {
  return language === "en" ? EN : AR;
}

/** One line of the request as the form shows it. `requestItemId` is the id of the line of the request (the core pairs the prices by it). */
export interface ConvertFormLine {
  readonly requestItemId: string;
  readonly productName: string;
  readonly baseUnit: string;
  /** null: the base unit. */
  readonly unitName: string | null;
  /** The count of the request; it is not edited here. */
  readonly unitQuantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly tax: string;
}

export interface ConvertFormValues {
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly businessDate: string;
  readonly expectedDate: string;
  readonly invoiceDiscount: string;
  readonly lines: readonly ConvertFormLine[];
}

const text = (value: string | number | null | undefined): string => (value === null || value === undefined ? "" : String(value));

/** The request as the conversion form: its supplier is kept (it can be changed), every price is empty, discount and tax are 0. */
export function convertFormFrom(source: PurchaseFormSource): ConvertFormValues {
  const supplier = source.header["supplier_id"];
  return {
    supplierId: typeof supplier === "string" && supplier !== "" ? supplier : null,
    supplierName: source.supplierName,
    businessDate: "",
    expectedDate: "",
    invoiceDiscount: "",
    lines: source.lines.map((l) => ({
      requestItemId: text(l.row["id"]),
      productName: l.productName ?? "",
      baseUnit: l.baseUnit ?? "",
      unitName: l.unitName,
      unitQuantity: text(l.row["unit_quantity"]),
      unitPrice: "",
      discount: "0",
      tax: "0",
    })),
  };
}

export function patchConvertLine(
  lines: readonly ConvertFormLine[], requestItemId: string, patch: Partial<Pick<ConvertFormLine, "unitPrice" | "discount" | "tax">>,
): readonly ConvertFormLine[] {
  return lines.map((l) => (l.requestItemId === requestItemId ? { ...l, ...patch } : l));
}

/** Same shape as PurchaseConversion of @sis/core (a test compares them). */
export interface ParsedConversion {
  supplierId: string;
  businessDate?: string;
  expectedDate: string | null;
  invoiceDiscount: number;
  prices: { requestItemId: string; unitPrice: number; discount: number; tax: number }[];
}

export type ConvertFormField = "businessDate" | "supplier" | "expectedDate" | "invoiceDiscount" | "lines";
export type ConvertFormResult =
  | { readonly ok: true; readonly value: ParsedConversion }
  | { readonly ok: false; readonly code: string; readonly field?: ConvertFormField; readonly line?: number };

const bad = (code: string, where: { field?: ConvertFormField; line?: number }): ConvertFormResult => ({ ok: false, code, ...where });

/**
 * Text to values, in the order of the screen: the supplier, the invoice discount, then the lines from the first.
 * A supplier is required (the order needs one). Every line needs a price (0 or more); an empty discount or tax is 0. An empty date is left out
 * (the core uses today's date). The date text is the core's to read.
 */
export function parseConvertForm(values: ConvertFormValues): ConvertFormResult {
  if (values.supplierId === null) return bad("supplier_not_found", { field: "supplier" });
  const value: ParsedConversion = { supplierId: values.supplierId, expectedDate: null, invoiceDiscount: 0, prices: [] };
  const date = values.businessDate.trim();
  if (date !== "") value.businessDate = date;
  const expected = values.expectedDate.trim();
  value.expectedDate = expected === "" ? null : expected;
  if (values.invoiceDiscount.trim() !== "") {
    const extra = parseWholeNumber(values.invoiceDiscount);
    if (extra === undefined) return bad("discount_invalid", { field: "invoiceDiscount" });
    value.invoiceDiscount = extra;
  }
  if (values.lines.length < 1) return bad("lines_invalid", { field: "lines" });
  for (const [index, l] of values.lines.entries()) {
    const price = parseWholeNumber(l.unitPrice);
    if (price === undefined) return bad("price_invalid", { line: index });
    const discount = l.discount.trim() === "" ? 0 : parseWholeNumber(l.discount);
    if (discount === undefined) return bad("discount_invalid", { line: index });
    const tax = l.tax.trim() === "" ? 0 : parseWholeNumber(l.tax);
    if (tax === undefined) return bad("tax_invalid", { line: index });
    value.prices.push({ requestItemId: l.requestItemId, unitPrice: price, discount, tax });
  }
  return { ok: true, value };
}

/** The header field an error of the core belongs to; undefined for an error of the whole form or of a line. */
export function convertErrorField(code: string): ConvertFormField | undefined {
  switch (code) {
    case "date_invalid": case "date_future": return "businessDate";
    case "expected_date_invalid": return "expectedDate";
    case "supplier_not_found": case "supplier_inactive": return "supplier";
    case "lines_invalid": return "lines";
    default: return undefined;
  }
}
