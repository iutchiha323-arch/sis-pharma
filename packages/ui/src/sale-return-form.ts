// Task 4.25 — fixed Arabic / English words for the sales-return screen.
// This file is presentation-only; the core validates quantities, paid limits, stock and permissions again.
import type { AppLanguage } from "./rtl.ts";

export const SALE_RETURN_ERROR_CODES = [
  "request_invalid", "invalid_id", "reason_invalid", "lines_invalid", "line_invalid", "line_duplicate",
  "quantity_invalid", "quantity_exceeds_available", "quantity_total_too_large", "source_not_available",
  "sale_not_found", "sale_not_completed", "return_history_invalid", "stock_history_invalid",
  "refund_unavailable", "refund_exceeds_paid", "no_open_shift", "forbidden", "conflict", "failed",
] as const;
export type SaleReturnUiErrorCode = (typeof SALE_RETURN_ERROR_CODES)[number];

const AR = {
  title: "مرتجع البيع",
  description: "أدخل الكميات المرتجعة وسبب الإرجاع. يُستخدم المبلغ أولاً لتخفيض المستحق، ويُرد الزائد وفق طرق الدفع الأصلية وبحدود المبلغ المحصّل فعلياً.",
  itemsTitle: "الأصناف المتاحة للإرجاع",
  refundableAvailable: "الحد الأعلى للمبلغ الذي يمكن إعادته بعد تسوية المستحق",
  sold: "المباع",
  returned: "المرتجع سابقاً",
  available: "المتاح للإرجاع",
  returnQuantity: "الكمية المراد إرجاعها",
  reason: "سبب الإرجاع",
  reasonHint: "اكتب سبباً واضحاً للإرجاع",
  submit: "تسجيل المرتجع ورد المبلغ",
  submitting: "جارٍ تسجيل المرتجع…",
  success: "تم تسجيل المرتجع بنجاح.",
  noItems: "لا توجد كميات متاحة للإرجاع لهذه الفاتورة.",
  noQuantity: "أدخل كمية واحدة على الأقل.",
  quantityInvalid: "أدخل كميات صحيحة موجبة بالأعداد الصحيحة.",
  debtReduced: "المبلغ الذي خُفّض من الرصيد المستحق",
  refundSummary: "تفاصيل المبلغ المعاد",
  total: "إجمالي المرتجع",
  method: "طريقة الإعادة",
  amount: "المبلغ",
  methods: { cash: "نقداً", card: "بطاقة", bank_transfer: "تحويل بنكي", wallet: "محفظة إلكترونية", other: "أخرى" },
  noRefund: "لم يلزم صرف مبلغ نقدي؛ استُخدمت قيمة المرتجع في تخفيض المستحق إن وُجد.",
  cashNote: "إعادة المبلغ النقدي تتطلب وجود وردية مفتوحة باسمك.",
  refresh: "تحديث البيانات",
  errors: {
    request_invalid: "بيانات المرتجع غير صالحة.",
    invalid_id: "معرّف الفاتورة غير صالح.",
    reason_invalid: "أدخل سبباً صحيحاً لا يتجاوز 200 حرف.",
    lines_invalid: "اختر صنفاً واحداً على الأقل للإرجاع.",
    line_invalid: "بيانات أحد الأصناف المرتجعة غير صالحة.",
    line_duplicate: "لا تكرر الصنف نفسه في طلب المرتجع.",
    quantity_invalid: "أدخل كمية صحيحة من الأعداد الصحيحة الموجبة.",
    quantity_exceeds_available: "الكمية المطلوبة أكبر من الكمية المتاحة للإرجاع.",
    quantity_total_too_large: "إجمالي الكميات أكبر من الحد المسموح.",
    source_not_available: "أحد الأصناف لا ينتمي إلى هذه الفاتورة أو لم يعد متاحاً.",
    sale_not_found: "الفاتورة غير موجودة أو لا تملك صلاحية الوصول إليها.",
    sale_not_completed: "لا يمكن إرجاع فاتورة غير مكتملة.",
    return_history_invalid: "تعذر التحقق من سجل المرتجعات السابق. لم تُحفظ أي تغييرات.",
    stock_history_invalid: "تعذر مطابقة حركة المخزون الأصلية. لم يُحفظ المرتجع.",
    refund_unavailable: "لا توجد دفعات محصلة مسجلة يمكن ردها. راجع الفاتورة أولاً.",
    refund_exceeds_paid: "قيمة المرتجع تتجاوز المبلغ المحصل والمتاح للإعادة.",
    no_open_shift: "تحتاج إلى وردية مفتوحة باسمك لإعادة المبلغ النقدي.",
    forbidden: "ليست لديك صلاحية تنفيذ مرتجعات البيع.",
    conflict: "تغيرت البيانات أثناء العملية. لم يُحفظ المرتجع؛ حدّث البيانات وحاول مجدداً.",
    failed: "تعذر تسجيل المرتجع. لم تُحفظ أي تغييرات.",
  } as Record<SaleReturnUiErrorCode, string>,
};

const EN: typeof AR = {
  title: "Sales return",
  description: "Enter returned quantities and the reason. The return first reduces the outstanding balance; any excess is refunded through the original payment methods, up to the amount collected.",
  itemsTitle: "Items available for return",
  refundableAvailable: "Maximum refund after applying the outstanding balance",
  sold: "Sold",
  returned: "Previously returned",
  available: "Available to return",
  returnQuantity: "Quantity to return",
  reason: "Reason for return",
  reasonHint: "Enter a clear reason for the return",
  submit: "Record return and refund",
  submitting: "Recording return…",
  success: "The return was recorded successfully.",
  noItems: "There are no quantities left to return on this invoice.",
  noQuantity: "Enter at least one quantity.",
  quantityInvalid: "Enter valid positive whole-number quantities.",
  debtReduced: "Amount applied to the outstanding balance",
  refundSummary: "Refund details",
  total: "Return total",
  method: "Refund method",
  amount: "Amount",
  methods: { cash: "Cash", card: "Card", bank_transfer: "Bank transfer", wallet: "E-wallet", other: "Other" },
  noRefund: "No cash refund was due; the return value was applied to the outstanding balance where applicable.",
  cashNote: "A cash refund requires your own open shift.",
  refresh: "Refresh data",
  errors: {
    request_invalid: "The return request is not valid.",
    invalid_id: "The invoice identifier is not valid.",
    reason_invalid: "Enter a valid reason of no more than 200 characters.",
    lines_invalid: "Select at least one item to return.",
    line_invalid: "One returned item is not valid.",
    line_duplicate: "Do not repeat the same item in one return request.",
    quantity_invalid: "Enter a positive whole-number quantity.",
    quantity_exceeds_available: "The requested quantity is greater than the quantity available to return.",
    quantity_total_too_large: "The total quantity is above the allowed limit.",
    source_not_available: "An item does not belong to this invoice or is no longer available.",
    sale_not_found: "The invoice was not found or you are not allowed to access it.",
    sale_not_completed: "An incomplete invoice cannot be returned.",
    return_history_invalid: "Previous return history could not be verified. Nothing was saved.",
    stock_history_invalid: "The original stock movements could not be matched. The return was not saved.",
    refund_unavailable: "There are no recorded collected payments available to refund. Check the invoice first.",
    refund_exceeds_paid: "The return value exceeds the collected amount still available to refund.",
    no_open_shift: "You need your own open shift to issue a cash refund.",
    forbidden: "You do not have permission to make sales returns.",
    conflict: "The data changed during the operation. Nothing was saved; refresh and try again.",
    failed: "The return could not be recorded. Nothing was saved.",
  },
};

export type SaleReturnWords = typeof AR;
export function saleReturnWords(language: AppLanguage): SaleReturnWords {
  return language === "en" ? EN : AR;
}

/** Fixed words only; an exception's raw message or typed values are never presented. */
export function saleReturnErrorMessage(code: string | undefined, language: AppLanguage): string {
  const errors = saleReturnWords(language).errors as Record<string, string>;
  const fallback = errors["failed"] ?? "تعذر تسجيل المرتجع.";
  const message = code !== undefined && Object.hasOwn(errors, code) ? errors[code] : undefined;
  return message ?? fallback;
}
