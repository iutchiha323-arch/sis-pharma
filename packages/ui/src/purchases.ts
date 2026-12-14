// Task 4.14. The words of the purchase invoice screens, Arabic and English, plus small pure helpers that read what a person typed on a line.
// Nothing here reads the database or the clock. The core (purchases.ts) decides every rule; this only names things and turns typed text into
// numbers the core can check.
import { parseWholeNumber } from "./product-form.ts";
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "فاتورة الشراء",
  note: "الفاتورة هنا مسودة: لا تغيّر المخزون ولا الأسعار. استلام البضاعة وإدخالها المخزن خطوة منفصلة. المسودة تُعدَّل أو تُلغى بسبب مكتوب، ولا يُحذف شيء من السجل.",
  search: "ابحث برقم الفاتورة أو اسم المورد",
  supplier: "المورد",
  invoiceNo: "رقم فاتورة المورد",
  invoiceNoHint: "كما هو مكتوب على فاتورة المورد، حتى 50 حرفاً. لا يتكرر لنفس المورد.",
  businessDate: "تاريخ الفاتورة",
  invoiceDiscount: "خصم على الفاتورة كلها",
  addLine: "إضافة سطر",
  removeLine: "حذف السطر",
  colProduct: "المنتج",
  colUnit: "الوحدة",
  baseUnitName: "الوحدة الأساسية",
  colUnitQuantity: "العدد",
  colQuantity: "بالوحدات الأساسية",
  colUnitPrice: "سعر الوحدة",
  colDiscount: "الخصم",
  colTax: "الضريبة",
  colLineTotal: "إجمالي السطر",
  colBatchNo: "رقم الدفعة",
  colExpiry: "تاريخ الانتهاء",
  expiredTag: "منتهية",
  subtotal: "المجموع قبل الخصم",
  discount: "إجمالي الخصم",
  tax: "الضريبة",
  total: "الإجمالي",
  save: "حفظ المسودة",
  saving: "جارٍ الحفظ…",
  cancelDraft: "إلغاء المسودة",
  cancelReason: "سبب الإلغاء",
  cancelReasonHint: "مطلوب، حتى 200 حرف. يبقى مع الفاتورة في السجل.",
  confirmCancel: "ستبقى الفاتورة في السجل بحالة ملغاة ولا يمكن إعادتها. هل تريد الإلغاء؟",
  back: "رجوع",
  loading: "جارٍ تحميل الفواتير…",
  failed: "تعذّر عرض الفواتير. لم يتغيّر أي شيء في بياناتك.",
  forbidden: "ليست لديك صلاحية لهذه العملية.",
  retry: "إعادة المحاولة",
  empty: "لا توجد فواتير شراء بعد.",
  noMatch: "لا توجد فاتورة تطابق البحث.",
  more: "عرض المزيد",
  saved: "تم حفظ مسودة الفاتورة. لم يتغيّر المخزون.",
  unchanged: "لا تغيير: الفاتورة على حالها.",
  cancelled: "أُلغيت المسودة وبقيت في السجل.",
  statuses: { draft: "مسودة", completed: "مستلمة", void: "ملغاة" } as Record<string, string>,
  filterAll: "الكل",
  lineErrors: {
    quantity_invalid: "العدد يجب أن يكون عدداً صحيحاً من 1 فأكثر.",
    price_invalid: "السعر يجب أن يكون عدداً صحيحاً من صفر فأكثر.",
    discount_invalid: "الخصم غير صالح: عدد صحيح من صفر، ولا يزيد على قيمة السطر.",
    tax_invalid: "الضريبة يجب أن تكون عدداً صحيحاً من صفر فأكثر.",
  } as Record<string, string>,
  errors: {
    invoice_invalid: "اكتب رقم فاتورة المورد (حتى 50 حرفاً).",
    date_invalid: "تاريخ الفاتورة غير صالح. اكتبه بصيغة سنة-شهر-يوم.",
    date_future: "تاريخ الفاتورة لا يكون في المستقبل.",
    supplier_not_found: "المورد غير موجود.",
    supplier_inactive: "المورد معطّل. فعّله أولاً أو اختر مورداً آخر.",
    lines_invalid: "الفاتورة تحتاج سطراً واحداً على الأقل، وبحد أقصى 200 سطر.",
    line_invalid: "في أحد الأسطر بيانات ناقصة أو غير صالحة.",
    duplicate_line: "المنتج والدفعة نفسها مكرّران في الفاتورة. اجمعهما في سطر واحد.",
    quantity_invalid: "عدد أحد الأسطر غير صالح، أو كميته كبيرة أكثر من اللازم.",
    price_invalid: "سعر أحد الأسطر غير صالح.",
    discount_invalid: "أحد الخصوم غير صالح: لا يزيد على قيمة السطر أو الفاتورة.",
    tax_invalid: "ضريبة أحد الأسطر غير صالحة.",
    amount_too_large: "أحد المبالغ كبير أكثر من اللازم. راجع الأرقام.",
    batch_no_invalid: "رقم دفعة غير صالح في أحد الأسطر.",
    expiry_invalid: "تاريخ انتهاء غير صالح في أحد الأسطر. اكتبه بصيغة سنة-شهر-يوم.",
    expiry_in_past: "لا تُشترى بضاعة منتهية الصلاحية: تاريخ الانتهاء في أحد الأسطر قد مضى.",
    product_not_found: "أحد المنتجات غير موجود.",
    product_inactive: "أحد المنتجات معطّل. فعّله أولاً.",
    unit_not_found: "إحدى الوحدات ليست من وحدات المنتج.",
    unit_inactive: "إحدى الوحدات معطّلة.",
    batch_no_other_date: "رقم الدفعة موجود لهذا المنتج بتاريخ انتهاء آخر. راجع الرقم أو التاريخ.",
    batch_inactive: "الدفعة معطّلة ولا تُستخدم في فاتورة جديدة.",
    invoice_taken: "رقم الفاتورة مسجّل لهذا المورد من قبل.",
    not_found: "الفاتورة غير موجودة.",
    not_draft: "الفاتورة لم تعد مسودة، فلا تُعدَّل ولا تُلغى من هنا.",
    reason_required: "اكتب سبب الإلغاء (حتى 200 حرف).",
    filter_invalid: "خيار العرض غير صالح.",
    conflict: "تغيّرت الفاتورة منذ فتحها. أعد فتحها وحاول مرة أخرى. لم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
    order_not_found: "أمر الشراء غير موجود.",
    order_not_open: "أمر الشراء غير معتمد أو أُغلق.",
    order_has_draft: "لهذا الأمر مسودة فاتورة مفتوحة بالفعل.",
    order_lines_invalid: "اختر سطراً واحداً على الأقل من أمر الشراء وأدخل دفعته، دون تكرار سطر.",
    order_supplier: "المورد يجب أن يكون مورد أمر الشراء.",
    order_over_received: "الكمية أكبر من المتبقي لهذا السطر من أمر الشراء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Purchase invoice",
  note: "The invoice here is a draft: it changes no stock and no price. Receiving the goods into the store is a separate step. A draft can be edited or cancelled with a written reason, and nothing is deleted from the history.",
  search: "Search by invoice number or supplier name",
  supplier: "Supplier",
  invoiceNo: "Supplier invoice number",
  invoiceNoHint: "As written on the supplier's invoice, up to 50 characters. It cannot repeat for the same supplier.",
  businessDate: "Invoice date",
  invoiceDiscount: "Discount on the whole invoice",
  addLine: "Add a line",
  removeLine: "Remove the line",
  colProduct: "Product",
  colUnit: "Unit",
  baseUnitName: "Base unit",
  colUnitQuantity: "Count",
  colQuantity: "In base units",
  colUnitPrice: "Unit price",
  colDiscount: "Discount",
  colTax: "Tax",
  colLineTotal: "Line total",
  colBatchNo: "Batch number",
  colExpiry: "Expiry date",
  expiredTag: "Expired",
  subtotal: "Subtotal",
  discount: "Total discount",
  tax: "Tax",
  total: "Total",
  save: "Save the draft",
  saving: "Saving…",
  cancelDraft: "Cancel the draft",
  cancelReason: "Reason for cancelling",
  cancelReasonHint: "Required, up to 200 characters. It stays with the invoice in the history.",
  confirmCancel: "The invoice will stay in the history as cancelled and cannot be brought back. Cancel it?",
  back: "Back",
  loading: "Loading the invoices…",
  failed: "The invoices could not be shown. Nothing in your data was changed.",
  forbidden: "You are not allowed to do this.",
  retry: "Try again",
  empty: "There are no purchase invoices yet.",
  noMatch: "No invoice matches the search.",
  more: "Show more",
  saved: "The invoice draft was saved. Stock did not change.",
  unchanged: "No change: the invoice is as it was.",
  cancelled: "The draft was cancelled and stays in the history.",
  statuses: { draft: "Draft", completed: "Received", void: "Cancelled" },
  filterAll: "All",
  lineErrors: {
    quantity_invalid: "The count must be a whole number, 1 or more.",
    price_invalid: "The price must be a whole number, zero or more.",
    discount_invalid: "The discount is not valid: a whole number from zero, not more than the line's value.",
    tax_invalid: "The tax must be a whole number, zero or more.",
  },
  errors: {
    invoice_invalid: "Write the supplier's invoice number (up to 50 characters).",
    date_invalid: "The invoice date is not valid. Write it as year-month-day.",
    date_future: "The invoice date cannot be in the future.",
    supplier_not_found: "The supplier was not found.",
    supplier_inactive: "The supplier is inactive. Activate it first or choose another supplier.",
    lines_invalid: "An invoice needs at least one line and at most 200.",
    line_invalid: "A line has missing or invalid data.",
    duplicate_line: "The same product and batch appear twice in the invoice. Put them in one line.",
    quantity_invalid: "The count of a line is not valid, or its quantity is too large.",
    price_invalid: "The price of a line is not valid.",
    discount_invalid: "A discount is not valid: it cannot be more than the line or the invoice.",
    tax_invalid: "The tax of a line is not valid.",
    amount_too_large: "An amount is too large. Check the numbers.",
    batch_no_invalid: "A line has an invalid batch number.",
    expiry_invalid: "A line has an invalid expiry date. Write it as year-month-day.",
    expiry_in_past: "Expired goods are not bought: the expiry date of a line has passed.",
    product_not_found: "A product was not found.",
    product_inactive: "A product is inactive. Activate it first.",
    unit_not_found: "A unit is not one of the product's units.",
    unit_inactive: "A unit is inactive.",
    batch_no_other_date: "This batch number exists for the product with another expiry date. Check the number or the date.",
    batch_inactive: "The batch is inactive and is not used in a new invoice.",
    invoice_taken: "This invoice number is already recorded for this supplier.",
    not_found: "The invoice was not found.",
    not_draft: "The invoice is no longer a draft, so it cannot be edited or cancelled here.",
    reason_required: "Write the reason for cancelling (up to 200 characters).",
    filter_invalid: "The view choice is not valid.",
    conflict: "The invoice changed since it was opened. Reopen it and try again. Nothing was saved.",
    forbidden: "You are not allowed to do this.",
    failed: "The operation could not be done. Nothing was changed.",
    order_not_found: "The purchase order was not found.",
    order_not_open: "The purchase order is not approved or is closed.",
    order_has_draft: "This order already has an open draft invoice.",
    order_lines_invalid: "Pick at least one line of the purchase order and enter its batch, without repeating a line.",
    order_supplier: "The supplier must be the supplier of the order.",
    order_over_received: "The quantity is more than what is still waiting on this line of the purchase order.",
  },
};

export type PurchaseWords = typeof AR;

export function purchaseWords(language: AppLanguage): PurchaseWords {
  return language === "en" ? EN : AR;
}

/** The name of a status; one that is not known is shown as it is (never hidden). */
export function purchaseStatusLabel(status: string, language: AppLanguage): string {
  return purchaseWords(language).statuses[status] ?? status;
}

/** Same shape as PurchaseLineInput of @sis/core, with the typed numbers still as text. */
export interface PurchaseLineValues {
  unitQuantity: string;
  unitPrice: string;
  /** Empty means 0. */
  discount: string;
  /** Empty means 0. */
  tax: string;
}
export type PurchaseLineNumbers = { unitQuantity: number; unitPrice: number; discount: number; tax: number };
export type PurchaseLineResult = { readonly ok: true; readonly value: PurchaseLineNumbers } | { readonly ok: false; readonly code: "quantity_invalid" | "price_invalid" | "discount_invalid" | "tax_invalid" };

/** Text to numbers ("٣" and "3" both read as 3). Count from 1; price required; discount and tax empty = 0. The core checks the limits. */
export function parsePurchaseLine(values: PurchaseLineValues): PurchaseLineResult {
  const unitQuantity = parseWholeNumber(values.unitQuantity);
  if (unitQuantity === undefined || unitQuantity < 1) return { ok: false, code: "quantity_invalid" };
  const unitPrice = parseWholeNumber(values.unitPrice);
  if (unitPrice === undefined) return { ok: false, code: "price_invalid" };
  const discount = values.discount.trim() === "" ? 0 : parseWholeNumber(values.discount);
  if (discount === undefined) return { ok: false, code: "discount_invalid" };
  const tax = values.tax.trim() === "" ? 0 : parseWholeNumber(values.tax);
  if (tax === undefined) return { ok: false, code: "tax_invalid" };
  return { ok: true, value: { unitQuantity, unitPrice, discount, tax } };
}

/** `count x price - discount + tax` for a line on the screen, or `null` while it is not valid (a discount above the value, a number too big). */
export function previewLineTotal(line: PurchaseLineNumbers): number | null {
  const gross = line.unitQuantity * line.unitPrice;
  if (!Number.isSafeInteger(gross) || line.discount > gross) return null;
  const total = gross - line.discount + line.tax;
  return Number.isSafeInteger(total) ? total : null;
}
