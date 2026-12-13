// Task 4.13. The words of the inventory count screens, Arabic and English, plus two small pure helpers: one reads a typed counted quantity
// (zero is allowed), one says how a counted quantity compares with the system. Nothing here reads the database or the clock. The core
// (stock-count.ts) decides every rule; this only names things and turns what a person typed into a number the core can check.
import type { AppLanguage } from "./rtl.ts";
import { parseQuantityText, type QuantityTextResult } from "./stock-adjust.ts";

const AR = {
  title: "الجرد",
  note: "عُدّ ما على الرف، واكتب الكمية لكل سطر. عند التطبيق تُسجَّل الفروقات حركات تسوية ثابتة بسببها واسم من نفّذها، ولا يتغير الرصيد بغير حركة. الخطأ يُصحَّح بجرد جديد.",
  search: "ابحث باسم المنتج أو رمزه أو رقم الدفعة",
  allLocations: "كل المواقع",
  noLocation: "بدون موقع",
  colProduct: "المنتج",
  colBatchNo: "رقم الدفعة",
  colExpiry: "تاريخ الانتهاء",
  colLocation: "الموقع",
  colSystem: "كمية النظام",
  colCounted: "الكمية المعدودة",
  colDifference: "الفرق",
  colUnit: "الوحدة",
  expiredTag: "منتهية",
  statuses: { match: "مطابق", over: "زيادة", short: "نقص", pending: "لم يُعدّ بعد" } as Record<string, string>,
  staleTag: "تغيّرت كمية النظام",
  sheetLoading: "جارٍ تحميل ورقة الجرد…",
  sheetFailed: "تعذّر عرض ورقة الجرد. لم يتغيّر أي شيء في بياناتك.",
  sheetEmpty: "لا توجد كميات لجردها.",
  sheetNoMatch: "لا يوجد سطر يطابق البحث.",
  sheetCut: "الورقة أطول من المعروض. ضيّق الجرد بموقع واحد أو ببحث، ولا تعدّه كاملاً.",
  summaryLines: "الأسطر المعدودة",
  summaryMatched: "المطابقة",
  summaryDiffering: "المختلفة",
  summaryUnitsIn: "وحدات زائدة",
  summaryUnitsOut: "وحدات ناقصة",
  summaryStale: "أسطر تغيّر رصيدها",
  reason: "وصف الجرد",
  reasonHint: "مطلوب، حتى 200 حرف. مثال: جرد الرف الأول. يظهر في سجل الحركات.",
  review: "مراجعة الفروقات",
  apply: "تطبيق الجرد",
  applying: "جارٍ التطبيق…",
  cancel: "إلغاء",
  confirm: "ستُسجَّل الفروقات حركات ثابتة لا يمكن حذفها لاحقاً. هل تريد التطبيق؟",
  nothingCounted: "لم تُدخل أي كمية معدودة بعد.",
  done: "تم تطبيق الجرد.",
  doneNoDifference: "تم الجرد: كل الأسطر مطابقة ولم يتغيّر أي رصيد.",
  forbidden: "ليست لديك صلاحية إجراء الجرد.",
  countedErrors: {
    empty: "اكتب الكمية المعدودة.",
    not_whole: "الكمية يجب أن تكون عدداً صحيحاً بلا كسور.",
    zero: "الكمية لا يمكن أن تكون صفراً.",
    negative: "الكمية المعدودة لا تكون سالبة.",
    too_large: "الكمية كبيرة أكثر من اللازم.",
  } as Record<string, string>,
  errors: {
    request_invalid: "تعذّر تمييز هذه العملية. أعد فتح الجرد وحاول مرة أخرى.",
    reason_required: "اكتب وصف الجرد (حتى 200 حرف).",
    lines_invalid: "الجرد يحتاج سطراً واحداً على الأقل، وبحد أقصى 500 سطر. قسّم الجرد إن كان أكبر.",
    line_invalid: "في أحد الأسطر كمية غير صالحة: عدد صحيح من صفر فأكثر.",
    duplicate_line: "الدفعة نفسها في الموقع نفسه مكرّرة في الجرد.",
    filter_invalid: "خيار العرض غير صالح.",
    product_not_found: "أحد المنتجات غير موجود.",
    product_inactive: "منتج معطّل لا تُزاد كميته. فعّله أولاً أو صحّح العدّ.",
    batch_not_found: "إحدى الدفعات غير موجودة.",
    batch_mismatch: "إحدى الدفعات ليست للمنتج المذكور.",
    batch_inactive: "دفعة معطّلة لا تُزاد كميتها.",
    location_not_found: "أحد المواقع غير موجود.",
    stock_changed: "تغيّرت كمية النظام لسطر أو أكثر منذ فتح الورقة (بيع أو استلام). لم يُحفظ شيء. أعد فتح الورقة وعُدّ تلك الأسطر من جديد.",
    insufficient_stock: "الكمية المتاحة لا تكفي.",
    duplicate_request: "طُبّق هذا الجرد من قبل ولم يتكرر.",
    conflict: "تغيّر الرصيد منذ قراءته. أعد المحاولة، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Inventory count",
  note: "Count what is on the shelf and write the quantity of each line. When applied, the differences are saved as permanent adjustment movements with their reason and who did it; a balance never changes without a movement. A mistake is fixed by a new count.",
  search: "Search by product name, code or batch number",
  allLocations: "All locations",
  noLocation: "No location",
  colProduct: "Product",
  colBatchNo: "Batch number",
  colExpiry: "Expiry date",
  colLocation: "Location",
  colSystem: "System quantity",
  colCounted: "Counted quantity",
  colDifference: "Difference",
  colUnit: "Unit",
  expiredTag: "Expired",
  statuses: { match: "Matches", over: "Over", short: "Short", pending: "Not counted yet" },
  staleTag: "System quantity changed",
  sheetLoading: "Loading the count sheet…",
  sheetFailed: "The count sheet could not be shown. Nothing in your data was changed.",
  sheetEmpty: "There is no stock to count.",
  sheetNoMatch: "No line matches the search.",
  sheetCut: "The sheet is longer than what is shown. Narrow the count to one location or one search; do not treat it as complete.",
  summaryLines: "Lines counted",
  summaryMatched: "Matching",
  summaryDiffering: "Different",
  summaryUnitsIn: "Units over",
  summaryUnitsOut: "Units short",
  summaryStale: "Lines whose balance changed",
  reason: "Description of the count",
  reasonHint: "Required, up to 200 characters. For example: shelf one count. Shown in the movement history.",
  review: "Review the differences",
  apply: "Apply the count",
  applying: "Applying…",
  cancel: "Cancel",
  confirm: "The differences will be saved as permanent movements that cannot be deleted later. Apply?",
  nothingCounted: "No counted quantity was entered yet.",
  done: "The count was applied.",
  doneNoDifference: "The count is done: every line matches and no balance changed.",
  forbidden: "You are not allowed to do inventory counts.",
  countedErrors: {
    empty: "Write the counted quantity.",
    not_whole: "The quantity must be a whole number, no fractions.",
    zero: "The quantity cannot be zero.",
    negative: "The counted quantity cannot be negative.",
    too_large: "The quantity is too large.",
  },
  errors: {
    request_invalid: "This operation could not be told apart. Reopen the count and try again.",
    reason_required: "Write the description of the count (up to 200 characters).",
    lines_invalid: "A count needs at least one line and at most 500. Split a bigger count.",
    line_invalid: "A line has an invalid quantity: a whole number, zero or more.",
    duplicate_line: "The same batch in the same location appears twice in the count.",
    filter_invalid: "The view choice is not valid.",
    product_not_found: "A product was not found.",
    product_inactive: "The quantity of an inactive product cannot go up. Activate it first or correct the count.",
    batch_not_found: "A batch was not found.",
    batch_mismatch: "A batch does not belong to the product named.",
    batch_inactive: "The quantity of an inactive batch cannot go up.",
    location_not_found: "A location was not found.",
    stock_changed: "The system quantity of one or more lines changed since the sheet was opened (a sale or a receipt). Nothing was saved. Reopen the sheet and count those lines again.",
    insufficient_stock: "The quantity available is not enough.",
    duplicate_request: "This count was already applied and was not repeated.",
    conflict: "The balance changed since it was read. Try again. Nothing was saved.",
    forbidden: "You are not allowed to do this.",
    failed: "The operation could not be done. Nothing was changed.",
  },
};

export type StockCountWords = typeof AR;

export function stockCountWords(language: AppLanguage): StockCountWords {
  return language === "en" ? EN : AR;
}

export type CountComparison = "match" | "over" | "short" | "pending";

/** How a counted quantity compares with the system's. `null` (not typed yet) is `pending`. A number that is not a whole number is `pending` too. */
export function compareCount(system: number, counted: number | null): { comparison: CountComparison; difference: number } {
  if (counted === null || !Number.isSafeInteger(counted) || !Number.isSafeInteger(system)) return { comparison: "pending", difference: 0 };
  const difference = counted - system;
  return { comparison: difference === 0 ? "match" : difference > 0 ? "over" : "short", difference };
}

/** The name of a comparison; one that is not known is shown as it is (never hidden). */
export function countComparisonLabel(comparison: string, language: AppLanguage): string {
  return stockCountWords(language).statuses[comparison] ?? comparison;
}

/** Reads a typed COUNTED quantity: like `parseQuantityText` of the adjustment forms, except that zero is a valid count (nothing on the shelf). */
export function parseCountedText(input: unknown): QuantityTextResult {
  const read = parseQuantityText(input);
  return !read.ok && read.code === "zero" ? { ok: true, value: 0 } : read;
}
