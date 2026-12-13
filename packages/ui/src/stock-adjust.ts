// Task 4.12. The words of the stock adjustment and write-off forms, Arabic and English, plus two small pure helpers: one reads a typed
// quantity, one names a write-off category. Nothing here reads the database or the clock. The core (stock-adjust.ts) decides every rule;
// this only names things and turns what a person typed into a number the core can check.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  adjustTitle: "تسوية المخزون",
  writeoffTitle: "إعدام المنتهي والتالف",
  note: "كل تسوية أو إعدام يُسجَّل حركة ثابتة بسببها واسم من نفّذها، ولا يُحذف. الخطأ يُصحَّح بحركة معاكسة. الكميات بوحدة المنتج الأساسية.",
  product: "المنتج",
  batch: "الدفعة",
  location: "الموقع",
  noLocation: "بدون موقع",
  available: "الكمية الحالية",
  adjustDirection: "نوع التسوية",
  directions: { in: "زيادة (وُجد أكثر)", out: "نقص (وُجد أقل)" } as Record<string, string>,
  adjustQuantity: "مقدار التسوية",
  writeoffQuantity: "الكمية المعدومة",
  category: "سبب الإعدام",
  categories: { expired: "منتهي الصلاحية", damaged: "تالف", other: "فقدان أو سبب آخر" } as Record<string, string>,
  reason: "التفصيل والسبب",
  reasonHint: "مطلوب، حتى 200 حرف. يظهر في سجل الحركات.",
  quantityAfter: "الكمية بعد العملية",
  save: "حفظ التسوية",
  saveWriteoff: "تأكيد الإعدام",
  saving: "جارٍ الحفظ…",
  cancel: "إلغاء",
  confirmAdjust: "سيُسجَّل تغيير في الكمية ولا يمكن حذفه لاحقاً. هل تريد المتابعة؟",
  confirmWriteoff: "ستخرج هذه الكمية من المخزون نهائياً ولا يمكن حذف الحركة لاحقاً. هل تريد المتابعة؟",
  doneAdjust: "تم تسجيل التسوية.",
  doneWriteoff: "تم تسجيل الإعدام.",
  expiredOnlyHint: "الدفعات المنتهية فقط تُعدم بسبب «منتهي الصلاحية».",
  forbiddenAdjust: "ليست لديك صلاحية تسوية المخزون.",
  forbiddenWriteoff: "ليست لديك صلاحية إعدام المنتهي والتالف.",
  quantityErrors: {
    empty: "اكتب الكمية.",
    not_whole: "الكمية يجب أن تكون عدداً صحيحاً بلا كسور.",
    zero: "الكمية لا يمكن أن تكون صفراً.",
    negative: "اكتب الكمية موجبة، ويحدد نوع العملية الاتجاه.",
    too_large: "الكمية كبيرة أكثر من اللازم.",
  } as Record<string, string>,
  errors: {
    request_invalid: "تعذّر تمييز هذه العملية. أعد فتح النموذج وحاول مرة أخرى.",
    category_invalid: "اختر سبب الإعدام.",
    quantity_invalid: "الكمية يجب أن تكون عدداً صحيحاً أكبر من صفر.",
    reason_required: "اكتب السبب (حتى 200 حرف).",
    product_not_found: "المنتج غير موجود.",
    product_inactive: "المنتج معطّل: لا يمكن زيادة كميته. فعّله أولاً.",
    batch_not_found: "الدفعة غير موجودة.",
    batch_mismatch: "هذه الدفعة ليست لهذا المنتج.",
    batch_inactive: "الدفعة معطّلة: لا يمكن زيادة كميتها.",
    batch_not_expired: "الدفعة لم تنتهِ صلاحيتها بعد. اختر «تالف» أو «سبب آخر».",
    location_not_found: "الموقع غير موجود.",
    insufficient_stock: "الكمية المتاحة في الدفعة لا تكفي.",
    duplicate_request: "سُجّلت هذه العملية من قبل ولم تُكرَّر.",
    conflict: "تغيّر الرصيد منذ قراءته. أعد المحاولة، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  adjustTitle: "Stock adjustment",
  writeoffTitle: "Write off expired and damaged stock",
  note: "Every adjustment or write-off is saved as a permanent movement with its reason and who did it. It is never deleted: a mistake is fixed by an opposite movement. Quantities are in the product's base unit.",
  product: "Product",
  batch: "Batch",
  location: "Location",
  noLocation: "No location",
  available: "Current quantity",
  adjustDirection: "Kind of adjustment",
  directions: { in: "Increase (found more)", out: "Decrease (found less)" },
  adjustQuantity: "Amount of the adjustment",
  writeoffQuantity: "Quantity written off",
  category: "Reason for the write-off",
  categories: { expired: "Expired", damaged: "Damaged", other: "Lost or another reason" },
  reason: "Details and reason",
  reasonHint: "Required, up to 200 characters. Shown in the movement history.",
  quantityAfter: "Quantity after the operation",
  save: "Save the adjustment",
  saveWriteoff: "Confirm the write-off",
  saving: "Saving…",
  cancel: "Cancel",
  confirmAdjust: "A change of quantity will be recorded and cannot be deleted later. Continue?",
  confirmWriteoff: "This quantity leaves the stock for good and the movement cannot be deleted later. Continue?",
  doneAdjust: "The adjustment was recorded.",
  doneWriteoff: "The write-off was recorded.",
  expiredOnlyHint: "Only expired batches are written off as \"Expired\".",
  forbiddenAdjust: "You are not allowed to adjust stock.",
  forbiddenWriteoff: "You are not allowed to write off expired and damaged stock.",
  quantityErrors: {
    empty: "Write the quantity.",
    not_whole: "The quantity must be a whole number, no fractions.",
    zero: "The quantity cannot be zero.",
    negative: "Write the quantity as a positive number; the kind of operation sets the direction.",
    too_large: "The quantity is too large.",
  },
  errors: {
    request_invalid: "This operation could not be told apart. Reopen the form and try again.",
    category_invalid: "Choose the reason for the write-off.",
    quantity_invalid: "The quantity must be a whole number above zero.",
    reason_required: "Write the reason (up to 200 characters).",
    product_not_found: "The product was not found.",
    product_inactive: "The product is inactive: its quantity cannot be increased. Activate it first.",
    batch_not_found: "The batch was not found.",
    batch_mismatch: "This batch does not belong to this product.",
    batch_inactive: "The batch is inactive: its quantity cannot be increased.",
    batch_not_expired: "The batch has not expired yet. Choose \"Damaged\" or \"Another reason\".",
    location_not_found: "The location was not found.",
    insufficient_stock: "The quantity available in the batch is not enough.",
    duplicate_request: "This operation was already recorded and was not repeated.",
    conflict: "The balance changed since it was read. Try again. Nothing was saved.",
    forbidden: "You are not allowed to do this.",
    failed: "The operation could not be done. Nothing was changed.",
  },
};

export type StockAdjustWords = typeof AR;

export function stockAdjustWords(language: AppLanguage): StockAdjustWords {
  return language === "en" ? EN : AR;
}

/** The name of a write-off category; one that is not known is shown as it is (never hidden). */
export function writeoffCategoryLabel(category: string, language: AppLanguage): string {
  return stockAdjustWords(language).categories[category] ?? category;
}

export type QuantityTextCode = "empty" | "not_whole" | "zero" | "negative" | "too_large";
export type QuantityTextResult = { readonly ok: true; readonly value: number } | { readonly ok: false; readonly code: QuantityTextCode };

/** Largest quantity a person may type in one operation (the core accepts any safe integer; a screen should not). */
export const QUANTITY_TEXT_MAX = 1_000_000_000;

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;

/**
 * Reads what a person typed as a quantity. Arabic and Persian digits become 0-9; spaces, thousands separators (`,` `،` `٬`) and
 * a leading `+` go. A fraction (`2.5`, `٢٫٥`) is NOT rounded: it is refused. A minus sign is refused too (`negative`): the screen
 * chooses the direction with a button, so a typed sign is almost always a mistake. Zero is refused. Never throws.
 */
export function parseQuantityText(input: unknown): QuantityTextResult {
  if (typeof input !== "string") return { ok: false, code: "empty" };
  const cleaned = input
    .normalize("NFKC")
    .replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s,\u060c\u066c]/gu, "")
    .replace(/^\+/, "");
  if (cleaned === "") return { ok: false, code: "empty" };
  if (/^[-\u2212\u2010-\u2015]/u.test(cleaned)) return { ok: false, code: "negative" };
  if (!/^\d+$/.test(cleaned)) return { ok: false, code: "not_whole" };
  const value = Number(cleaned);
  if (!Number.isSafeInteger(value) || value > QUANTITY_TEXT_MAX) return { ok: false, code: "too_large" };
  if (value === 0) return { ok: false, code: "zero" };
  return { ok: true, value };
}
