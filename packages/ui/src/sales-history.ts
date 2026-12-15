// Task 4.24.3. Bilingual words and pure display helpers for the sales-history list and sale detail.
// This module has no storage, permissions, clock, navigation, React components or sale business rules.
// @sis/core remains authoritative for all data and calculations. In particular, `no_records` is NOT
// translated as "on account": legacy sales and full on-account sales cannot be distinguished from rows alone.
import { formatCashAmount } from "./cash-drawer.ts";
import type { AppLanguage } from "./rtl.ts";

export const SALES_HISTORY_STATUS_FILTERS = ["all", "draft", "completed", "void"] as const;
export type SalesHistoryStatusFilter = (typeof SALES_HISTORY_STATUS_FILTERS)[number];
export type SalesHistoryStatus = Exclude<SalesHistoryStatusFilter, "all">;
export type SalesHistoryPaymentStatus = "paid" | "partial" | "no_records";
export type SaleDetailPaymentMethod = "cash" | "card" | "bank_transfer" | "wallet" | "other";
export type SaleDetailPaymentDirection = "in" | "out";
export type SaleDetailPaymentState = "posted" | "void";

const AR = {
  title: "سجل المبيعات",
  detailTitle: "تفاصيل فاتورة البيع",
  search: "ابحث برقم الفاتورة أو اسم العميل أو البائع",
  searchHint: "اكتب كلمة البحث",
  filters: "تصفية النتائج",
  filterAll: "الكل",
  invoiceNo: "رقم الفاتورة",
  businessDate: "تاريخ البيع",
  customer: "العميل",
  seller: "البائع",
  status: "حالة البيع",
  paymentStatus: "حالة السداد المسجلة",
  subtotal: "إجمالي المنتجات",
  discount: "الخصم",
  tax: "الضريبة",
  total: "الإجمالي النهائي قبل المرتجعات",
  returnedAmount: "إجمالي المرتجعات المكتملة",
  paidAmount: "صافي المبلغ المحتفظ به بعد الاستردادات",
  remainingAmount: "الفرق المتبقي من إجمالي الفاتورة",
  lineCount: "عدد الأصناف",
  version: "إصدار السجل",
  linesTitle: "أصناف الفاتورة",
  lineNo: "رقم السطر",
  product: "المنتج",
  unit: "الوحدة المباعة",
  baseUnit: "الوحدة الأساسية",
  unitQuantity: "العدد بالوحدة المختارة",
  unitFactor: "معامل التحويل",
  baseQuantity: "الكمية بالوحدة الأساسية",
  unitPrice: "سعر الوحدة",
  lineDiscount: "خصم السطر",
  lineTax: "ضريبة السطر",
  lineTotal: "إجمالي السطر المحفوظ",
  paymentsTitle: "دفعات الفاتورة المسجلة",
  method: "طريقة الدفع",
  direction: "اتجاه الحركة",
  amount: "المبلغ المسجل",
  paymentState: "حالة حركة الدفع",
  createdAt: "وقت التسجيل",
  shift: "الوردية",
  incoming: "واردة للصيدلية",
  outgoing: "صادرة من الصيدلية",
  posted: "مرحّلة",
  voidPayment: "ملغاة",
  statuses: {
    all: "الكل",
    draft: "مسودة",
    completed: "مكتملة",
    void: "ملغاة",
  } as Record<SalesHistoryStatusFilter, string>,
  paymentStatuses: {
    paid: "مدفوع بالكامل وفق سجلات الدفعات",
    partial: "مدفوع جزئياً وفق سجلات الدفعات",
    no_records: "لا توجد سجلات دفعات مرتبطة",
  } as Record<SalesHistoryPaymentStatus, string>,
  methods: {
    cash: "نقداً",
    card: "بطاقة",
    bank_transfer: "تحويل بنكي",
    wallet: "محفظة إلكترونية",
    other: "أخرى",
  } as Record<SaleDetailPaymentMethod, string>,
  errors: {
    filter_invalid: "خيارات البحث أو التصفية غير صالحة.",
    invalid_id: "معرّف الفاتورة غير صالح.",
    forbidden: "ليست لديك صلاحية عرض هذه المبيعات.",
    not_found: "الفاتورة غير موجودة أو لا تملك صلاحية عرضها.",
    failed: "تعذّر تحميل سجل المبيعات. لم تتغير بياناتك.",
  },
  loading: "جارٍ تحميل سجل المبيعات…",
  loadingDetail: "جارٍ تحميل تفاصيل الفاتورة…",
  empty: "لا توجد مبيعات مسجلة بعد.",
  noMatch: "لا توجد فاتورة تطابق البحث أو التصفية.",
  noLines: "لا توجد أصناف مسجلة لهذه الفاتورة.",
  noPayments: "لا توجد سجلات دفعات محفوظة لهذه الفاتورة.",
  hiddenValue: "غير متاح",
  retry: "إعادة المحاولة",
  refresh: "تحديث",
  back: "رجوع",
  more: "عرض المزيد",
};

const EN: typeof AR = {
  title: "Sales history",
  detailTitle: "Sale invoice details",
  search: "Search by invoice number, customer or seller",
  searchHint: "Enter a search term",
  filters: "Filter results",
  filterAll: "All",
  invoiceNo: "Invoice number",
  businessDate: "Sale date",
  customer: "Customer",
  seller: "Seller",
  status: "Sale status",
  paymentStatus: "Recorded payment status",
  subtotal: "Products total",
  discount: "Discount",
  tax: "Tax",
  total: "Original final total",
  returnedAmount: "Completed returns total",
  paidAmount: "Net amount retained after refunds",
  remainingAmount: "Difference remaining from invoice total",
  lineCount: "Number of items",
  version: "Record version",
  linesTitle: "Invoice items",
  lineNo: "Line number",
  product: "Product",
  unit: "Sold unit",
  baseUnit: "Base unit",
  unitQuantity: "Quantity in selected unit",
  unitFactor: "Conversion factor",
  baseQuantity: "Quantity in base units",
  unitPrice: "Unit price",
  lineDiscount: "Line discount",
  lineTax: "Line tax",
  lineTotal: "Saved line total",
  paymentsTitle: "Recorded invoice payments",
  method: "Payment method",
  direction: "Movement direction",
  amount: "Recorded amount",
  paymentState: "Payment movement status",
  createdAt: "Recorded at",
  shift: "Shift",
  incoming: "Incoming to pharmacy",
  outgoing: "Outgoing from pharmacy",
  posted: "Posted",
  voidPayment: "Voided",
  statuses: {
    all: "All",
    draft: "Draft",
    completed: "Completed",
    void: "Voided",
  },
  paymentStatuses: {
    paid: "Fully paid according to payment records",
    partial: "Partially paid according to payment records",
    no_records: "No linked payment records",
  },
  methods: {
    cash: "Cash",
    card: "Card",
    bank_transfer: "Bank transfer",
    wallet: "E-wallet",
    other: "Other",
  },
  errors: {
    filter_invalid: "The search or filter options are not valid.",
    invalid_id: "The invoice identifier is not valid.",
    forbidden: "You do not have permission to view these sales.",
    not_found: "The invoice was not found or you are not allowed to view it.",
    failed: "Sales history could not be loaded. Your data was not changed.",
  },
  loading: "Loading sales history…",
  loadingDetail: "Loading invoice details…",
  empty: "No sales have been recorded yet.",
  noMatch: "No invoice matches this search or filter.",
  noLines: "No items are recorded for this invoice.",
  noPayments: "No payment records are saved for this invoice.",
  hiddenValue: "Unavailable",
  retry: "Try again",
  refresh: "Refresh",
  back: "Back",
  more: "Show more",
};

export type SalesHistoryWords = typeof AR;

/** Returns the fixed UI words. Arabic is the safe default. */
export function salesHistoryWords(language: AppLanguage): SalesHistoryWords {
  return language === "en" ? EN : AR;
}

function ownLabel(labels: object, value: string): string {
  if (!Object.hasOwn(labels, value)) return "";
  return (labels as Record<string, string>)[value] ?? "";
}

export function salesHistoryStatusLabel(status: string, language: AppLanguage): string {
  return ownLabel(salesHistoryWords(language).statuses, status) || salesHistoryWords(language).hiddenValue;
}

export function salesHistoryPaymentStatusLabel(status: string, language: AppLanguage): string {
  return ownLabel(salesHistoryWords(language).paymentStatuses, status) || salesHistoryWords(language).hiddenValue;
}

export function saleDetailPaymentMethodLabel(method: string, language: AppLanguage): string {
  return ownLabel(salesHistoryWords(language).methods, method) || salesHistoryWords(language).hiddenValue;
}

export function saleDetailPaymentDirectionLabel(direction: string, language: AppLanguage): string {
  const words = salesHistoryWords(language);
  if (direction === "in") return words.incoming;
  if (direction === "out") return words.outgoing;
  return words.hiddenValue;
}

export function saleDetailPaymentStateLabel(status: string, language: AppLanguage): string {
  const words = salesHistoryWords(language);
  if (status === "posted") return words.posted;
  if (status === "void") return words.voidPayment;
  return words.hiddenValue;
}

export interface SalesHistorySummaryLike {
  readonly invoiceNo: string;
  readonly businessDate: string;
  readonly customerName: string | null;
  readonly sellerName: string;
  readonly subtotal: number;
  readonly discount: number;
  readonly tax: number;
  readonly total: number;
  readonly status: string;
  readonly lineCount: number;
  readonly paidAmount: number;
  readonly remainingAmount: number;
  readonly returnedAmount?: number;
  readonly paymentStatus: string;
  readonly version: number;
}

export interface SalesHistoryDisplayRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

/** Builds display rows only from the read model. It never recalculates totals or infers debt/account state. */
export function salesHistorySummaryRows(sale: SalesHistorySummaryLike, language: AppLanguage): SalesHistoryDisplayRow[] {
  const words = salesHistoryWords(language);
  const rows: SalesHistoryDisplayRow[] = [
    { key: "invoiceNo", label: words.invoiceNo, value: sale.invoiceNo },
    { key: "businessDate", label: words.businessDate, value: sale.businessDate },
  ];
  if (sale.customerName !== null) rows.push({ key: "customer", label: words.customer, value: sale.customerName });
  if (sale.sellerName !== "") rows.push({ key: "seller", label: words.seller, value: sale.sellerName });
  rows.push(
    { key: "status", label: words.status, value: salesHistoryStatusLabel(sale.status, language) },
    { key: "subtotal", label: words.subtotal, value: formatCashAmount(sale.subtotal) },
  );
  if (sale.discount !== 0) rows.push({ key: "discount", label: words.discount, value: formatCashAmount(sale.discount) });
  if (sale.tax !== 0) rows.push({ key: "tax", label: words.tax, value: formatCashAmount(sale.tax) });
  rows.push(
    { key: "total", label: words.total, value: formatCashAmount(sale.total) },
    ...(sale.returnedAmount !== undefined && sale.returnedAmount > 0
      ? [{ key: "returnedAmount", label: words.returnedAmount, value: formatCashAmount(sale.returnedAmount) }]
      : []),
    { key: "paidAmount", label: words.paidAmount, value: formatCashAmount(sale.paidAmount) },
    { key: "remainingAmount", label: words.remainingAmount, value: formatCashAmount(sale.remainingAmount) },
    { key: "paymentStatus", label: words.paymentStatus, value: salesHistoryPaymentStatusLabel(sale.paymentStatus, language) },
    { key: "lineCount", label: words.lineCount, value: String(sale.lineCount) },
    { key: "version", label: words.version, value: String(sale.version) },
  );
  return rows;
}

export interface SaleDetailPaymentLike {
  readonly method: string;
  readonly direction: string;
  readonly amount: number;
  readonly status: string;
}

/** Display rows for one stored payment. Values are read from the detail model, never reconstructed. */
export function saleDetailPaymentRows(payment: SaleDetailPaymentLike, language: AppLanguage): SalesHistoryDisplayRow[] {
  const words = salesHistoryWords(language);
  return [
    { key: "method", label: words.method, value: saleDetailPaymentMethodLabel(payment.method, language) },
    { key: "direction", label: words.direction, value: saleDetailPaymentDirectionLabel(payment.direction, language) },
    { key: "amount", label: words.amount, value: formatCashAmount(payment.amount) },
    { key: "status", label: words.paymentState, value: saleDetailPaymentStateLabel(payment.status, language) },
  ];
}
