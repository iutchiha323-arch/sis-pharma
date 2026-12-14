// Task 4.16.5.1. The words of the purchase request and purchase order screens, Arabic and English, plus small pure helpers:
// how a typed request line is read, and which buttons a person may see for a document. Nothing here reads the database or the clock.
// The core (purchase-orders.ts) decides every rule and checks the permissions again; this only names things.
import { parseWholeNumber } from "./product-form.ts";
import type { AppLanguage } from "./rtl.ts";

const AR = {
  requestsTitle: "طلبات الشراء",
  ordersTitle: "أوامر الشراء",
  requestTitle: "طلب شراء",
  orderTitle: "أمر شراء",
  note: "طلب الشراء وأمر الشراء لا يغيّران المخزون. الاستلام خطوة منفصلة. لا يُحذف شيء: الإلغاء بسبب مكتوب ويبقى في السجل.",
  search: "ابحث برقم المستند",
  number: "الرقم",
  numberHint: "اتركه فارغاً ليُعطى رقماً تلقائياً.",
  businessDate: "التاريخ",
  status: "الحالة",
  expectedDate: "تاريخ التوريد المتوقع",
  supplier: "المورد",
  supplierOptional: "المورد (اختياري)",
  documentNote: "ملاحظة",
  lineNote: "ملاحظة السطر",
  invoiceDiscount: "خصم على المستند كله",
  addLine: "إضافة سطر",
  removeLine: "حذف السطر",
  colProduct: "المنتج",
  colUnit: "الوحدة",
  colUnitQuantity: "العدد",
  colQuantity: "بالوحدات الأساسية",
  colUnitPrice: "سعر الوحدة",
  colDiscount: "الخصم",
  colTax: "الضريبة",
  colLineTotal: "إجمالي السطر",
  subtotal: "المجموع قبل الخصم",
  discount: "إجمالي الخصم",
  tax: "الضريبة",
  total: "الإجمالي",
  fromRequest: "من طلب الشراء",
  cancelReasonLabel: "سبب الإلغاء",
  cancelReasonHint: "مطلوب، حتى 200 حرف. يبقى مع المستند في السجل.",
  confirmCancel: "سيبقى المستند في السجل بحالة ملغاة ولا يمكن إعادته. هل تريد الإلغاء؟",
  convertPricesHint: "اكتب سعراً لكل سطر من الطلب. يُنشأ أمر شراء مسودة، ويُغلق الطلب.",
  save: "حفظ المسودة",
  saving: "جارٍ الحفظ…",
  edit: "تعديل",
  approve: "اعتماد",
  cancel: "إلغاء المستند",
  convert: "تحويل إلى أمر شراء",
  back: "رجوع",
  linesTitle: "الأسطر",
  noSupplier: "بلا مورد",
  baseUnit: "الوحدة الأساسية",
  confirm: "تأكيد",
  confirmApprove: "بعد الاعتماد لا يمكن تعديل المستند. هل تريد الاعتماد؟",
  loading: "جارٍ التحميل…",
  failed: "تعذّر عرض المستندات. لم يتغيّر أي شيء في بياناتك.",
  forbidden: "ليست لديك صلاحية لهذه العملية.",
  retry: "إعادة المحاولة",
  empty: "لا توجد مستندات بعد.",
  noMatch: "لا يوجد مستند يطابق البحث.",
  more: "عرض المزيد",
  saved: "تم حفظ المسودة. لم يتغيّر المخزون.",
  unchanged: "لا تغيير: المستند على حاله.",
  approved: "تم الاعتماد.",
  cancelled: "أُلغي المستند وبقي في السجل.",
  converted: "تم التحويل إلى أمر شراء مسودة.",
  statuses: {
    draft: "مسودة", approved: "معتمد", converted: "حُوِّل إلى أمر", partially_received: "استلام جزئي", received: "مستلم", cancelled: "ملغى",
  } as Record<string, string>,
  filterAll: "الكل",
  lineErrors: {
    quantity_invalid: "العدد يجب أن يكون عدداً صحيحاً من 1 فأكثر.",
    price_invalid: "السعر يجب أن يكون عدداً صحيحاً من صفر فأكثر.",
    discount_invalid: "الخصم غير صالح: عدد صحيح من صفر، ولا يزيد على قيمة السطر.",
    tax_invalid: "الضريبة يجب أن تكون عدداً صحيحاً من صفر فأكثر.",
    note_invalid: "الملاحظة لا تزيد على 500 حرف.",
  } as Record<string, string>,
  errors: {
    number_invalid: "رقم المستند غير صالح (حتى 50 حرفاً).",
    number_taken: "هذا الرقم مستخدم من قبل.",
    date_invalid: "التاريخ غير صالح. اكتبه بصيغة سنة-شهر-يوم.",
    date_future: "التاريخ لا يكون في المستقبل.",
    expected_date_invalid: "تاريخ التوريد المتوقع غير صالح، أو سابق لتاريخ المستند.",
    note_invalid: "الملاحظة غير صالحة أو أطول من 500 حرف.",
    supplier_not_found: "المورد غير موجود أو لم يُختر. اختر مورداً.",
    supplier_inactive: "المورد معطّل. فعّله أولاً أو اختر مورداً آخر.",
    lines_invalid: "المستند يحتاج سطراً واحداً على الأقل، وبحد أقصى 200 سطر.",
    line_invalid: "في أحد الأسطر بيانات ناقصة أو غير صالحة.",
    duplicate_line: "المنتج والوحدة نفسهما مكرّران. اجمعهما في سطر واحد.",
    quantity_invalid: "عدد أحد الأسطر غير صالح، أو كميته كبيرة أكثر من اللازم.",
    price_invalid: "سعر أحد الأسطر غير صالح، أو ينقص سعر لأحد أسطر الطلب.",
    discount_invalid: "أحد الخصوم غير صالح: لا يزيد على قيمة السطر أو المستند.",
    tax_invalid: "إحدى الضرائب غير صالحة.",
    amount_too_large: "أحد المبالغ كبير أكثر من اللازم.",
    product_not_found: "أحد المنتجات غير موجود.",
    product_inactive: "أحد المنتجات معطّل. فعّله أو احذفه من السطور.",
    unit_not_found: "إحدى الوحدات غير موجودة لهذا المنتج.",
    unit_inactive: "إحدى الوحدات معطّلة.",
    not_found: "المستند غير موجود.",
    not_draft: "لم يعد المستند مسودة، فلا يُعدَّل. لم يتغيّر شيء.",
    conflict: "تغيّر المستند منذ فتحه. أعد فتحه وحاول مرة أخرى. لم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    filter_invalid: "عدد النتائج المطلوب غير صالح.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
    not_approved: "الطلب غير معتمد، فلا يُحوَّل. اعتمده أولاً.",
    status_invalid: "لا يمكن إلغاء المستند في حالته الحالية.",
    reason_required: "اكتب سبب الإلغاء (حتى 200 حرف).",
    has_invoice: "لهذا الأمر فاتورة شراء غير ملغاة. ألغِ الفاتورة أولاً.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  requestsTitle: "Purchase requests",
  ordersTitle: "Purchase orders",
  requestTitle: "Purchase request",
  orderTitle: "Purchase order",
  note: "A purchase request and a purchase order change no stock. Receiving is a separate step. Nothing is deleted: cancelling needs a written reason and the document stays in the history.",
  search: "Search by document number",
  number: "Number",
  numberHint: "Leave it empty to get an automatic number.",
  businessDate: "Date",
  status: "Status",
  expectedDate: "Expected delivery date",
  supplier: "Supplier",
  supplierOptional: "Supplier (optional)",
  documentNote: "Note",
  lineNote: "Line note",
  invoiceDiscount: "Discount on the whole document",
  addLine: "Add a line",
  removeLine: "Remove the line",
  colProduct: "Product",
  colUnit: "Unit",
  colUnitQuantity: "Count",
  colQuantity: "In base units",
  colUnitPrice: "Unit price",
  colDiscount: "Discount",
  colTax: "Tax",
  colLineTotal: "Line total",
  subtotal: "Subtotal",
  discount: "Total discount",
  tax: "Tax",
  total: "Total",
  fromRequest: "From purchase request",
  cancelReasonLabel: "Reason for cancelling",
  cancelReasonHint: "Required, up to 200 characters. It stays with the document in the history.",
  confirmCancel: "The document will stay in the history as cancelled and cannot be brought back. Cancel it?",
  convertPricesHint: "Write a price for every line of the request. A draft purchase order is created and the request is closed.",
  save: "Save the draft",
  saving: "Saving…",
  edit: "Edit",
  approve: "Approve",
  cancel: "Cancel the document",
  convert: "Convert to purchase order",
  back: "Back",
  linesTitle: "Lines",
  noSupplier: "No supplier",
  baseUnit: "Base unit",
  confirm: "Confirm",
  confirmApprove: "After approval the document cannot be edited. Approve it?",
  loading: "Loading…",
  failed: "The documents could not be shown. Nothing in your data was changed.",
  forbidden: "You are not allowed to do this.",
  retry: "Try again",
  empty: "There are no documents yet.",
  noMatch: "No document matches the search.",
  more: "Show more",
  saved: "The draft was saved. Stock did not change.",
  unchanged: "No change: the document is as it was.",
  approved: "Approved.",
  cancelled: "The document was cancelled and stays in the history.",
  converted: "Converted to a draft purchase order.",
  statuses: {
    draft: "Draft", approved: "Approved", converted: "Converted to order", partially_received: "Partly received", received: "Received", cancelled: "Cancelled",
  },
  filterAll: "All",
  lineErrors: {
    quantity_invalid: "The count must be a whole number, 1 or more.",
    price_invalid: "The price must be a whole number, zero or more.",
    discount_invalid: "The discount is not valid: a whole number from zero, not more than the line's value.",
    tax_invalid: "The tax must be a whole number, zero or more.",
    note_invalid: "The note is at most 500 characters.",
  },
  errors: {
    number_invalid: "The document number is not valid (up to 50 characters).",
    number_taken: "This number is already used.",
    date_invalid: "The date is not valid. Write it as year-month-day.",
    date_future: "The date cannot be in the future.",
    expected_date_invalid: "The expected delivery date is not valid, or is before the document date.",
    note_invalid: "The note is not valid or is longer than 500 characters.",
    supplier_not_found: "The supplier was not found or was not chosen. Choose a supplier.",
    supplier_inactive: "The supplier is inactive. Activate it first or choose another supplier.",
    lines_invalid: "A document needs at least one line and at most 200.",
    line_invalid: "A line has missing or invalid data.",
    duplicate_line: "The same product and unit appear twice. Put them in one line.",
    quantity_invalid: "The count of a line is not valid, or its quantity is too large.",
    price_invalid: "The price of a line is not valid, or a line of the request has no price.",
    discount_invalid: "A discount is not valid: it cannot be more than the line or the document.",
    tax_invalid: "A tax is not valid.",
    amount_too_large: "An amount is too large.",
    product_not_found: "A product was not found.",
    product_inactive: "A product is inactive. Activate it or remove it from the lines.",
    unit_not_found: "A unit was not found for this product.",
    unit_inactive: "A unit is inactive.",
    not_found: "The document was not found.",
    not_draft: "The document is no longer a draft, so it cannot be edited. Nothing was changed.",
    conflict: "The document changed since it was opened. Reopen it and try again. Nothing was saved.",
    forbidden: "You are not allowed to do this.",
    filter_invalid: "The number of results asked for is not valid.",
    failed: "The operation could not be done. Nothing was changed.",
    not_approved: "The request is not approved, so it cannot be converted. Approve it first.",
    status_invalid: "The document cannot be cancelled in its current state.",
    reason_required: "Write the reason for cancelling (up to 200 characters).",
    has_invoice: "This order has a purchase invoice that is not cancelled. Cancel the invoice first.",
  },
};

export type PurchaseOrderWords = typeof AR;

export function purchaseOrderWords(language: AppLanguage): PurchaseOrderWords {
  return language === "en" ? EN : AR;
}

/** The name of a status; one that is not known is shown as it is (never hidden). */
export function purchaseDocStatusLabel(status: string, language: AppLanguage): string {
  return purchaseOrderWords(language).statuses[status] ?? status;
}

export type PurchaseDocKind = "request" | "order";

/** A request line as typed: a count and an optional note. */
export interface RequestLineValues { unitQuantity: string; note: string }
export type RequestLineResult =
  | { readonly ok: true; readonly value: { unitQuantity: number; note: string | null } }
  | { readonly ok: false; readonly code: "quantity_invalid" | "note_invalid" };

/** Text to numbers ("٣" and "3" both read as 3). Count from 1; the note is at most 500 characters, empty means none. */
export function parseRequestLine(values: RequestLineValues): RequestLineResult {
  const unitQuantity = parseWholeNumber(values.unitQuantity);
  if (unitQuantity === undefined || unitQuantity < 1) return { ok: false, code: "quantity_invalid" };
  const text = values.note.trim();
  if ([...text].length > 500) return { ok: false, code: "note_invalid" };
  return { ok: true, value: { unitQuantity, note: text === "" ? null : text } };
}

export interface PurchaseDocActions { readonly edit: boolean; readonly approve: boolean; readonly cancel: boolean; readonly convert: boolean }

/**
 * The buttons worth showing for a document. Same rules as the core (which checks again): editing and approving a draft need
 * `purchases.create`, cancelling a draft or approved document needs `purchases.void`, converting an approved request needs `purchases.create`.
 */
export function purchaseDocActions(kind: PurchaseDocKind, status: string, granted: ReadonlySet<string> | readonly string[]): PurchaseDocActions {
  const has = (code: string) => (granted instanceof Set ? granted.has(code) : (granted as readonly string[]).includes(code));
  const create = has("purchases.create");
  const cancel = has("purchases.void");
  return {
    edit: status === "draft" && create,
    approve: status === "draft" && create,
    cancel: (status === "draft" || status === "approved") && cancel,
    convert: kind === "request" && status === "approved" && create,
  };
}
