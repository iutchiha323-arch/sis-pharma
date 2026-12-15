// Task 4.26 — fixed Arabic / English words for the supplier purchase-return screen.
// Presentation only: @sis/core rechecks permission, source quantities, stock, amounts and history.
import type { AppLanguage } from "./rtl.ts";
export const PURCHASE_RETURN_ERROR_CODES = [
  "request_invalid", "invalid_id", "reason_invalid", "lines_invalid", "line_invalid", "line_duplicate",
  "quantity_invalid", "quantity_exceeds_available", "source_not_available", "stock_unavailable",
  "purchase_not_found", "purchase_not_completed", "return_history_invalid", "stock_history_invalid",
  "forbidden", "conflict", "failed",
] as const;
export type PurchaseReturnUiErrorCode = (typeof PURCHASE_RETURN_ERROR_CODES)[number];
const AR = {
  title: "مرتجعات المشتريات إلى المورد",
  description: "اختر فاتورة شراء مستلمة، ثم أدخل كميات الأصناف المراد إرجاعها. تُخصم الكمية من دفعة المخزون نفسها.",
  invoiceList: "فواتير الشراء المستلمة",
  invoice: "فاتورة الشراء",
  supplier: "المورد",
  date: "التاريخ",
  total: "قيمة المرتجع",
  purchased: "الكمية المستلمة",
  returned: "المرتجع سابقاً",
  available: "المتاح للإرجاع من المخزون الحالي",
  quantity: "الكمية المراد إرجاعها",
  reason: "سبب الإرجاع إلى المورد",
  reasonHint: "اكتب سبباً واضحاً لا يتجاوز 200 حرف",
  submit: "تسجيل مرتجع المشتريات",
  submitting: "جارٍ تسجيل المرتجع…",
  success: "تم تسجيل مرتجع المشتريات بنجاح.",
  noInvoices: "لا توجد فواتير شراء مستلمة يمكن إرجاعها.",
  noItems: "لا توجد كميات متاحة للإرجاع من المخزون الحالي.",
  noQuantity: "أدخل كمية واحدة على الأقل.",
  quantityInvalid: "أدخل كميات صحيحة موجبة بالأعداد الصحيحة.",
  back: "العودة إلى فواتير الشراء",
  refresh: "تحديث البيانات",
  amountNote: "قيمة المرتجع محفوظة في المستند. لا تُسجّل هذه المهمة تسوية نقدية أو تغييراً في رصيد المورد؛ ذلك ضمن المرحلة المالية.",
  movements: "حركات إخراج المخزون",
  errors: {
    request_invalid: "بيانات الطلب غير صالحة.",
    invalid_id: "معرّف فاتورة الشراء غير صالح.",
    reason_invalid: "أدخل سبباً صحيحاً لا يتجاوز 200 حرف.",
    lines_invalid: "اختر صنفاً واحداً على الأقل.",
    line_invalid: "بيانات أحد الأصناف غير صالحة.",
    line_duplicate: "لا تكرر الصنف نفسه في المرتجع.",
    quantity_invalid: "الكمية يجب أن تكون عدداً صحيحاً موجباً.",
    quantity_exceeds_available: "الكمية أكبر من الكمية المتبقية من فاتورة الشراء.",
    source_not_available: "الصنف ليس ضمن فاتورة الشراء المحددة أو لا توجد كمية متبقية.",
    stock_unavailable: "المخزون الحالي من هذه الدفعة لا يكفي لإرجاع الكمية المطلوبة.",
    purchase_not_found: "فاتورة الشراء غير موجودة.",
    purchase_not_completed: "لا يمكن إرجاع فاتورة لم تُستلم بالكامل.",
    return_history_invalid: "سجل المرتجعات السابق غير متسق؛ أوقف العملية وراجع السجل.",
    stock_history_invalid: "حركات المخزون أو سجل الاستلام غير متسق؛ أوقف العملية وراجع السجل.",
    forbidden: "ليس لديك صلاحية مرتجعات المشتريات.",
    conflict: "تغيرت البيانات. حدّث الشاشة ثم أعد المحاولة.",
    failed: "تعذر تسجيل المرتجع. لم تُعتمد العملية.",
  },
};
const EN = {
  title: "Supplier purchase returns",
  description: "Choose a received purchase invoice, then enter the quantities to return. Stock is removed from the same batch.",
  invoiceList: "Received purchase invoices",
  invoice: "Purchase invoice",
  supplier: "Supplier",
  date: "Date",
  total: "Return value",
  purchased: "Received quantity",
  returned: "Previously returned",
  available: "Available to return from current stock",
  quantity: "Quantity to return",
  reason: "Reason for return to supplier",
  reasonHint: "Enter a clear reason (up to 200 characters)",
  submit: "Record purchase return",
  submitting: "Recording return…",
  success: "Purchase return recorded successfully.",
  noInvoices: "There are no received purchase invoices available for return.",
  noItems: "There are no quantities available to return from current stock.",
  noQuantity: "Enter at least one quantity.",
  quantityInvalid: "Enter positive whole-number quantities.",
  back: "Back to purchase invoices",
  refresh: "Refresh data",
  amountNote: "The return value is stored on the document. This task does not post cash settlement or change the supplier balance; that belongs to the finance phase.",
  movements: "Stock-out movements",
  errors: {
    request_invalid: "The request is invalid.",
    invalid_id: "The purchase invoice id is invalid.",
    reason_invalid: "Enter a valid reason of up to 200 characters.",
    lines_invalid: "Choose at least one item.",
    line_invalid: "One item is invalid.",
    line_duplicate: "Do not repeat the same item in one return.",
    quantity_invalid: "Quantity must be a positive whole number.",
    quantity_exceeds_available: "The quantity exceeds the unreturned quantity on the purchase invoice.",
    source_not_available: "The item is not part of this invoice or has no remaining quantity.",
    stock_unavailable: "Current stock in this batch is insufficient for the requested return.",
    purchase_not_found: "The purchase invoice was not found.",
    purchase_not_completed: "An invoice that has not been fully received cannot be returned.",
    return_history_invalid: "Previous return history is inconsistent. Stop and review the history.",
    stock_history_invalid: "Receipt or stock movement history is inconsistent. Stop and review the history.",
    forbidden: "You do not have permission to return purchases.",
    conflict: "The data changed. Refresh the screen and try again.",
    failed: "The return could not be recorded. Nothing was committed.",
  },
};
export function purchaseReturnWords(language: AppLanguage) {
  return language === "ar" ? AR : EN;
}
export function purchaseReturnErrorMessage(code: string | undefined, language: AppLanguage): string {
  const words = purchaseReturnWords(language);
  if (code && (PURCHASE_RETURN_ERROR_CODES as readonly string[]).includes(code)) {
    return words.errors[code as PurchaseReturnUiErrorCode];
  }
  return words.errors.failed;
}
