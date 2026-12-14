// Task 4.19.4أ.1. The LOGIC of the shift-close dialog, with no screen: how the counted amount a person types is read, what the dialog shows while she
// types (the expected cash, the difference and its kind), and the words for those figures in Arabic and English. Pure: nothing here reads the
// database, the clock or the permissions, and nothing throws. The core (shift-close.ts of 4.19.1, closeShift of 4.19.3) still decides every rule
// and works the figures out again inside the closing transaction; this only gives quick feedback and a number the core can check.
//
// Rules kept here (the same as shift-close.ts of @sis/core; a test compares both over many values):
//  - The counted amount is a whole number from 0 up to the money ceiling. ZERO IS ALLOWED (an empty drawer). Arabic and Persian digits and
//    separators are read, a fraction is refused (never rounded), a minus sign is refused.
//  - The expected cash is given by the caller (opening + movements, from the core). It may be below zero (refunds above the cash) and is shown as it is.
//  - Difference = counted - expected. Positive = surplus, negative = shortage, zero = balanced. A difference never stops the close.
//  - An empty box is not an error while she is typing: it shows nothing. A bad text shows its error code.
//  - An expected amount that is not a whole number cannot be compared: the dialog is `unavailable` and nothing can be confirmed.
//  - Not here (on purpose): the component (4.19.4أ.2), the confirm button and the repeated-close guard (4.19.4أ.3), the call to the core and its errors (4.19.4أ.4),
//    the summary after the close (4.19.4ب).
import { formatCashAmount, parseMoneyText } from "./cash-drawer.ts";
import type { AppLanguage } from "./rtl.ts";

/** Same names as CashDifferenceKind of @sis/core (a test compares them). */
export type CloseDifferenceKind = "balanced" | "surplus" | "shortage";

/** Why a typed counted amount is refused. An empty box is `empty` (it is not shown as an error while typing). */
export type CountedTextCode = "empty" | "not_whole" | "negative" | "too_large";

export type ShiftCloseDialogState =
  /** The expected cash is not a whole number: nothing can be compared or confirmed. */
  | { readonly status: "unavailable" }
  /** Nothing typed yet (or only spaces). */
  | { readonly status: "empty"; readonly expected: number }
  /** What she typed is not a valid counted amount. */
  | { readonly status: "invalid"; readonly expected: number; readonly error: CountedTextCode }
  /** A valid counted amount: the figures are ready to show and the close can be confirmed. */
  | { readonly status: "ready"; readonly expected: number; readonly counted: number; readonly difference: number; readonly kind: CloseDifferenceKind };

/** Reads what a person typed as the counted amount (zero allowed). Never throws. */
export function readCountedText(input: unknown): { readonly ok: true; readonly value: number } | { readonly ok: false; readonly error: CountedTextCode } {
  const result = parseMoneyText(input, { allowZero: true });
  if (result.ok) return { ok: true, value: result.value === 0 ? 0 : result.value }; // never -0
  // `zero` cannot happen while zero is allowed; it is mapped to the general code so the type stays closed.
  return { ok: false, error: result.code === "zero" ? "not_whole" : result.code };
}

/** Counted minus expected and its kind. Same result as compareCash of @sis/core for the same two whole numbers; null when a number is not usable. */
export function compareCountedWithExpected(expected: unknown, counted: unknown): { readonly difference: number; readonly kind: CloseDifferenceKind } | null {
  if (typeof expected !== "number" || !Number.isSafeInteger(expected)) return null;
  if (typeof counted !== "number" || !Number.isSafeInteger(counted) || counted < 0) return null;
  const difference = counted - expected;
  if (!Number.isSafeInteger(difference)) return null;
  if (difference === 0) return { difference: 0, kind: "balanced" };
  return { difference, kind: difference > 0 ? "surplus" : "shortage" };
}

/** What the dialog holds for the typed text, each time she types. `expected` is the figure of the core: opening + the movements of the shift. */
export function shiftCloseDialogState(expected: unknown, countedText: unknown): ShiftCloseDialogState {
  if (typeof expected !== "number" || !Number.isSafeInteger(expected)) return { status: "unavailable" };
  const read = readCountedText(countedText);
  if (!read.ok) return read.error === "empty" ? { status: "empty", expected } : { status: "invalid", expected, error: read.error };
  const compared = compareCountedWithExpected(expected, read.value);
  if (compared === null) return { status: "unavailable" };
  return { status: "ready", expected, counted: read.value, difference: compared.difference, kind: compared.kind };
}

/** The difference as a signed text for reading: `+250`, `-1,500`, `0`. Not a whole number: shown as it is, never guessed (empty text for a non-number). */
export function formatCloseDifference(difference: number): string {
  if (typeof difference !== "number" || !Number.isSafeInteger(difference)) return formatCashAmount(difference);
  if (difference > 0) return `+${formatCashAmount(difference)}`;
  return formatCashAmount(difference === 0 ? 0 : difference);
}

const AR = {
  title: "إقفال الوردية",
  note: "أدخل المبلغ المعدود وراجع الفرق.",
  close: "إغلاق",
  confirm: "إقفال الوردية",
  closing: "جارٍ الإقفال…",
  cancel: "إلغاء",
  counted: "المبلغ المعدود",
  countedHint: "عُدّ النقد الموجود في الصندوق الآن واكتب المجموع. اكتب 0 إن كان الصندوق فارغاً.",
  expected: "المبلغ المتوقع",
  difference: "الفرق",
  unavailable: "تعذّر حساب المبلغ المتوقع، ولا يمكن إقفال الوردية الآن. حدّث الشاشة وحاول من جديد.",
  kinds: { balanced: "مطابق", surplus: "زيادة", shortage: "عجز" } as Record<CloseDifferenceKind, string>,
  kindHints: {
    balanced: "المبلغ المعدود يساوي المتوقع.",
    surplus: "المبلغ المعدود أكبر من المتوقع. سيُسجَّل الفرق ولا يمنع الإقفال.",
    shortage: "المبلغ المعدود أقل من المتوقع. سيُسجَّل الفرق ولا يمنع الإقفال.",
  } as Record<CloseDifferenceKind, string>,
  countedErrors: {
    empty: "اكتب المبلغ المعدود. اكتب 0 إن كان الصندوق فارغاً.",
    not_whole: "المبلغ يجب أن يكون عدداً صحيحاً بلا كسور ولا حروف.",
    negative: "المبلغ المعدود لا يكون سالباً.",
    too_large: "المبلغ كبير أكثر من اللازم.",
  } as Record<CountedTextCode, string>,
};

const EN: typeof AR = {
  title: "Close shift",
  note: "Enter the counted amount and check the difference.",
  close: "Close",
  confirm: "Close shift",
  closing: "Closing…",
  cancel: "Cancel",
  counted: "Counted amount",
  countedHint: "Count the cash in the drawer now and write the total. Write 0 if the drawer is empty.",
  expected: "Expected amount",
  difference: "Difference",
  unavailable: "The expected amount could not be worked out, so the shift cannot be closed now. Refresh the screen and try again.",
  kinds: { balanced: "Balanced", surplus: "Surplus", shortage: "Shortage" },
  kindHints: {
    balanced: "The counted amount equals the expected amount.",
    surplus: "The counted amount is above the expected amount. The difference will be recorded and does not stop the close.",
    shortage: "The counted amount is below the expected amount. The difference will be recorded and does not stop the close.",
  },
  countedErrors: {
    empty: "Write the counted amount. Write 0 if the drawer is empty.",
    not_whole: "The amount must be a whole number, with no fractions or letters.",
    negative: "The counted amount cannot be negative.",
    too_large: "The amount is too large.",
  },
};

export type ShiftCloseDialogWords = typeof AR;

export function shiftCloseDialogWords(language: AppLanguage): ShiftCloseDialogWords {
  return language === "en" ? EN : AR;
}
