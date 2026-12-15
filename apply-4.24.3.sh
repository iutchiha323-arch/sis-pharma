#!/usr/bin/env bash
# SIS PHARMA — task 4.24.3 only: bilingual sales-history words and pure display helpers.
# Foreground-only execution, exact-file installation, focused tests, no schema/SPEC changes.
set -Eeuo pipefail
umask 077

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "ERROR: شغّل السكربت من داخل مستودع Git الخاص بـ SIS PHARMA."
  exit 1
}
cd "$ROOT"
SCRIPT_PATH="$(realpath "${BASH_SOURCE[0]}")"
# The script may be saved under ANY name (apply-4.24.3.sh, apply-4_24_3.sh, ...) and may sit in the repo root: it is ignored by the clean-tree checks.
SELF_REL=""
case "$SCRIPT_PATH" in "$ROOT"/*) SELF_REL="${SCRIPT_PATH#"$ROOT"/}" ;; esac
LOG="/tmp/sis-pharma-4.24.3-$(date +%Y%m%d-%H%M%S).log"
STAGE="$(mktemp -d /tmp/sis-pharma-4.24.3.XXXXXX)"
PENDING_TMP=""
SPEC_HASH="$(sha256sum docs/SPEC.md | awk '{print $1}')"

finish() {
  code=$?
  if [[ $code -eq 0 ]]; then
    echo "SUCCESS: اكتملت 4.24.3 وحُفظت التغييرات بـ commit."
  else
    echo "STOPPED: لم تكتمل 4.24.3. راجع السجل: $LOG"
  fi
  echo "سجل التنفيذ: $LOG"
  [[ -z "$PENDING_TMP" ]] || rm -f -- "$PENDING_TMP"
  rm -rf "$STAGE"
  exit "$code"
}
trap finish EXIT

run() {
  echo
  printf '+ '
  printf '%q ' "$@"
  echo
  timeout --signal=INT --kill-after=15s 180s "$@" 2>&1 | tee -a "$LOG"
}

for required in package.json pnpm-lock.yaml docs/SPEC.md docs/ARCHITECTURE.md packages/ui/src/index.ts packages/ui/test packages/core/src/sales-history.ts packages/core/src/sales-detail.ts; do
  [[ -e "$required" ]] || { echo "ERROR: الملف أو المسار المطلوب غير موجود: $required"; exit 1; }
done

grep -q '^### 4\.24\.1 — sales history query (CORE READ MODEL ONLY)$' docs/ARCHITECTURE.md || {
  echo "ERROR: لم يتم تسجيل 4.24.1 في docs/ARCHITECTURE.md. أكملها أولاً."
  exit 1
}
grep -q '^### 4\.24\.2 — individual sale detail (CORE READ MODEL ONLY)$' docs/ARCHITECTURE.md || {
  echo "ERROR: لم يتم تسجيل 4.24.2 في docs/ARCHITECTURE.md. أكملها أولاً."
  exit 1
}
grep -Fqx 'export * from "./sales-history.ts";' packages/core/src/index.ts || {
  echo "ERROR: تصدير @sis/core للمهمة 4.24.1 غير موجود."
  exit 1
}
grep -Fqx 'export * from "./sales-detail.ts";' packages/core/src/index.ts || {
  echo "ERROR: تصدير @sis/core للمهمة 4.24.2 غير موجود."
  exit 1
}
node -e 'const p=require("./package.json"); if(p.name!=="sis-pharma" || !String(p.packageManager||"").startsWith("pnpm@")) process.exit(1)' || {
  echo "ERROR: جذر المستودع أو مدير الحزم لا يطابق SIS PHARMA / pnpm."
  exit 1
}
command -v node >/dev/null || { echo "ERROR: Node.js غير موجود."; exit 1; }
node -e 'if(Number(process.versions.node.split(".")[0])<22) process.exit(1)' || {
  echo "ERROR: يلزم Node.js 22 أو أحدث للاختبارات."
  exit 1
}
command -v timeout >/dev/null || { echo "ERROR: أمر timeout غير متاح؛ أوقفنا التنفيذ لحماية الطرفية."; exit 1; }
if command -v pnpm >/dev/null 2>&1; then
  PNPM_MODE="direct"
elif command -v corepack >/dev/null 2>&1; then
  PNPM_MODE="corepack"
else
  echo "ERROR: pnpm/Corepack غير متاح. لم يتم تعديل الملفات."
  exit 1
fi

# Permit only this task's own files (or these exact files from a previous interrupted run) to be dirty.
git status --porcelain --untracked-files=all > "$STAGE/git-status.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    packages/ui/src/sales-history.ts|packages/ui/src/index.ts|packages/ui/test/sales-history.test.ts|docs/ARCHITECTURE.md) ;;
    "$SELF_REL") ;;
    *) echo "ERROR: توجد تعديلات أخرى خارج 4.24.3: $path"; echo "احفظها في commit أو أزلها قبل تشغيل السكربت."; exit 1 ;;
  esac
done < "$STAGE/git-status.txt"

cat > "$STAGE/sales-history.ts" <<'__SIS_SALES_HISTORY_UI_TS__'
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
  total: "الإجمالي النهائي",
  paidAmount: "المبلغ المسجل كمدفوع",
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
  total: "Final total",
  paidAmount: "Amount recorded as paid",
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
__SIS_SALES_HISTORY_UI_TS__

cat > "$STAGE/sales-history.test.ts" <<'__SIS_SALES_HISTORY_UI_TEST__'
// Task 4.24.3. Pure bilingual words and display helpers for the sales-history list/detail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SALES_HISTORY_STATUS_FILTERS,
  saleDetailPaymentDirectionLabel,
  saleDetailPaymentMethodLabel,
  saleDetailPaymentRows,
  saleDetailPaymentStateLabel,
  salesHistoryPaymentStatusLabel,
  salesHistoryStatusLabel,
  salesHistorySummaryRows,
  salesHistoryWords,
} from "../src/sales-history.ts";

const ar = salesHistoryWords("ar");
const en = salesHistoryWords("en");
const flatten = (value: unknown, prefix = ""): string[] => {
  if (typeof value === "string") return [prefix];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key));
};

const sale = (patch: Partial<Parameters<typeof salesHistorySummaryRows>[0]> = {}) => ({
  invoiceNo: "S-20261215-000001",
  businessDate: "2026-12-15",
  customerName: "عميل تجريبي",
  sellerName: "موظف تجريبي",
  subtotal: 1200,
  discount: 100,
  tax: 55,
  total: 1155,
  status: "completed",
  lineCount: 2,
  paidAmount: 1000,
  remainingAmount: 155,
  paymentStatus: "partial",
  version: 3,
  ...patch,
});

test("Arabic and English sales-history words have the same complete, non-empty shape", () => {
  assert.deepEqual(flatten(en).sort(), flatten(ar).sort());
  for (const path of flatten(ar)) {
    const value = path.split(".").reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], ar);
    assert.equal(typeof value, "string", path);
    assert.ok((value as string).trim().length > 0, path);
  }
  assert.notEqual(ar.title, en.title);
});

test("status filters and labels cover only the stored sale states", () => {
  assert.deepEqual(SALES_HISTORY_STATUS_FILTERS, ["all", "draft", "completed", "void"]);
  assert.equal(salesHistoryStatusLabel("draft", "ar"), ar.statuses.draft);
  assert.equal(salesHistoryStatusLabel("completed", "en"), en.statuses.completed);
  assert.equal(salesHistoryStatusLabel("void", "ar"), ar.statuses.void);
  assert.equal(salesHistoryStatusLabel("invented", "en"), en.hiddenValue);
});

test("payment history distinguishes paid, partial and no records without inventing on-account status", () => {
  assert.equal(salesHistoryPaymentStatusLabel("paid", "ar"), ar.paymentStatuses.paid);
  assert.equal(salesHistoryPaymentStatusLabel("partial", "en"), en.paymentStatuses.partial);
  assert.equal(salesHistoryPaymentStatusLabel("no_records", "ar"), "لا توجد سجلات دفعات مرتبطة");
  assert.doesNotMatch(salesHistoryPaymentStatusLabel("no_records", "ar"), /على الحساب/);
  assert.equal(salesHistoryPaymentStatusLabel("unknown", "en"), en.hiddenValue);
});

test("all persisted payment methods, directions and states have fixed bilingual labels", () => {
  const methods = ["cash", "card", "bank_transfer", "wallet", "other"];
  for (const method of methods) {
    assert.ok(saleDetailPaymentMethodLabel(method, "ar").length > 0);
    assert.ok(saleDetailPaymentMethodLabel(method, "en").length > 0);
  }
  assert.equal(saleDetailPaymentDirectionLabel("in", "ar"), ar.incoming);
  assert.equal(saleDetailPaymentDirectionLabel("out", "en"), en.outgoing);
  assert.equal(saleDetailPaymentStateLabel("posted", "ar"), ar.posted);
  assert.equal(saleDetailPaymentStateLabel("void", "en"), en.voidPayment);
  assert.equal(saleDetailPaymentMethodLabel("future_method", "en"), en.hiddenValue);
  assert.equal(saleDetailPaymentDirectionLabel("unknown", "ar"), ar.hiddenValue);
  assert.equal(saleDetailPaymentStateLabel("unknown", "ar"), ar.hiddenValue);
});

test("summary display rows use stored figures and omit customer/seller labels when unavailable", () => {
  const rows = salesHistorySummaryRows(sale(), "en");
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  assert.equal(value("invoiceNo"), "S-20261215-000001");
  assert.equal(value("total"), "1,155");
  assert.equal(value("paidAmount"), "1,000");
  assert.equal(value("remainingAmount"), "155");
  assert.equal(value("paymentStatus"), en.paymentStatuses.partial);
  assert.equal(value("discount"), "100");
  assert.equal(value("tax"), "55");

  const hidden = salesHistorySummaryRows(sale({ customerName: null, sellerName: "" }), "ar");
  assert.equal(hidden.some((row) => row.key === "customer"), false);
  assert.equal(hidden.some((row) => row.key === "seller"), false);
});

test("zero discount and tax are omitted; zero paid and remaining amounts stay visible", () => {
  const rows = salesHistorySummaryRows(sale({ discount: 0, tax: 0, paidAmount: 0, remainingAmount: 1155 }), "ar");
  const keys = rows.map((row) => row.key);
  assert.equal(keys.includes("discount"), false);
  assert.equal(keys.includes("tax"), false);
  assert.equal(keys.includes("paidAmount"), true);
  assert.equal(rows.find((row) => row.key === "paidAmount")?.value, "0");
});

test("payment display rows use stored payment values and fixed labels", () => {
  const rows = saleDetailPaymentRows({ method: "bank_transfer", direction: "in", amount: 750, status: "posted" }, "ar");
  assert.deepEqual(rows.map((row) => row.value), [ar.methods.bank_transfer, ar.incoming, "750", ar.posted]);
});

test("module stays pure and screen-free; core types are not shadowed by invented payment states", () => {
  const moduleText = readFileSync(new URL("../src/sales-history.ts", import.meta.url), "utf8");
  assert.doesNotMatch(moduleText, /from ["'][^./]/, "no package imports");
  assert.doesNotMatch(moduleText, /\b(?:Date|fetch|XMLHttpRequest|localStorage|Math\.random|console\.)\b/);
  assert.doesNotMatch(moduleText, /\.transaction\(|\.insert\(|\.update\(|\.delete\(/);
  assert.match(moduleText, /no_records` is NOT/);
});

// Keep status and payment codes aligned with the two completed core read models.
const historyCore = readFileSync(new URL("../../core/src/sales-history.ts", import.meta.url), "utf8");
const detailCore = readFileSync(new URL("../../core/src/sales-detail.ts", import.meta.url), "utf8");
test("display status and payment literals remain aligned with the read-model contracts", () => {
  assert.match(historyCore, /SaleHistoryStatus = "draft" \| "completed" \| "void"/);
  assert.match(historyCore, /SaleHistoryPaymentStatus = "paid" \| "partial" \| "no_records"/);
  for (const method of ["cash", "card", "bank_transfer", "wallet", "other"]) assert.match(detailCore, new RegExp(`"${method}"`));
  for (const direction of ["in", "out"]) assert.match(detailCore, new RegExp(`"${direction}"`));
  for (const status of ["posted", "void"]) assert.match(detailCore, new RegExp(`"${status}"`));
});
__SIS_SALES_HISTORY_UI_TEST__

cat > "$STAGE/architecture-section.md" <<'__SIS_4243_ARCHITECTURE__'

### 4.24.3 — sales-history words and display helpers (PURE UI SUPPORT)
- Adds `packages/ui/src/sales-history.ts` (exported from `@sis/ui`) with fixed Arabic/English words for the sales-history list and invoice detail, labels for the stored sale/payment states and payment methods, and display-row helpers that format amounts from the read models without recalculating them.
- The labels cover sale states `draft`, `completed`, `void`; payment summary states `paid`, `partial`, `no_records`; payment methods `cash`, `card`, `bank_transfer`, `wallet`, `other`; movement directions `in`/`out`; and payment-row states `posted`/`void`. Unknown values use a neutral unavailable label, never a guessed state.
- `no_records` is explicitly shown as “no linked payment records”, not “on account”: the current stored data cannot distinguish a full on-account sale from a legacy sale saved without payment input. The UI shows the `paidAmount` and `remainingAmount` exactly as supplied by the core read model; it does not calculate debt or settlement.
- Tests: `packages/ui/test/sales-history.test.ts` checks Arabic/English key parity and non-empty words, status and payment labels, summary/payment display rows, hidden optional labels, the `no_records` distinction, purity, and alignment with the core read-model code literals.
- Not done here: no React Native screen, navigation, search controls, storage call or action is added (4.24.4); final cross-platform checks remain 4.24.5. No schema, permission, core business logic or `docs/SPEC.md` change is part of this task.
__SIS_4243_ARCHITECTURE__

# Build shared files from HEAD, preserving completed 4.24.1 and 4.24.2.
git show HEAD:packages/ui/src/index.ts > "$STAGE/ui-index-base.ts"
cp "$STAGE/ui-index-base.ts" "$STAGE/ui-index.ts"
if ! grep -Fqx 'export * from "./sales-history.ts";' "$STAGE/ui-index.ts"; then
  printf '\nexport * from "./sales-history.ts";\n' >> "$STAGE/ui-index.ts"
fi
git show HEAD:docs/ARCHITECTURE.md > "$STAGE/architecture-base.md"
cp "$STAGE/architecture-base.md" "$STAGE/architecture.md"
if ! grep -q '^### 4\.24\.3 — sales-history words and display helpers (PURE UI SUPPORT)$' "$STAGE/architecture.md"; then
  cat "$STAGE/architecture-section.md" >> "$STAGE/architecture.md"
fi

install_exact() {
  src="$1"; dest="$2"
  if [[ -e "$dest" ]]; then
    cmp -s "$src" "$dest" || { echo "ERROR: تعارض في الملف $dest؛ لم نستبدل محتواه."; exit 1; }
  else
    PENDING_TMP="$(mktemp "${dest}.sis-4243.XXXXXX")"
    cp "$src" "$PENDING_TMP"
    mv "$PENDING_TMP" "$dest"
    PENDING_TMP=""
  fi
}
install_merge() {
  base="$1"; expected="$2"; dest="$3"
  if [[ -e "$dest" ]]; then
    if cmp -s "$expected" "$dest"; then return 0; fi
    cmp -s "$base" "$dest" || { echo "ERROR: تعارض في الملف $dest؛ لم نستبدل محتواه."; exit 1; }
  fi
  PENDING_TMP="$(mktemp "${dest}.sis-4243.XXXXXX")"
  cp "$expected" "$PENDING_TMP"
  mv "$PENDING_TMP" "$dest"
  PENDING_TMP=""
}

install_exact "$STAGE/sales-history.ts" packages/ui/src/sales-history.ts
install_exact "$STAGE/sales-history.test.ts" packages/ui/test/sales-history.test.ts
install_merge "$STAGE/ui-index-base.ts" "$STAGE/ui-index.ts" packages/ui/src/index.ts
install_merge "$STAGE/architecture-base.md" "$STAGE/architecture.md" docs/ARCHITECTURE.md

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || {
  echo "ERROR: اكتُشف تغيير في docs/SPEC.md؛ أوقفنا التنفيذ."
  exit 1
}
git diff --check

# Focused tests and @sis/ui typecheck, all in this terminal and with a hard timeout.
run node --experimental-strip-types --test packages/ui/test/sales-history.test.ts
if [[ "$PNPM_MODE" == "direct" ]]; then
  run pnpm --filter @sis/ui typecheck
else
  run corepack pnpm --filter @sis/ui typecheck
fi

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || {
  echo "ERROR: تغير docs/SPEC.md أثناء الفحوصات؛ لن ننفذ commit."
  exit 1
}

git status --porcelain --untracked-files=all > "$STAGE/git-status-after.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    packages/ui/src/sales-history.ts|packages/ui/src/index.ts|packages/ui/test/sales-history.test.ts|docs/ARCHITECTURE.md) ;;
    "$SELF_REL") ;;
    *) echo "ERROR: ظهر تعديل خارج نطاق المهمة أثناء الفحوصات: $path"; exit 1 ;;
  esac
done < "$STAGE/git-status-after.txt"

git add packages/ui/src/sales-history.ts packages/ui/src/index.ts packages/ui/test/sales-history.test.ts docs/ARCHITECTURE.md
git diff --cached --check
if git diff --cached --quiet; then
  echo "المهمة 4.24.3 موجودة بالفعل في HEAD؛ لم يُنشأ commit مكرر."
else
  git commit -m "feat(sales): add bilingual sales-history display helpers (4.24.3)"
fi
git status --porcelain --untracked-files=all | awk -v self="$SELF_REL" 'substr($0,4) != self { print }' > "$STAGE/git-final.txt"
[[ ! -s "$STAGE/git-final.txt" ]] || {
  echo "ERROR: بقيت تغييرات غير محفوظة بعد التنفيذ؛ راجع git status."
  exit 1
}
