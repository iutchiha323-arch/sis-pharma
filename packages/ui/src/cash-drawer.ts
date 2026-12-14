// Task 4.18.4. The words of the cash drawer screen (open a shift, deposit, withdrawal, balance, movements), Arabic and English, plus the small
// pure helpers the screen needs: how a typed amount is read, how an amount is shown, the figures of the balance card and the balance after a
// movement. Nothing here reads the database, the clock or the permissions. The core (cash-shift.ts, shift-open.ts, cash-movement.ts) decides
// every rule and checks every permission again; this only names things and turns what a person typed into a number the core can check.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "الصندوق والوردية",
  note: "كل مبلغ يُسجَّل بالعملة الأصغر كعدد صحيح. الإيداع والسحب يُحفظان حركة ثابتة بسببها واسم من نفّذها، ولا تُعدَّل ولا تُحذف. الخطأ يُصحَّح بحركة معاكسة.",
  loading: "جارٍ تحميل الصندوق…",
  failed: "تعذّر تحميل الصندوق. لم يتغيّر شيء.",
  retry: "إعادة المحاولة",
  refresh: "تحديث",
  cancel: "إلغاء",
  back: "رجوع",
  confirm: "تأكيد",
  noPermission: "ليست لديك صلاحية فتح الوردية.",
  // no open shift: open one
  noShift: "لا توجد وردية مفتوحة باسمك. افتح وردية لتبدأ العمل بالصندوق.",
  openTitle: "فتح وردية",
  openingAmount: "مبلغ الافتتاح",
  openingHint: "النقد الموجود في الصندوق الآن. اكتب 0 إن كان فارغاً.",
  register: "الصندوق",
  defaultRegister: "الصندوق الافتراضي",
  openButton: "فتح الوردية",
  confirmOpen: "ستُفتح وردية جديدة بمبلغ الافتتاح المكتوب، ولا يمكن حذفها لاحقاً. هل تريد المتابعة؟",
  openDone: "تم فتح الوردية.",
  // the open shift
  shiftTitle: "وردية مفتوحة",
  openedAt: "وقت الفتح",
  openingFigure: "مبلغ الافتتاح",
  balance: "رصيد الصندوق الحالي",
  deposits: "الإيداعات",
  withdrawals: "السحوبات",
  sales: "المبيعات النقدية",
  other: "حركات أخرى",
  noBalanceAccess: "ليست لديك صلاحية عرض رصيد الصندوق أو حركاته أو تسجيل إيداع وسحب.",
  // deposit and withdrawal
  deposit: "إيداع",
  withdrawal: "سحب",
  depositTitle: "إيداع في الصندوق",
  withdrawalTitle: "سحب من الصندوق",
  amount: "المبلغ",
  amountHint: "عدد صحيح أكبر من صفر.",
  maxWithdrawal: "أكبر مبلغ يمكن سحبه الآن",
  reason: "السبب",
  reasonHint: "مطلوب، حتى 200 حرف. يظهر في سجل الحركات.",
  review: "مراجعة",
  balanceAfter: "الرصيد بعد العملية",
  confirmDeposit: "سيُسجَّل إيداع بهذا المبلغ ولا يمكن تعديله أو حذفه لاحقاً. الخطأ يُصحَّح بحركة معاكسة. هل تريد المتابعة؟",
  confirmWithdrawal: "سيُسجَّل سحب بهذا المبلغ ولا يمكن تعديله أو حذفه لاحقاً. الخطأ يُصحَّح بحركة معاكسة. هل تريد المتابعة؟",
  depositDone: "تم تسجيل الإيداع.",
  withdrawalDone: "تم تسجيل السحب.",
  // movements
  movementsTitle: "حركات الوردية",
  movementsEmpty: "لا توجد حركات في هذه الوردية بعد.",
  movementsFailed: "تعذّر تحميل الحركات.",
  more: "عرض المزيد",
  colTime: "الوقت",
  colType: "النوع",
  colAmount: "المبلغ",
  colReason: "السبب",
  types: {
    sale: "بيع", refund: "مرتجع", purchase: "شراء", expense: "مصروف", deposit: "إيداع", withdrawal: "سحب", correction: "تصحيح",
  } as Record<string, string>,
  amountErrors: {
    empty: "اكتب المبلغ.",
    not_whole: "المبلغ يجب أن يكون عدداً صحيحاً بلا كسور.",
    zero: "المبلغ لا يمكن أن يكون صفراً.",
    negative: "اكتب المبلغ موجباً، والنوع يحدد الاتجاه.",
    too_large: "المبلغ كبير أكثر من اللازم.",
  } as Record<string, string>,
  errors: {
    amount_invalid: "المبلغ يجب أن يكون عدداً صحيحاً صالحاً.",
    amount_too_large: "المبلغ كبير أكثر من اللازم.",
    register_invalid: "تعذّر تمييز الصندوق المختار. اختره من جديد.",
    register_not_found: "الصندوق غير موجود.",
    register_inactive: "هذا الصندوق معطّل: لا يمكن فتح وردية عليه.",
    register_busy: "هذا الصندوق عليه وردية مفتوحة الآن على جهاز آخر.",
    user_has_open_shift: "لديك وردية مفتوحة بالفعل.",
    request_invalid: "تعذّر تمييز هذه العملية. أغلق النموذج وافتحه من جديد.",
    kind_invalid: "نوع العملية غير صالح.",
    reason_required: "اكتب السبب (حتى 200 حرف).",
    insufficient_cash: "المبلغ أكبر من رصيد الصندوق الحالي.",
    no_open_shift: "لا توجد وردية مفتوحة باسمك. افتح وردية أولاً.",
    duplicate_request: "سُجّلت هذه العملية من قبل ولم تُكرَّر.",
    history_invalid: "سجل حركات الصندوق فيه بيانات غير سليمة. لم يُكتب شيء. راجع مالك الصيدلية.",
    filter_invalid: "تعذّر عرض هذه الصفحة من الحركات.",
    forbidden: "ليست لديك صلاحية لهذه العملية.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Cash drawer and shift",
  note: "Every amount is a whole number in the smallest unit of the currency. A deposit or a withdrawal is saved as a permanent movement with its reason and who did it; it is never edited or deleted. A mistake is fixed by an opposite movement.",
  loading: "Loading the cash drawer…",
  failed: "The cash drawer could not be loaded. Nothing was changed.",
  retry: "Try again",
  refresh: "Refresh",
  cancel: "Cancel",
  back: "Back",
  confirm: "Confirm",
  noPermission: "You are not allowed to open a shift.",
  noShift: "You have no open shift. Open one to start working with the cash drawer.",
  openTitle: "Open a shift",
  openingAmount: "Opening amount",
  openingHint: "The cash in the drawer right now. Write 0 if it is empty.",
  register: "Cash register",
  defaultRegister: "The default cash register",
  openButton: "Open the shift",
  confirmOpen: "A new shift will be opened with the opening amount you wrote, and it cannot be deleted later. Continue?",
  openDone: "The shift was opened.",
  shiftTitle: "Open shift",
  openedAt: "Opened at",
  openingFigure: "Opening amount",
  balance: "Current drawer balance",
  deposits: "Deposits",
  withdrawals: "Withdrawals",
  sales: "Cash sales",
  other: "Other movements",
  noBalanceAccess: "You are not allowed to see the drawer balance or its movements, or to record a deposit or a withdrawal.",
  deposit: "Deposit",
  withdrawal: "Withdraw",
  depositTitle: "Deposit into the drawer",
  withdrawalTitle: "Withdraw from the drawer",
  amount: "Amount",
  amountHint: "A whole number above zero.",
  maxWithdrawal: "Largest amount that can be withdrawn now",
  reason: "Reason",
  reasonHint: "Required, up to 200 characters. Shown in the movement history.",
  review: "Review",
  balanceAfter: "Balance after the operation",
  confirmDeposit: "A deposit of this amount will be recorded and cannot be edited or deleted later. A mistake is fixed by an opposite movement. Continue?",
  confirmWithdrawal: "A withdrawal of this amount will be recorded and cannot be edited or deleted later. A mistake is fixed by an opposite movement. Continue?",
  depositDone: "The deposit was recorded.",
  withdrawalDone: "The withdrawal was recorded.",
  movementsTitle: "Shift movements",
  movementsEmpty: "This shift has no movements yet.",
  movementsFailed: "The movements could not be loaded.",
  more: "Show more",
  colTime: "Time",
  colType: "Type",
  colAmount: "Amount",
  colReason: "Reason",
  types: {
    sale: "Sale", refund: "Refund", purchase: "Purchase", expense: "Expense", deposit: "Deposit", withdrawal: "Withdrawal", correction: "Correction",
  },
  amountErrors: {
    empty: "Write the amount.",
    not_whole: "The amount must be a whole number, no fractions.",
    zero: "The amount cannot be zero.",
    negative: "Write the amount as a positive number; the kind of operation sets the direction.",
    too_large: "The amount is too large.",
  },
  errors: {
    amount_invalid: "The amount must be a valid whole number.",
    amount_too_large: "The amount is too large.",
    register_invalid: "The chosen cash register could not be told apart. Choose it again.",
    register_not_found: "The cash register was not found.",
    register_inactive: "This cash register is inactive: a shift cannot be opened on it.",
    register_busy: "This cash register has an open shift right now on another device.",
    user_has_open_shift: "You already have an open shift.",
    request_invalid: "This operation could not be told apart. Close the form and open it again.",
    kind_invalid: "The kind of operation is not valid.",
    reason_required: "Write the reason (up to 200 characters).",
    insufficient_cash: "The amount is larger than the current drawer balance.",
    no_open_shift: "You have no open shift. Open one first.",
    duplicate_request: "This operation was already recorded and was not repeated.",
    history_invalid: "The drawer history holds damaged data. Nothing was written. Ask the pharmacy owner.",
    filter_invalid: "This page of movements cannot be shown.",
    forbidden: "You are not allowed to do this.",
    failed: "The operation could not be done. Nothing was changed.",
  },
};

export type CashDrawerWords = typeof AR;

export function cashDrawerWords(language: AppLanguage): CashDrawerWords {
  return language === "en" ? EN : AR;
}

/** The name of a movement type; one that is not known is shown as it is (never hidden). */
export function cashTypeLabel(type: string, language: AppLanguage): string {
  return cashDrawerWords(language).types[type] ?? type;
}

/** The message of an error code of the core; a code that is not known gets the general one. Never the text of an exception. */
export function cashErrorMessage(code: string | undefined, language: AppLanguage): string {
  const words = cashDrawerWords(language);
  return (code === undefined ? undefined : words.errors[code]) ?? words.errors["failed"] ?? "";
}

export type CashErrorField = "amount" | "reason";

/** The field an error belongs under; null: the whole form. */
export function cashErrorField(code: string | undefined): CashErrorField | null {
  switch (code) {
    case "amount_invalid": case "amount_too_large": case "insufficient_cash": return "amount";
    case "reason_required": return "reason";
    default: return null;
  }
}

/** Same ceiling as CASH_MONEY_MAX of @sis/core (a test compares them). */
export const MONEY_TEXT_MAX = 1_000_000_000_000;

export type MoneyTextCode = "empty" | "not_whole" | "zero" | "negative" | "too_large";
export type MoneyTextResult = { readonly ok: true; readonly value: number } | { readonly ok: false; readonly code: MoneyTextCode };

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;

/**
 * Reads what a person typed as an amount of money. Arabic and Persian digits become 0-9; spaces, thousands separators (`,` `،` `٬`) and a
 * leading `+` go. A fraction is NOT rounded: it is refused. A minus sign is refused (`negative`): the kind of operation sets the direction.
 * Zero is refused unless `allowZero` (the opening amount of a shift may be zero). Never throws.
 */
export function parseMoneyText(input: unknown, options: { readonly allowZero?: boolean } = {}): MoneyTextResult {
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
  if (!Number.isSafeInteger(value) || value > MONEY_TEXT_MAX) return { ok: false, code: "too_large" };
  if (value === 0 && options.allowZero !== true) return { ok: false, code: "zero" };
  return { ok: true, value };
}

/** A whole amount with thousands separators for reading (`1234567` becomes `1,234,567`). Not a whole number: shown as it is, never guessed. */
export function formatCashAmount(value: number): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
  const sign = value < 0 ? "-" : "";
  const digits = String(Math.abs(value));
  return `${sign}${digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

export interface CashSummaryLike {
  readonly opening: number;
  /** Signed sums by type, as @sis/core gives them. */
  readonly totals: Readonly<Record<string, number>>;
  readonly balance: number;
}
export interface CashFigures {
  readonly opening: number;
  readonly deposits: number;
  /** Shown as a positive amount: the sign only says it left the drawer. */
  readonly withdrawals: number;
  readonly sales: number;
  /** Refunds, purchases, expenses and corrections together, signed. */
  readonly other: number;
  readonly balance: number;
}

/** The numbers of the balance card, taken from the summary of the core. */
export function cashFigures(summary: CashSummaryLike): CashFigures {
  const t = (type: string): number => summary.totals[type] ?? 0;
  return {
    opening: summary.opening, deposits: t("deposit"), withdrawals: Math.abs(t("withdrawal")), sales: t("sale"),
    other: t("refund") + t("purchase") + t("expense") + t("correction"), balance: summary.balance,
  };
}

/** What the drawer will hold after a movement: a deposit adds, a withdrawal takes away. Not a safe whole number: null. */
export function balanceAfterMovement(kind: "deposit" | "withdrawal", balance: number, amount: number): number | null {
  if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(amount)) return null;
  const next = kind === "deposit" ? balance + amount : balance - amount;
  return Number.isSafeInteger(next) ? next : null;
}

/** A version 4 UUID from 16 random bytes (the screen asks the device for them). The core uses it as the id of the movement row. */
export function uuidV4FromBytes(bytes: ArrayLike<number>): string {
  if (bytes.length !== 16) throw new RangeError("16 bytes are needed");
  const b = Array.from({ length: 16 }, (_, i) => (bytes[i] as number) & 0xff);
  b[6] = ((b[6] as number) & 0x0f) | 0x40;
  b[8] = ((b[8] as number) & 0x3f) | 0x80;
  const hex = b.map((n) => n.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
