#!/usr/bin/env bash
# Task 4.18.4: the cash drawer SCREEN (open a shift, balance, deposit, withdrawal, movements of the shift) on the home screen.
# New: packages/ui/src/cash-drawer.ts (words + pure helpers), apps/mobile/src/CashDrawerSection.tsx, apps/mobile/src/request-id.ts, two test files.
# Edited by small safe steps: packages/ui/src/index.ts (one export), apps/mobile/src/SignedInScreen.tsx (one line), docs/ARCHITECTURE.md (notes).
# The core, the schema and the access policy are NOT changed. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/cash-movement.ts "Finish and commit 4.18.3 first."
need packages/core/src/shift-open.ts "Finish and commit 4.18.2 first."
need apps/mobile/src/SignedInScreen.tsx "Are you in the repo root?"
need packages/ui/src/index.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is needed for the small edits."; exit 1; }
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/core/src/cash-movement.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.18.3 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.18.3: cash deposit and withdrawal on the open shift (balance check, one request one movement)"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/7 writing files"
mkdir -p "$(dirname packages/ui/src/cash-drawer.ts)"
cat > packages/ui/src/cash-drawer.ts <<'SIS_4_18_4_FILE_0_EOF'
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
SIS_4_18_4_FILE_0_EOF

mkdir -p "$(dirname packages/ui/test/cash-drawer.test.ts)"
cat > packages/ui/test/cash-drawer.test.ts <<'SIS_4_18_4_FILE_1_EOF'
// Task 4.18.4. The words of the cash drawer screen in both languages, and how a typed amount is read and shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  balanceAfterMovement, cashDrawerWords, cashErrorField, cashErrorMessage, cashFigures, cashTypeLabel, formatCashAmount, MONEY_TEXT_MAX,
  parseMoneyText, uuidV4FromBytes,
} from "../src/index.ts";

const coreFile = (name: string) => readFileSync(new URL(`../../core/src/${name}`, import.meta.url), "utf8");
const codesOf = (source: string, type: string): string[] => {
  const union = new RegExp(`export type ${type} =([^;]+);`).exec(source)?.[1] ?? "";
  return [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
};

test("both languages have the same words, types and messages, none empty", () => {
  const ar = cashDrawerWords("ar");
  const en = cashDrawerWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["types", "amountErrors", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
});

test("every error code of opening a shift and of a movement has a message in both languages", () => {
  const codes = [...new Set([
    ...codesOf(coreFile("shift-open.ts"), "ShiftOpenErrorCode"),
    ...codesOf(coreFile("cash-movement.ts"), "CashMovementErrorCode"),
  ])];
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(cashDrawerWords(language).errors[c], `${language} ${c}`);
  for (const c of Object.keys(cashDrawerWords("ar").errors)) assert.ok(codes.includes(c), `no message without a code: ${c}`);
  assert.equal(cashErrorMessage("mystery", "en"), cashDrawerWords("en").errors["failed"], "an unknown code gets the general message");
  assert.equal(cashErrorMessage(undefined, "ar"), cashDrawerWords("ar").errors["failed"]);
});

test("every movement type of the core has a name in both languages; an unknown type is shown as it is", () => {
  const list = /export const CASH_MOVEMENT_TYPES = \[([^\]]+)\]/.exec(coreFile("cash-shift.ts"))?.[1] ?? "";
  const types = [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.equal(types.length, 7);
  assert.deepEqual(Object.keys(cashDrawerWords("ar").types), types);
  for (const t of types) for (const language of ["ar", "en"] as const) assert.equal(cashTypeLabel(t, language), cashDrawerWords(language).types[t]);
  assert.equal(cashTypeLabel("mystery", "en"), "mystery");
});

test("the ceiling of a typed amount and the reason limit equal those of the core", () => {
  assert.match(coreFile("cash-shift.ts"), new RegExp(`CASH_MONEY_MAX = ${MONEY_TEXT_MAX.toLocaleString("en-US").replace(/,/g, "_")};`));
  assert.match(readFileSync(new URL("../../../apps/mobile/src/CashDrawerSection.tsx", import.meta.url), "utf8"), /REASON_MAX = 200/);
  assert.match(coreFile("cash-shift.ts"), /CASH_REASON_MAX = 200/);
});

test("which field an error belongs under", () => {
  assert.equal(cashErrorField("amount_invalid"), "amount");
  assert.equal(cashErrorField("amount_too_large"), "amount");
  assert.equal(cashErrorField("insufficient_cash"), "amount");
  assert.equal(cashErrorField("reason_required"), "reason");
  assert.equal(cashErrorField("forbidden"), null);
  assert.equal(cashErrorField(undefined), null);
});

test("a typed amount: digits of any script, separators and a plus sign are read; everything else is refused, never rounded", () => {
  const ok = (text: string, value: number, allowZero = false) => assert.deepEqual(parseMoneyText(text, { allowZero }), { ok: true, value }, text);
  const no = (text: unknown, code: string, allowZero = false) => assert.deepEqual(parseMoneyText(text, { allowZero }), { ok: false, code }, String(text));
  ok("5", 5);
  ok(" 1,250 ", 1250);
  ok("١٬٢٥٠", 1250);
  ok("۴۵", 45);
  ok("+7", 7);
  ok("0", 0, true);
  ok("٠", 0, true);
  no("0", "zero");
  no("", "empty");
  no("   ", "empty");
  no(undefined, "empty");
  no(12, "empty");
  no("2.5", "not_whole");
  no("٢٫٥", "not_whole");
  no("12a", "not_whole");
  no("-5", "negative");
  no("−5", "negative");
  no("-0", "negative", true);
  no(String(MONEY_TEXT_MAX + 1), "too_large");
  no("99999999999999999999", "too_large");
  ok(String(MONEY_TEXT_MAX), MONEY_TEXT_MAX);
});

test("an amount is shown with thousands separators and never guessed", () => {
  assert.equal(formatCashAmount(0), "0");
  assert.equal(formatCashAmount(999), "999");
  assert.equal(formatCashAmount(1000), "1,000");
  assert.equal(formatCashAmount(1234567), "1,234,567");
  assert.equal(formatCashAmount(-1500), "-1,500");
  assert.equal(formatCashAmount(MONEY_TEXT_MAX), "1,000,000,000,000");
  assert.equal(formatCashAmount(2.5), "2.5");
  assert.equal(formatCashAmount(Number.NaN), "");
  assert.equal(formatCashAmount("7" as unknown as number), "");
});

test("the figures of the balance card come from the summary, withdrawals as a positive amount", () => {
  const totals = { sale: 500, refund: -50, purchase: -20, expense: -30, deposit: 200, withdrawal: -150, correction: 10 };
  assert.deepEqual(cashFigures({ opening: 1000, totals, balance: 1460 }), { opening: 1000, deposits: 200, withdrawals: 150, sales: 500, other: -90, balance: 1460 });
  assert.deepEqual(cashFigures({ opening: 0, totals: {}, balance: 0 }), { opening: 0, deposits: 0, withdrawals: 0, sales: 0, other: 0, balance: 0 });
});

test("the balance after a movement: a deposit adds, a withdrawal takes away, an unsafe number is null", () => {
  assert.equal(balanceAfterMovement("deposit", 100, 50), 150);
  assert.equal(balanceAfterMovement("withdrawal", 100, 40), 60);
  assert.equal(balanceAfterMovement("withdrawal", 100, 100), 0);
  assert.equal(balanceAfterMovement("deposit", Number.MAX_SAFE_INTEGER, 5), null);
  assert.equal(balanceAfterMovement("deposit", 1.5, 1), null);
});

test("a request id is a version 4 UUID that the core accepts, and 16 bytes are required", () => {
  const id = uuidV4FromBytes(new Uint8Array(16).fill(255));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(uuidV4FromBytes(new Uint8Array(16)), "00000000-0000-4000-8000-000000000000");
  assert.notEqual(uuidV4FromBytes(Uint8Array.from({ length: 16 }, (_, i) => i)), uuidV4FromBytes(Uint8Array.from({ length: 16 }, (_, i) => i + 1)));
  const rule = /const REQUEST_ID = (\/.+\/iu);/.exec(coreFile("cash-movement.ts"))?.[1] ?? "";
  assert.ok(rule.length > 0, "the core rule was found");
  const core = new RegExp(rule.slice(1, rule.lastIndexOf("/")), "iu");
  assert.ok(core.test(id));
  assert.throws(() => uuidV4FromBytes(new Uint8Array(15)), RangeError);
});
SIS_4_18_4_FILE_1_EOF

mkdir -p "$(dirname packages/ui/test/cash-drawer-screen.test.ts)"
cat > packages/ui/test/cash-drawer-screen.test.ts <<'SIS_4_18_4_FILE_2_EOF'
// Task 4.18.4. The cash drawer screen: it asks for its permissions, goes through the core for every write, makes one request id per form,
// keeps older answers out, never shows an exception, and holds no Arabic of its own. Textual scan, not a proof: the rules are tested in the core.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cashDrawerWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = noComments(read("CashDrawerSection.tsx"));

test("every word the screen uses exists in the words, in both languages", () => {
  const used = [...code.matchAll(/\bwords\.([a-zA-Z]+)/g)].map((m) => m[1] as string);
  assert.ok(used.length >= 25);
  for (const language of ["ar", "en"] as const) {
    const words = cashDrawerWords(language) as unknown as Record<string, unknown>;
    for (const w of used) assert.ok(w in words, `${language} ${w}`);
  }
});

test("the screen asks for its permissions and goes through the core for every read and write", () => {
  assert.match(code, /has\("shifts\.open"\)/);
  assert.match(code, /has\("cash\.movements"\)/);
  assert.match(code, /if \(!canOpen && !canMove\) return show\(\{ name: "hidden" \}\);/);
  assert.match(code, /if \(load\.name === "hidden"\) return null;/);
  for (const fn of ["getCurrentShift", "getCashDrawer", "listCashMovements", "listCashRegisters", "openShift", "recordCashMovement"]) assert.match(code, new RegExp(`\\b${fn}\\(`), fn);
  assert.doesNotMatch(code, /\.insert\(|\.update\(|\.transaction\(|\.remove\(|\.delete\(/);
});

test("the withdrawal and the deposit buttons exist only for a person with cash.movements and a readable balance", () => {
  assert.match(code, /data\.canMove && figures !== null/);
});

test("one request id for each form, made when the form opens and never inside the save", () => {
  assert.match(code, /const \[requestId\] = useState\(\(\) => newRequestId\(\)\);/);
  assert.equal((code.match(/newRequestId\(\)/g) ?? []).length, 1, "made in one place only");
  assert.match(code, /recordCashMovement\(storage, scope, \{ requestId, kind,/);
  assert.match(code, /<MovementForm key=\{form\}/, "a new form is a new id");
  assert.match(read("request-id.ts"), /uuidV4FromBytes\(Crypto\.getRandomBytes\(16\)\)/);
});

test("a repeat or a gone shift shows what is true now instead of an error under the form", () => {
  assert.match(code, /code === "duplicate_request" \|\| code === "no_open_shift"/);
  assert.match(code, /code === "user_has_open_shift"/);
});

test("a press cannot run twice, and the typed values are never shown or logged", () => {
  assert.ok((code.match(/if \(busy\) return;/g) ?? []).length >= 4);
  assert.match(code, /loading=\{busy\}/);
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(code, /String\(error\)|JSON\.stringify\(error\)/);
  assert.doesNotMatch(code, /[\u0621-\u064A]/, "no Arabic of its own");
});

test("older, slower answers are kept out, and the pages asked for are the ones the core accepts", () => {
  assert.match(code, /let active = true/);
  assert.match(code, /return \(\) => \{ active = false; \};/);
  assert.match(code, /Math\.min\(CASH_MOVEMENTS_PAGE_MAX,/);
});

test("the screen is on the home screen of the signed-in person, and uses the central components", () => {
  assert.match(read("SignedInScreen.tsx"), /<CashDrawerSection storage=\{storage\} \/>/);
  for (const name of ["Button", "Card", "DataList", "TextField", "NoticeCard", "useNotify"]) assert.match(code, new RegExp(`\\b${name}\\b`));
  assert.doesNotMatch(code, /<ScrollView\b|Alert\.alert|ToastAndroid/);
});
SIS_4_18_4_FILE_2_EOF

mkdir -p "$(dirname apps/mobile/src/request-id.ts)"
cat > apps/mobile/src/request-id.ts <<'SIS_4_18_4_FILE_3_EOF'
// One new request id (a version 4 UUID) from the random bytes of the device. A screen makes ONE for each form it opens, so the same operation
// sent twice (a double tap, a retry after a lost answer) is refused by the core as a repeat instead of being applied twice.
import * as Crypto from "expo-crypto";
import { uuidV4FromBytes } from "@sis/ui";

export function newRequestId(): string {
  return uuidV4FromBytes(Crypto.getRandomBytes(16));
}
SIS_4_18_4_FILE_3_EOF

mkdir -p "$(dirname apps/mobile/src/CashDrawerSection.tsx)"
cat > apps/mobile/src/CashDrawerSection.tsx <<'SIS_4_18_4_FILE_4_EOF'
// Task 4.18.4. The cash drawer screen: open a shift, see the drawer balance, deposit, withdraw, and read the movements of the open shift.
// Every rule and every permission is decided by @sis/core (openShift, recordCashMovement, getCurrentShift, getCashDrawer, listCashMovements) and
// checked again there inside the transaction; this screen only asks, shows states and fixed words. Nothing typed is shown in an error or logged.
// - Hidden for a person with neither `shifts.open` nor `cash.movements` (no section rather than a section that cannot work).
// - A cashier has `shifts.open` but not `cash.movements`: she can open her shift and sees it, but not the balance (known gap, see 4.19).
// - Each deposit/withdrawal form makes ONE request id when it opens (a UUID). A retry after a failure reuses it, so the core can refuse a repeat.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import {
  CASH_MOVEMENTS_PAGE_MAX, getCashDrawer, getCurrentShift, listCashMovements, listCashRegisters, openShift, recordCashMovement,
  type CashDrawer, type CashMovementRecord, type CashRegisterInfo, type CurrentShift,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  balanceAfterMovement, cashDrawerWords, cashErrorField, cashErrorMessage, cashFigures, cashTypeLabel, errorCodeOf, formatCashAmount, layout,
  movementTimeText, parseMoneyText, type CashDrawerWords, type CashErrorField, type ColumnDef,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { useNotify } from "./components/Notifications";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { newRequestId } from "./request-id";
import { getCurrentSession } from "./session";

const STEP = 50;
const REASON_MAX = 200;

interface Ready {
  readonly canOpen: boolean;
  readonly canMove: boolean;
  readonly shift: CurrentShift | null;
  readonly drawer: CashDrawer | null;
  readonly items: readonly CashMovementRecord[];
  readonly movementsFailed: boolean;
  readonly registers: readonly CashRegisterInfo[];
}
type Load = { readonly name: "hidden" | "loading" | "failed" } | { readonly name: "ready"; readonly data: Ready };
type Form = "deposit" | "withdrawal" | null;

interface Problem { readonly field: CashErrorField | null; readonly text: string }

export function CashDrawerSection({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = cashDrawerWords(language);
  const [load, setLoad] = useState<Load>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [limit, setLimit] = useState(STEP);
  const [form, setForm] = useState<Form>(null);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  // one read of everything the screen shows (an older, slower answer must not replace a newer one)
  useEffect(() => {
    let active = true;
    const show = (next: Load) => { if (active) setLoad(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "hidden" });
        const { pharmacyId, userId } = check.session;
        const scope = { pharmacyId, userId };
        const granted = await storage.permissionsOf(pharmacyId, userId);
        const canOpen = granted.has("shifts.open");
        const canMove = granted.has("cash.movements");
        if (!canOpen && !canMove) return show({ name: "hidden" });
        if (active) setLoad((previous) => (previous.name === "hidden" ? { name: "loading" } : previous));

        const shift = await getCurrentShift(storage, scope);
        if (shift === null) {
          let registers: readonly CashRegisterInfo[] = [];
          if (canOpen) {
            try { registers = await listCashRegisters(storage, scope); } catch { registers = []; } // the default register is used when the list is not available
          }
          return show({ name: "ready", data: { canOpen, canMove, shift: null, drawer: null, items: [], movementsFailed: false, registers } });
        }
        let drawer: CashDrawer | null = null;
        let items: readonly CashMovementRecord[] = [];
        let movementsFailed = false;
        if (canMove) {
          drawer = await getCashDrawer(storage, scope);
          if (drawer !== null) {
            try {
              items = (await listCashMovements(storage, scope, { shiftId: drawer.shiftId, limit })).items;
            } catch {
              movementsFailed = true; // the balance is still shown; only the list says it failed
            }
          }
        }
        show({ name: "ready", data: { canOpen, canMove, shift, drawer, items, movementsFailed, registers: [] } });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt, limit]);

  if (load.name === "hidden") return null;

  function retry(): void {
    setLoad({ name: "loading" });
    refresh();
  }
  function changed(): void {
    setForm(null);
    refresh();
  }

  const data = load.name === "ready" ? load.data : null;
  const figures = data !== null && data.drawer !== null ? cashFigures(data.drawer.summary) : null;
  const columns: readonly ColumnDef<CashMovementRecord>[] = [
    { id: "time", header: words.colTime, kind: "code", value: (m) => movementTimeText(m.createdAt) },
    { id: "type", header: words.colType, kind: "text", value: (m) => cashTypeLabel(m.type, language), primary: true },
    { id: "amount", header: words.colAmount, kind: "number", value: (m) => m.amount },
    { id: "reason", header: words.colReason, kind: "text", value: (m) => m.reason, weight: 2 },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.note}</CardText>

      {load.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {load.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}

      {data !== null && data.shift === null ? (
        data.canOpen
          ? <OpenShiftForm storage={storage} registers={data.registers} onOpened={changed} />
          : <NoticeCard notice={{ status: "warning", text: words.noPermission }} />
      ) : null}

      {data !== null && data.shift !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{words.shiftTitle}</CardText>
          <CardText role="bodySmall">{`${words.register}: ${data.shift.registerName}`}</CardText>
          <CardText role="bodySmall">{`${words.openedAt}: ${movementTimeText(data.shift.openedAt)}`}</CardText>
          <CardText role="bodySmall">{`${words.openingFigure}: ${formatCashAmount(data.shift.openingAmount)}`}</CardText>
          {figures !== null ? (
            <>
              <CardText role="label">{`${words.balance}: ${formatCashAmount(figures.balance)}`}</CardText>
              <CardText role="bodySmall">{`${words.deposits}: ${formatCashAmount(figures.deposits)}`}</CardText>
              <CardText role="bodySmall">{`${words.withdrawals}: ${formatCashAmount(figures.withdrawals)}`}</CardText>
              <CardText role="bodySmall">{`${words.sales}: ${formatCashAmount(figures.sales)}`}</CardText>
              <CardText role="bodySmall">{`${words.other}: ${formatCashAmount(figures.other)}`}</CardText>
            </>
          ) : <NoticeCard notice={{ status: "info", text: words.noBalanceAccess }} />}
          <Button label={words.refresh} onPress={refresh} variant="ghost" fullWidth />
        </View>
      ) : null}

      {data !== null && data.canMove && figures !== null ? (
        form === null ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            <Button label={words.deposit} onPress={() => setForm("deposit")} />
            <Button label={words.withdrawal} onPress={() => setForm("withdrawal")} variant="secondary" />
          </View>
        ) : (
          <MovementForm key={form} storage={storage} kind={form} balance={figures.balance} words={words} onDone={changed} onCancel={() => setForm(null)} />
        )
      ) : null}

      {data !== null && data.drawer !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{words.movementsTitle}</CardText>
          {data.movementsFailed ? (
            <>
              <NoticeCard notice={{ status: "danger", text: words.movementsFailed }} />
              <Button label={words.retry} onPress={refresh} variant="secondary" fullWidth />
            </>
          ) : null}
          {!data.movementsFailed && data.items.length === 0 ? <CardText role="bodySmall">{words.movementsEmpty}</CardText> : null}
          {data.items.length > 0 ? <DataList embedded columns={columns} rows={data.items} keyOf={(m) => m.id} /> : null}
          {data.items.length >= limit && limit < CASH_MOVEMENTS_PAGE_MAX ? (
            <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => Math.min(CASH_MOVEMENTS_PAGE_MAX, n + STEP))} fullWidth />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

/** Opens the person's shift. The register is the default one unless the pharmacy has more than one active register. */
function OpenShiftForm({ storage, registers, onOpened }: {
  readonly storage: Storage;
  readonly registers: readonly CashRegisterInfo[];
  readonly onOpened: () => void;
}) {
  const { language } = useLanguage();
  const words = cashDrawerWords(language);
  const { notify } = useNotify();
  const choices = registers.filter((r) => r.active);
  const [amount, setAmount] = useState("");
  const [registerId, setRegisterId] = useState<string | null>(choices.length > 1 ? (choices[0]?.id ?? null) : null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  function read(): number | null {
    const parsed = parseMoneyText(amount, { allowZero: true });
    if (parsed.ok) return parsed.value;
    setConfirming(false);
    setProblem({ field: "amount", text: words.amountErrors[parsed.code] ?? words.errors["amount_invalid"] ?? "" });
    return null;
  }

  function ask(): void {
    if (busy) return;
    if (read() === null) return;
    setProblem(null);
    setConfirming(true);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const openingAmount = read();
    if (openingAmount === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setConfirming(false); setProblem({ field: null, text: cashErrorMessage("forbidden", language) }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      await openShift(storage, scope, { openingAmount, cashRegisterId: registerId });
      notify({ status: "success", text: words.openDone });
      onOpened();
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === "user_has_open_shift") { // another device opened it: show the shift that is open now
        notify({ status: "info", text: cashErrorMessage(code, language) });
        onOpened();
        return;
      }
      setConfirming(false);
      setProblem({ field: cashErrorField(code), text: cashErrorMessage(code, language) }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  const amountError = problem !== null && problem.field === "amount" ? problem.text : undefined;
  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="bodySmall">{words.noShift}</CardText>
      <CardText role="label">{words.openTitle}</CardText>
      {choices.length > 1 ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{words.register}</CardText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            {choices.map((r) => (
              <Button key={r.id} label={registerId === r.id ? `${r.name} ✓` : r.name} variant={registerId === r.id ? "primary" : "secondary"}
                disabled={busy} onPress={() => { setConfirming(false); setRegisterId(r.id); }} />
            ))}
          </View>
        </View>
      ) : null}
      <TextField label={words.openingAmount} value={amount} kind="integer" disabled={busy} hint={words.openingHint} error={amountError}
        onChangeText={(text) => { setConfirming(false); setAmount(text); }} />
      {problem !== null && problem.field !== "amount" ? <NoticeCard notice={{ status: "danger", text: problem.text }} /> : null}
      {confirming ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{words.confirmOpen}</CardText>
          <Button label={words.confirm} onPress={() => { void submit(); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => setConfirming(false)} fullWidth />
        </View>
      ) : (
        <Button label={words.openButton} onPress={ask} disabled={busy} fullWidth />
      )}
    </View>
  );
}

/** One deposit or withdrawal. The request id is made once, when the form opens, and kept until the form closes. */
function MovementForm({ storage, kind, balance, words, onDone, onCancel }: {
  readonly storage: Storage;
  readonly kind: "deposit" | "withdrawal";
  readonly balance: number;
  readonly words: CashDrawerWords;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const { notify } = useNotify();
  const [requestId] = useState(() => newRequestId());
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const isDeposit = kind === "deposit";

  function read(): { readonly amount: number; readonly reason: string } | null {
    const parsed = parseMoneyText(amount);
    if (!parsed.ok) {
      setConfirming(false);
      setProblem({ field: "amount", text: words.amountErrors[parsed.code] ?? words.errors["amount_invalid"] ?? "" });
      return null;
    }
    if (reason.trim() === "") {
      setConfirming(false);
      setProblem({ field: "reason", text: cashErrorMessage("reason_required", language) });
      return null;
    }
    if (!isDeposit && parsed.value > balance) {
      setConfirming(false);
      setProblem({ field: "amount", text: cashErrorMessage("insufficient_cash", language) });
      return null;
    }
    return { amount: parsed.value, reason };
  }

  function ask(): void {
    if (busy) return;
    if (read() === null) return;
    setProblem(null);
    setConfirming(true);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const typed = read();
    if (typed === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setConfirming(false); setProblem({ field: null, text: cashErrorMessage("forbidden", language) }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      await recordCashMovement(storage, scope, { requestId, kind, amount: typed.amount, reason: typed.reason });
      notify({ status: "success", text: isDeposit ? words.depositDone : words.withdrawalDone });
      onDone();
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === "duplicate_request" || code === "no_open_shift") { // already recorded, or the shift is gone: show what is true now
        notify({ status: code === "duplicate_request" ? "info" : "danger", text: cashErrorMessage(code, language) });
        onDone();
        return;
      }
      setConfirming(false);
      setProblem({ field: cashErrorField(code), text: cashErrorMessage(code, language) }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  const shownAfter = (() => {
    const parsed = parseMoneyText(amount);
    return parsed.ok ? balanceAfterMovement(kind, balance, parsed.value) : null;
  })();
  const amountError = problem !== null && problem.field === "amount" ? problem.text : undefined;
  const reasonError = problem !== null && problem.field === "reason" ? problem.text : undefined;
  const hint = isDeposit ? words.amountHint : `${words.maxWithdrawal}: ${formatCashAmount(balance)}`;

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{isDeposit ? words.depositTitle : words.withdrawalTitle}</CardText>
      <TextField label={words.amount} value={amount} kind="integer" disabled={busy} hint={hint} error={amountError}
        onChangeText={(text) => { setConfirming(false); setAmount(text); }} />
      <TextField label={words.reason} value={reason} disabled={busy} hint={words.reasonHint} error={reasonError} maxLength={REASON_MAX}
        onChangeText={(text) => { setConfirming(false); setReason(text); }} />
      {problem !== null && problem.field === null ? <NoticeCard notice={{ status: "danger", text: problem.text }} /> : null}
      {confirming ? (
        <View style={{ gap: layout.itemGap }}>
          {shownAfter === null ? null : <CardText role="bodySmall">{`${words.balanceAfter}: ${formatCashAmount(shownAfter)}`}</CardText>}
          <CardText role="bodySmall">{isDeposit ? words.confirmDeposit : words.confirmWithdrawal}</CardText>
          <Button label={words.confirm} onPress={() => { void submit(); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => setConfirming(false)} fullWidth />
        </View>
      ) : (
        <Button label={words.review} onPress={ask} disabled={busy} fullWidth />
      )}
      <Button label={words.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}
SIS_4_18_4_FILE_4_EOF

cat > /tmp/sis-4184-notes.md <<'SIS_4_18_4_NOTES_EOF'

- 4.18.4 adds the screen: `apps/mobile/src/CashDrawerSection.tsx` (on the HOME screen, under the dashboard), its words and pure helpers in `packages/ui/src/cash-drawer.ts` (`cashDrawerWords`, `parseMoneyText`, `formatCashAmount`, `cashFigures`, `balanceAfterMovement`, `cashErrorMessage`, `uuidV4FromBytes`) and `apps/mobile/src/request-id.ts`. The core, the schema and the access policy are NOT changed.
- What a person sees: no open shift: the open form (opening amount, zero allowed, confirmation step; a register picker only when the pharmacy has more than one ACTIVE register, otherwise the default register of 4.18.2 is used). Open shift: register, time, opening amount, the balance with deposits, withdrawals, cash sales and other movements, the buttons Deposit and Withdraw, and the movements of the shift (newest first, 50 at a time, "show more" up to the 200 the core accepts).
- Permissions (the core checks them again inside the transaction): the section is hidden without `shifts.open` AND without `cash.movements`. Opening needs `shifts.open`; the balance, the movements and the Deposit/Withdraw buttons need `cash.movements`. A cashier has only `shifts.open`: she can open her shift and sees it, but the screen says she cannot see the balance (the KNOWN GAP of 4.18.3 stays for 4.19).
- Request id: each deposit/withdrawal form makes ONE UUID when it opens (`useState(() => newRequestId())`) and keeps it until it closes; a retry after a failure reuses it, so the core refuses a repeat (`duplicate_request`). The screen shows a repeat as an information message and a vanished shift (`no_open_shift`) as an error message, closes the form and reads again, so the person sees what is true now.
- Amounts are typed as whole numbers (Arabic and Persian digits and separators are read, fractions and minus signs are refused, never rounded). A withdrawal larger than the balance is stopped on the screen before sending, and the core refuses it again (`insufficient_cash`). Errors show FIXED words by code only; nothing typed (amount, reason) is shown or logged.
- Tests: `packages/ui/test/cash-drawer.test.ts` (both languages, every core error code and movement type has words, the amount reading and showing, the request id) and `packages/ui/test/cash-drawer-screen.test.ts` (textual scan of the screen: permissions, only core calls, one request id, no Arabic in the screen, no console). How the screen LOOKS and behaves with a real keyboard is checked on a device (3.6, 3.7 routine).
- Not done here (on purpose): closing the shift and counting the drawer (4.19), a cash register management screen, a list of past shifts, a manager limit on withdrawals, the cashier reading her own movements (4.19).
SIS_4_18_4_NOTES_EOF

echo "== 2/7 small edits (export, home screen, architecture notes)"
python3 - <<'SIS_4_18_4_PY_EOF'
import sys
def edit(path, fn):
    t = open(path, encoding="utf-8").read()
    n = fn(t)
    if n is None:
        print("  already done: " + path)
    else:
        open(path, "w", encoding="utf-8").write(n)
        print("  edited: " + path)

def index(t):
    if 'from "./cash-drawer.ts"' in t:
        return None
    if not t.endswith("\n"):
        t += "\n"
    return t + 'export * from "./cash-drawer.ts";\n'
edit("packages/ui/src/index.ts", index)

def screen(t):
    if "CashDrawerSection" in t:
        return None
    imp_old = 'import { CategoriesSection } from "./CategoriesSection";'
    home_old = '      <DashboardScreen displayName={displayName} />\n'
    if imp_old not in t or home_old not in t:
        print("ERROR: SignedInScreen.tsx is not as expected. Nothing changed there."); sys.exit(1)
    t = t.replace(imp_old, 'import { CashDrawerSection } from "./CashDrawerSection";\n' + imp_old, 1)
    return t.replace(home_old, '      <>\n' + home_old + '      <CashDrawerSection storage={storage} />\n      </>\n', 1)
edit("apps/mobile/src/SignedInScreen.tsx", screen)

def arch(t):
    if "- 4.18.4 adds " in t:
        return None
    old = "## Stage 4.18 - opening the cash drawer and its movements (4.18.1 TO 4.18.3 CODE COMPLETE; 4.18.4 NOT STARTED)"
    new = "## Stage 4.18 - opening the cash drawer and its movements (4.18.1 TO 4.18.4 CODE COMPLETE; CHECK ON A DEVICE PENDING)"
    if old not in t:
        print("ERROR: the 4.18 section of docs/ARCHITECTURE.md is not as expected (is 4.18.3 committed?). Nothing changed there."); sys.exit(1)
    t = t.replace(old, new)
    if not t.endswith("\n"):
        t += "\n"
    return t + open("/tmp/sis-4184-notes.md", encoding="utf-8").read()
edit("docs/ARCHITECTURE.md", arch)
SIS_4_18_4_PY_EOF
PY_RC=$?
[ "$PY_RC" -eq 0 ] || { echo "A small edit failed (see above). Fix that first, then run this script again."; exit 1; }

NEW_LOG=/tmp/sis-4184-new.log; UI_LOG=/tmp/sis-4184-ui.log; TSC_UI=/tmp/sis-4184-tsc-ui.log; TSC_MOB=/tmp/sis-4184-tsc-mobile.log; SCR_LOG=/tmp/sis-4184-scripts.log
OK_NEW="NO"; OK_UI="NO"; OK_TU="NO"; OK_TM="NO"; OK_SC="NO"

if [ -d node_modules ]; then
  echo "== 3/7 new tests (cash-drawer words, helpers, screen scan)"
  ( cd packages/ui && timeout 200 node --experimental-strip-types --test test/cash-drawer.test.ts test/cash-drawer-screen.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Last lines:"; tail -n 30 "$NEW_LOG" || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/7 all @sis/ui tests"
  ( timeout 280 pnpm --filter @sis/ui test > "$UI_LOG" 2>&1 ) && OK_UI="YES" || { echo "ui tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$UI_LOG" | head -n 20 || true; echo "(details: $UI_LOG)"; }
  [ "$OK_UI" = "YES" ] && { echo "ui tests OK"; grep -E "^# (tests|pass|fail)" "$UI_LOG" || true; }

  echo "== 5/7 typecheck @sis/ui"
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$TSC_UI" 2>&1 ) && OK_TU="YES" || { echo "typecheck ui FAILED. First lines:"; head -n 20 "$TSC_UI" || true; echo "(details: $TSC_UI)"; }
  [ "$OK_TU" = "YES" ] && echo "typecheck ui OK"

  echo "== 6/7 typecheck @sis/mobile (the screen)"
  ( timeout 280 pnpm --filter @sis/mobile typecheck > "$TSC_MOB" 2>&1 ) && OK_TM="YES" || { echo "typecheck mobile FAILED. First lines:"; head -n 25 "$TSC_MOB" || true; echo "(details: $TSC_MOB)"; }
  [ "$OK_TM" = "YES" ] && echo "typecheck mobile OK"

  echo "== 7/7 script tests (web, windows and dependency checks)"
  ( timeout 280 pnpm test:scripts > "$SCR_LOG" 2>&1 ) && OK_SC="YES" || { echo "script tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$SCR_LOG" | head -n 20 || true; echo "(details: $SCR_LOG)"; }
  [ "$OK_SC" = "YES" ] && { echo "script tests OK"; grep -E "^# (tests|pass|fail)" "$SCR_LOG" || true; }
else
  OK_NEW="SKIPPED"; OK_UI="SKIPPED"; OK_TU="SKIPPED"; OK_TM="SKIPPED"; OK_SC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.18.4: new tests=$OK_NEW | all ui tests=$OK_UI | typecheck ui=$OK_TU | typecheck mobile=$OK_TM | script tests=$OK_SC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_TU" = "YES" ] && [ "$OK_TM" = "YES" ] && [ "$OK_SC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.18.4: cash drawer screen (open shift, balance, deposit, withdrawal, movements)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
