// Task 4.11. The words of the batches and expiry screen, Arabic and English, plus one small pure helper that says how many days are left.
// Nothing here reads the database or the clock. The core (batches.ts) decides every date and state; this only names things.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "الدفعات وتواريخ الانتهاء",
  note: "الدفعات التي فيها كمية، الأقرب انتهاءً أولاً. هذا القسم للعرض فقط: لا يغيّر أي كمية. المنتهي يظهر دائماً ولا يُباع. إضافة الدفعات تتم عند الاستلام والتسوية.",
  search: "ابحث باسم المنتج أو رمزه أو رقم الدفعة",
  filters: { all: "الكل", expired: "منتهية", soon: "قريبة الانتهاء", valid: "سارية" } as Record<string, string>,
  states: { expired: "منتهية", soon: "قريبة الانتهاء", valid: "سارية" } as Record<string, string>,
  colProduct: "المنتج",
  colSku: "رمز المنتج",
  colBatchNo: "رقم الدفعة",
  colExpiry: "تاريخ الانتهاء",
  colDaysLeft: "المتبقي",
  colQuantity: "الكمية",
  colUnit: "الوحدة",
  colState: "الحالة",
  quantityByState: "الكمية بحسب الحالة",
  daysToday: "تنتهي اليوم",
  daysAhead: "متبقٍّ {n} يوم",
  daysAheadOne: "متبقٍّ يوم واحد",
  daysAgo: "انتهت منذ {n} يوم",
  daysAgoOne: "انتهت منذ يوم واحد",
  loading: "جارٍ تحميل الدفعات…",
  failed: "تعذّر عرض الدفعات. لم يتغيّر أي شيء في بياناتك.",
  forbidden: "ليست لديك صلاحية عرض المخزون.",
  retry: "إعادة المحاولة",
  empty: "لا توجد دفعات فيها كمية.",
  noMatch: "لا توجد دفعة تطابق الاختيار.",
  more: "عرض المزيد",
  expiredWarning: "توجد كمية منتهية الصلاحية: لا تُباع، وتُعالج بإرجاعها للمورد أو بإعدامها.",
  errors: {
    batch_no_invalid: "رقم الدفعة غير صالح: حروف وأرقام و . - _ / فقط، حتى 50 حرفاً.",
    expiry_invalid: "تاريخ الانتهاء غير صالح. اكتبه بصيغة سنة-شهر-يوم، ولا يُقبل شهر وحده.",
    expiry_in_past: "تاريخ الانتهاء قبل اليوم. المنتهي لا يُستلم كبضاعة جديدة.",
    cost_invalid: "التكلفة يجب أن تكون عدداً صحيحاً لا يقل عن صفر.",
    status_invalid: "حالة الدفعة غير صالحة.",
    reason_required: "اكتب سبب تغيير تاريخ الانتهاء (حتى 200 حرف).",
    filter_invalid: "خيار العرض غير صالح.",
    batch_exists: "هذه الدفعة موجودة بالفعل لهذا المنتج.",
    batch_no_other_date: "رقم الدفعة هذا موجود لهذا المنتج بتاريخ انتهاء آخر. راجع الرقم والتاريخ.",
    expiry_extend_expired: "لا يجوز تأخير تاريخ دفعة منتهية. سجّل دفعة جديدة إن وصلت بضاعة جديدة.",
    batch_has_stock: "فيها كمية. سوِّها أو أعدمها أو أرجعها أولاً ثم عطّل الدفعة.",
    product_not_found: "المنتج غير موجود.",
    product_inactive: "المنتج معطّل. فعّله أولاً.",
    batch_not_found: "الدفعة غير موجودة.",
    conflict: "تغيّرت الدفعة منذ قراءتها. أعد المحاولة، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Batches and expiry dates",
  note: "Batches that have stock, the nearest expiry first. This section only shows: it changes no quantity. Expired stock is always shown and never sold. Batches are added when receiving and adjusting.",
  search: "Search by product name, code or batch number",
  filters: { all: "All", expired: "Expired", soon: "Expiring soon", valid: "Valid" },
  states: { expired: "Expired", soon: "Expiring soon", valid: "Valid" },
  colProduct: "Product",
  colSku: "Product code",
  colBatchNo: "Batch number",
  colExpiry: "Expiry date",
  colDaysLeft: "Time left",
  colQuantity: "Quantity",
  colUnit: "Unit",
  colState: "State",
  quantityByState: "Quantity by state",
  daysToday: "Expires today",
  daysAhead: "{n} days left",
  daysAheadOne: "1 day left",
  daysAgo: "Expired {n} days ago",
  daysAgoOne: "Expired 1 day ago",
  loading: "Loading batches…",
  failed: "The batches could not be shown. Nothing in your data was changed.",
  forbidden: "You are not allowed to view stock.",
  retry: "Try again",
  empty: "No batch has stock.",
  noMatch: "No batch matches the choice.",
  more: "Show more",
  expiredWarning: "There is expired stock: it is not sold. Return it to the supplier or write it off.",
  errors: {
    batch_no_invalid: "The batch number is not valid: letters, digits and . - _ / only, up to 50 characters.",
    expiry_invalid: "The expiry date is not valid. Write it as year-month-day; a month alone is not accepted.",
    expiry_in_past: "The expiry date is before today. Expired goods are not received as new stock.",
    cost_invalid: "The cost must be a whole number, zero or more.",
    status_invalid: "The batch status is not valid.",
    reason_required: "Write the reason for changing the expiry date (up to 200 characters).",
    filter_invalid: "The view choice is not valid.",
    batch_exists: "This batch already exists for this product.",
    batch_no_other_date: "This batch number exists for this product with another expiry date. Check the number and the date.",
    expiry_extend_expired: "The date of an expired batch cannot be moved later. Record a new batch if new goods arrived.",
    batch_has_stock: "It still has stock. Adjust, write off or return it first, then make the batch inactive.",
    product_not_found: "The product was not found.",
    product_inactive: "The product is inactive. Activate it first.",
    batch_not_found: "The batch was not found.",
    conflict: "The batch changed since it was read. Try again. Nothing was saved.",
    forbidden: "You are not allowed to do this.",
    failed: "The operation could not be done. Nothing was changed.",
  },
};

export type BatchWords = typeof AR;

export function batchWords(language: AppLanguage): BatchWords {
  return language === "en" ? EN : AR;
}

/**
 * How long is left, in words: `daysLeft` is 0 on the last valid day, negative once expired. Digits 0-9. A number that is not a whole
 * number gives an empty text (the list then shows that it is missing).
 */
export function expiryDaysText(daysLeft: number, language: AppLanguage): string {
  if (typeof daysLeft !== "number" || !Number.isSafeInteger(daysLeft)) return "";
  const words = batchWords(language);
  if (daysLeft === 0) return words.daysToday;
  const days = Math.abs(daysLeft);
  if (days === 1) return daysLeft > 0 ? words.daysAheadOne : words.daysAgoOne;
  return (daysLeft > 0 ? words.daysAhead : words.daysAgo).replace("{n}", String(days));
}
