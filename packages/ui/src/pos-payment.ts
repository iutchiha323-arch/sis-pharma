// Task 4.23.3. Words and small, PURE decisions for the payment dialog of the POS screen.
// This file does not draw the dialog, call the core, save anything or decide whether a sale is allowed on account.
// The core's planSalePayment/createSale remain the final authority (4.23.1 and 4.23.2); the dialog itself is 4.23.4.
import { formatCashAmount } from "./cash-drawer.ts";
import type { AppLanguage } from "./rtl.ts";

/** Must stay in the same order as SALE_PAYMENT_METHODS of @sis/core (a test compares the two). */
export const POS_PAYMENT_METHODS = ["cash", "card", "bank_transfer", "wallet", "other"] as const;
export type PosPaymentMethod = (typeof POS_PAYMENT_METHODS)[number];
/** Must stay equal to SALE_PAYMENTS_MAX of @sis/core (a test compares the two). */
export const POS_PAYMENT_LINES_MAX = 10;
/** Must stay equal to SALE_PAYMENT_MAX of @sis/core (a test compares the two). */
export const POS_PAYMENT_AMOUNT_MAX = 200_000_000_000_000;

export function isPosPaymentMethod(value: unknown): value is PosPaymentMethod {
  return typeof value === "string" && (POS_PAYMENT_METHODS as readonly string[]).includes(value);
}

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;

export type PosPaymentAmountErrorCode = "empty" | "not_whole" | "zero" | "negative" | "too_large";
export type PosPaymentAmountResult =
  | { readonly ok: true; readonly value: number }
  | { readonly ok: false; readonly code: PosPaymentAmountErrorCode };

/** Reads whole money amounts, including Arabic/Persian digits and well-placed thousands separators. It never rounds a fraction or guesses an amount. */
export function parsePosPaymentAmount(input: unknown): PosPaymentAmountResult {
  if (typeof input !== "string") return { ok: false, code: "empty" };
  const cleaned = input
    .normalize("NFKC")
    .replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\s/gu, "")
    .replace(/^\+/, "");
  if (cleaned === "") return { ok: false, code: "empty" };
  if (/^[-\u2212\u2010-\u2015]/u.test(cleaned)) return { ok: false, code: "negative" };
  // A thousands separator is accepted ONLY between groups of exactly three digits (1,000 / 12,345,678). Anything else, such as "1,5" typed as a
  // decimal comma or "1,2,3", is refused: it must never be read as a different amount.
  const grouped = /^\d{1,3}(?:[,\u060c\u066c]\d{3})+$/u.test(cleaned);
  const digits = grouped ? cleaned.replace(/[,\u060c\u066c]/gu, "") : cleaned;
  if (!/^\d+$/.test(digits)) return { ok: false, code: "not_whole" };
  const value = Number(digits);
  if (!Number.isSafeInteger(value) || value > POS_PAYMENT_AMOUNT_MAX) return { ok: false, code: "too_large" };
  if (value === 0) return { ok: false, code: "zero" };
  return { ok: true, value };
}

export interface PosPaymentDraftLine {
  readonly method: string;
  readonly amountText: string;
}
export interface PosPaymentInputLine {
  readonly method: PosPaymentMethod;
  readonly amount: number;
}
export type PosPaymentDraftErrorCode =
  | "lines_invalid" | "too_many_payments" | "line_invalid" | "method_invalid" | PosPaymentAmountErrorCode;
export type PosPaymentDraftResult =
  | { readonly ok: true; readonly payments: PosPaymentInputLine[] }
  | { readonly ok: false; readonly code: PosPaymentDraftErrorCode; readonly line: number | undefined };

/** Converts dialog drafts to the exact input shape expected by createSale. An empty list is valid for a customer sale on account. */
export function posPaymentInputFromDrafts(drafts: unknown): PosPaymentDraftResult {
  if (!Array.isArray(drafts)) return { ok: false, code: "lines_invalid", line: undefined };
  if (drafts.length > POS_PAYMENT_LINES_MAX) return { ok: false, code: "too_many_payments", line: undefined };
  const payments: PosPaymentInputLine[] = [];
  for (const [index, raw] of drafts.entries()) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { ok: false, code: "line_invalid", line: index };
    const line = raw as Record<string, unknown>;
    const method = line["method"];
    if (!isPosPaymentMethod(method)) return { ok: false, code: "method_invalid", line: index };
    const amount = parsePosPaymentAmount(line["amountText"]);
    if (!amount.ok) return { ok: false, code: amount.code, line: index };
    payments.push({ method, amount: amount.value });
  }
  return { ok: true, payments };
}

const AR = {
  title: "إتمام دفع الفاتورة",
  total: "إجمالي الفاتورة",
  method: "طريقة الدفع",
  amount: "المبلغ",
  cash: "نقداً",
  card: "بطاقة",
  bankTransfer: "تحويل بنكي",
  wallet: "محفظة إلكترونية",
  other: "أخرى",
  addPayment: "إضافة دفعة",
  removePayment: "إزالة الدفعة",
  amountHint: "أدخل مبلغاً صحيحاً موجباً دون كسور.",
  tendered: "إجمالي المبلغ المستلم",
  paid: "المبلغ الذي تم دفعه",
  change: "الباقي النقدي للعميل",
  remaining: "المتبقي على العميل",
  statusPaid: "مدفوع بالكامل",
  statusPartial: "مدفوع جزئياً",
  statusOnAccount: "على الحساب",
  accountHint: "يمكن ترك كامل المبلغ أو جزء منه على حساب العميل المختار.",
  customer: "العميل (اختياري)",
  noCustomer: "لم يتم اختيار عميل.",
  clearCustomer: "إلغاء اختيار العميل",
  accountSale: "حفظ على حساب العميل",
  confirm: "تأكيد الدفع وحفظ البيع",
  cancel: "إلغاء",
  errors: {
    empty: "أدخل مبلغ الدفع.",
    not_whole: "أدخل مبلغاً صحيحاً دون كسور.",
    zero: "يجب أن يكون مبلغ الدفعة أكبر من صفر.",
    negative: "أدخل مبلغاً موجباً؛ لا يمكن إدخال مبلغ سالب.",
    too_large: "المبلغ أكبر من الحد المسموح.",
    lines_invalid: "قائمة الدفعات غير صالحة.",
    too_many_payments: "لا يمكن إدخال أكثر من 10 دفعات.",
    line_invalid: "بيانات إحدى الدفعات غير صالحة.",
    method_invalid: "اختر طريقة دفع صحيحة.",
    payment_invalid: "بيانات الدفع غير صالحة. راجع المبالغ وطرق الدفع.",
    payments_invalid: "قائمة الدفعات غير صالحة.",
    amount_invalid: "أدخل مبلغاً صحيحاً موجباً دون كسور.",
    amount_too_large: "المبلغ أكبر من الحد المسموح.",
    total_invalid: "إجمالي الفاتورة غير صالح. راجع السلة.",
    payment_required: "أدخل دفعة، أو اختر عميلاً للبيع على الحساب.",
    underpaid: "المبلغ المدفوع أقل من الإجمالي. أكمل الدفع أو اختر عميلاً للبيع على الحساب.",
    change_not_cash: "يجب أن يكون المبلغ الزائد مغطى بالنقد؛ لا يمكن إرجاع باقي البطاقة أو التحويل نقداً.",
    failed: "تعذّر تأكيد إتمام الدفع. تحقّق من حالة البيع قبل إعادة المحاولة.",
  },
};

const EN = {
  title: "Complete sale payment",
  total: "Invoice total",
  method: "Payment method",
  amount: "Amount",
  cash: "Cash",
  card: "Card",
  bankTransfer: "Bank transfer",
  wallet: "E-wallet",
  other: "Other",
  addPayment: "Add payment",
  removePayment: "Remove payment",
  amountHint: "Enter a positive whole amount, with no fractions.",
  tendered: "Total received",
  paid: "Amount paid",
  change: "Cash change for the customer",
  remaining: "Remaining customer balance",
  statusPaid: "Paid in full",
  statusPartial: "Partially paid",
  statusOnAccount: "On account",
  accountHint: "Some or all of the total can remain on the selected customer's account.",
  customer: "Customer (optional)",
  noCustomer: "No customer selected.",
  clearCustomer: "Clear customer selection",
  accountSale: "Save to customer account",
  confirm: "Confirm payment and save sale",
  cancel: "Cancel",
  errors: {
    empty: "Enter a payment amount.",
    not_whole: "Enter a whole amount with no fractions.",
    zero: "A payment amount must be greater than zero.",
    negative: "Enter a positive amount; negative amounts are not allowed.",
    too_large: "The amount is above the allowed limit.",
    lines_invalid: "The payment list is not valid.",
    too_many_payments: "No more than 10 payment lines can be entered.",
    line_invalid: "One payment line is not valid.",
    method_invalid: "Choose a valid payment method.",
    payment_invalid: "The payment details are not valid. Check the amounts and methods.",
    payments_invalid: "The payment list is not valid.",
    amount_invalid: "Enter a positive whole amount, with no fractions.",
    amount_too_large: "The amount is above the allowed limit.",
    total_invalid: "The invoice total is not valid. Check the cart.",
    payment_required: "Enter a payment, or choose a customer for an account sale.",
    underpaid: "The amount paid is less than the total. Complete the payment, or choose a customer for an account sale.",
    change_not_cash: "The overpayment must be covered by cash; change cannot be returned from a card or transfer.",
    failed: "Payment could not be confirmed. Check the sale status before trying again.",
  },
};

export type PosPaymentWords = typeof AR;
export function posPaymentWords(language: AppLanguage): PosPaymentWords {
  return language === "en" ? EN : AR;
}

/** The label of a known method. Unknown values are returned as text rather than silently renamed. */
export function posPaymentMethodLabel(method: string, language: AppLanguage): string {
  const words = posPaymentWords(language);
  switch (method) {
    case "cash": return words.cash;
    case "card": return words.card;
    case "bank_transfer": return words.bankTransfer;
    case "wallet": return words.wallet;
    case "other": return words.other;
    default: return method;
  }
}

export type PosPaymentStatus = "paid" | "partial" | "on_account";
export function posPaymentStatusLabel(status: string, language: AppLanguage): string {
  const words = posPaymentWords(language);
  switch (status) {
    case "paid": return words.statusPaid;
    case "partial": return words.statusPartial;
    case "on_account": return words.statusOnAccount;
    default: return status;
  }
}

/** A message is chosen by code only. Exception text and typed amounts are never shown. */
export function posPaymentErrorMessage(code: string | undefined, language: AppLanguage): string {
  const errors = posPaymentWords(language).errors;
  const known = code !== undefined && Object.prototype.hasOwnProperty.call(errors, code) ? errors[code as keyof typeof errors] : undefined;
  return known ?? errors.failed;
}

export type PosPaymentErrorField = "amount" | "method" | "payments";
export function posPaymentErrorField(code: string | undefined): PosPaymentErrorField | null {
  switch (code) {
    case "empty": case "not_whole": case "zero": case "negative": case "too_large": case "amount_invalid": case "amount_too_large": return "amount";
    case "method_invalid": return "method";
    case "lines_invalid": case "too_many_payments": case "line_invalid": case "payments_invalid": case "payment_invalid": return "payments";
    default: return null;
  }
}

export interface PosPaymentSummaryPlan {
  readonly tendered: number;
  readonly paid: number;
  readonly change: number;
  readonly remaining: number;
  readonly status: PosPaymentStatus;
}
export interface PosPaymentSummaryRow {
  readonly key: "tendered" | "paid" | "change" | "remaining";
  readonly label: string;
  readonly value: string;
}
export interface PosPaymentSummary {
  readonly statusLabel: string;
  readonly rows: PosPaymentSummaryRow[];
}

/** Formats the result decided by the core. It does not recalculate payment, change or the remaining balance. */
export function posPaymentSummary(plan: unknown, language: AppLanguage): PosPaymentSummary | null {
  if (typeof plan !== "object" || plan === null) return null;
  const value = plan as Record<string, unknown>;
  const amounts = [value["tendered"], value["paid"], value["change"], value["remaining"]];
  if (!amounts.every((amount) => typeof amount === "number" && Number.isSafeInteger(amount) && amount >= 0)) return null;
  const status = value["status"];
  if (status !== "paid" && status !== "partial" && status !== "on_account") return null;
  const words = posPaymentWords(language);
  const [tendered, paid, change, remaining] = amounts as number[];
  const rows: PosPaymentSummaryRow[] = [
    { key: "tendered", label: words.tendered, value: formatCashAmount(tendered as number) },
    { key: "paid", label: words.paid, value: formatCashAmount(paid as number) },
  ];
  if ((change as number) > 0) rows.push({ key: "change", label: words.change, value: formatCashAmount(change as number) });
  if ((remaining as number) > 0) rows.push({ key: "remaining", label: words.remaining, value: formatCashAmount(remaining as number) });
  return { statusLabel: posPaymentStatusLabel(status, language), rows };
}
