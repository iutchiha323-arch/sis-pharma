// Task 4.10. The words of the stock screen (balances of products, the batches of one product, the movement history), Arabic and English,
// plus two small pure helpers. Nothing here reads the database or the clock. The core (stock.ts) decides every number; this only names things.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "المخزون",
  note: "أرصدة كل منتج وحركاته، بوحدة المنتج الأساسية. هذا القسم للعرض فقط: لا يغيّر أي كمية. التسوية والاستلام والبيع تأتي في مهام لاحقة.",
  tabBalances: "الأرصدة",
  tabMovements: "الحركات",
  search: "ابحث بالاسم أو رمز المنتج أو الباركود",
  // balances
  colName: "اسم المنتج",
  colSku: "رمز المنتج",
  colUnit: "الوحدة",
  colQuantity: "الكمية",
  colMin: "الحد الأدنى",
  colBatches: "الدفعات",
  colLevel: "المستوى",
  colStatus: "حالة المنتج",
  levels: { all: "الكل", out: "نفد", low: "منخفض", ok: "طبيعي", over: "زائد" } as Record<string, string>,
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
  loading: "جارٍ تحميل المخزون…",
  failed: "تعذّر عرض المخزون. لم يتغيّر أي شيء في بياناتك.",
  forbidden: "ليست لديك صلاحية عرض المخزون.",
  retry: "إعادة المحاولة",
  empty: "لا توجد منتجات بعد.",
  noMatch: "لا يوجد منتج يطابق البحث.",
  more: "عرض المزيد",
  // one product
  detailTitle: "دفعات المنتج",
  detailLoading: "جارٍ فتح المنتج…",
  detailFailed: "تعذّر فتح المنتج. لم يتغيّر أي شيء في بياناتك.",
  colBatchNo: "رقم الدفعة",
  colExpiry: "تاريخ الانتهاء",
  colLocation: "الموقع",
  noLocation: "بدون موقع",
  expiredTag: "منتهية",
  validTag: "سارية",
  total: "الإجمالي",
  expiredQuantity: "كمية منتهية الصلاحية (لا تُباع)",
  noBatches: "لا توجد كمية في أي دفعة.",
  showMovements: "عرض حركات هذا المنتج",
  close: "إغلاق",
  // movements
  colTime: "الوقت",
  colProduct: "المنتج",
  colBatch: "الدفعة",
  colType: "النوع",
  colMoved: "الكمية المتحركة",
  colReason: "السبب",
  allTypes: "كل الأنواع",
  allProducts: "كل المنتجات",
  oneProduct: "حركات منتج واحد",
  movementTypes: {
    sale: "بيع", purchase_receive: "استلام شراء", return_in: "مرتجع بيع (دخول)", return_out: "مرتجع شراء (خروج)",
    adjustment: "تسوية", expiry_writeoff: "إعدام منتهٍ", transfer: "تحويل",
  } as Record<string, string>,
  movementsLoading: "جارٍ تحميل الحركات…",
  movementsFailed: "تعذّر عرض الحركات. لم يتغيّر أي شيء في بياناتك.",
  movementsEmpty: "لا توجد حركات بعد.",
  movementsNoMatch: "لا توجد حركات بهذا الاختيار.",
  errors: {
    type_invalid: "نوع الحركة غير معروف.",
    quantity_invalid: "الكمية يجب أن تكون عدداً صحيحاً غير صفر وباتجاه يناسب نوع الحركة.",
    reason_required: "اكتب سبب الحركة (حتى 200 حرف).",
    reference_invalid: "مرجع الحركة غير صالح.",
    filter_invalid: "خيار العرض غير صالح.",
    product_not_found: "المنتج غير موجود.",
    batch_not_found: "الدفعة غير موجودة.",
    batch_mismatch: "هذه الدفعة ليست لهذا المنتج.",
    batch_expired: "الدفعة منتهية الصلاحية ولا يجوز بيعها.",
    location_not_found: "الموقع غير موجود.",
    insufficient_stock: "الكمية المتاحة في الدفعة لا تكفي.",
    not_found: "المنتج غير موجود.",
    conflict: "تغيّر الرصيد منذ قراءته. أعد المحاولة، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية عرض المخزون.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Stock",
  note: "The balance of every product and its movements, in the product's base unit. This section only shows: it changes no quantity. Adjusting, receiving and selling come in later tasks.",
  tabBalances: "Balances",
  tabMovements: "Movements",
  search: "Search by name, product code or barcode",
  colName: "Product name",
  colSku: "Product code",
  colUnit: "Unit",
  colQuantity: "Quantity",
  colMin: "Minimum",
  colBatches: "Batches",
  colLevel: "Level",
  colStatus: "Product status",
  levels: { all: "All", out: "Out of stock", low: "Low", ok: "Normal", over: "Over" },
  statuses: { active: "Active", inactive: "Inactive" },
  loading: "Loading stock…",
  failed: "The stock could not be shown. Nothing in your data was changed.",
  forbidden: "You are not allowed to view stock.",
  retry: "Try again",
  empty: "No products yet.",
  noMatch: "No product matches the search.",
  more: "Show more",
  detailTitle: "Batches of the product",
  detailLoading: "Opening the product…",
  detailFailed: "The product could not be opened. Nothing in your data was changed.",
  colBatchNo: "Batch number",
  colExpiry: "Expiry date",
  colLocation: "Location",
  noLocation: "No location",
  expiredTag: "Expired",
  validTag: "Valid",
  total: "Total",
  expiredQuantity: "Expired quantity (not sold)",
  noBatches: "No quantity in any batch.",
  showMovements: "Show the movements of this product",
  close: "Close",
  colTime: "Time",
  colProduct: "Product",
  colBatch: "Batch",
  colType: "Type",
  colMoved: "Quantity moved",
  colReason: "Reason",
  allTypes: "All types",
  allProducts: "All products",
  oneProduct: "Movements of one product",
  movementTypes: {
    sale: "Sale", purchase_receive: "Purchase receipt", return_in: "Sale return (in)", return_out: "Purchase return (out)",
    adjustment: "Adjustment", expiry_writeoff: "Expiry write-off", transfer: "Transfer",
  },
  movementsLoading: "Loading movements…",
  movementsFailed: "The movements could not be shown. Nothing in your data was changed.",
  movementsEmpty: "No movements yet.",
  movementsNoMatch: "No movements for this choice.",
  errors: {
    type_invalid: "The movement type is not known.",
    quantity_invalid: "The quantity must be a whole number, not zero, in the direction that fits the movement type.",
    reason_required: "Write the reason of the movement (up to 200 characters).",
    reference_invalid: "The movement reference is not valid.",
    filter_invalid: "The view choice is not valid.",
    product_not_found: "The product was not found.",
    batch_not_found: "The batch was not found.",
    batch_mismatch: "This batch does not belong to this product.",
    batch_expired: "The batch is expired and must not be sold.",
    location_not_found: "The location was not found.",
    insufficient_stock: "The quantity available in the batch is not enough.",
    not_found: "The product was not found.",
    conflict: "The balance changed since it was read. Try again. Nothing was saved.",
    forbidden: "You are not allowed to view stock.",
    failed: "The operation could not be done. Nothing was changed.",
  },
};

export type StockWords = typeof AR;

export function stockWords(language: AppLanguage): StockWords {
  return language === "en" ? EN : AR;
}

/** The name of a movement type; a type that is not known is shown as it is (never hidden). */
export function movementTypeLabel(type: string, language: AppLanguage): string {
  return stockWords(language).movementTypes[type] ?? type;
}

/** `2026-06-15 09:07` on the device clock, digits 0-9. Not a valid time: an empty text (the list then says it is missing). */
export function movementTimeText(milliseconds: number): string {
  if (typeof milliseconds !== "number" || !Number.isFinite(milliseconds)) return "";
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) return "";
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}
