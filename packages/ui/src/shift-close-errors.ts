// Task 4.19.4.5.1. The WORDS for the errors of closing a shift, in Arabic and English. Pure: nothing here calls the core, the database or the
// permissions, and nothing throws. The codes are the ones of ShiftClosingErrorCode of @sis/core (4.19.3); @sis/ui does not import the core, so the
// list is repeated here and a test compares it with the core file.
//
// Rules kept here:
//  - Every code of the core has its own fixed message. A code that is not known (or no code at all) gets the general message (`failed`).
//  - A message is fixed text: never the text of an exception and never a typed value (no amount, no shift id).
//  - The three messages the screen needs first are: not allowed (`forbidden`), already closed (`shift_already_closed`), general failure (`failed`).
//  - Not here (on purpose): calling `closeShift` (4.19.4.5.2), showing the message inside the dialog and the `onClosed` property (4.19.4.5.3).
import type { AppLanguage } from "./rtl.ts";

/** Same names as ShiftClosingErrorCode of @sis/core (a test compares them). */
export const SHIFT_CLOSE_ERROR_CODES = [
  "counted_invalid", "counted_too_large", "shift_invalid", "no_open_shift", "shift_not_found", "not_own_shift",
  "shift_already_closed", "history_invalid", "time_invalid", "conflict", "forbidden", "failed",
] as const;

export type ShiftCloseErrorCode = (typeof SHIFT_CLOSE_ERROR_CODES)[number];

const AR: Readonly<Record<ShiftCloseErrorCode, string>> = {
  counted_invalid: "المبلغ المعدود غير صالح. اكتب عدداً صحيحاً بلا كسور.",
  counted_too_large: "المبلغ المعدود كبير أكثر من اللازم.",
  shift_invalid: "تعذّر تحديد الوردية. حدّث الشاشة وحاول من جديد.",
  no_open_shift: "لا توجد وردية مفتوحة لإقفالها.",
  shift_not_found: "الوردية غير موجودة أو لا يمكنك الوصول إليها.",
  not_own_shift: "لا يمكنك إقفال وردية مستخدم آخر.",
  shift_already_closed: "هذه الوردية مقفلة مسبقاً. حدّث الشاشة.",
  history_invalid: "في سجل حركات الصندوق خلل، فلا يمكن إقفال الوردية الآن. راجع المدير.",
  time_invalid: "تعذّر الإقفال بسبب خطأ في وقت الوردية. تحقق من ساعة الجهاز وحاول من جديد.",
  conflict: "تغيّرت الوردية أثناء الإقفال. حدّث الشاشة وحاول من جديد.",
  forbidden: "ليست لديك صلاحية إقفال الوردية.",
  failed: "تعذّر إقفال الوردية. حاول من جديد.",
};

const EN: Readonly<Record<ShiftCloseErrorCode, string>> = {
  counted_invalid: "The counted amount is not valid. Write a whole number with no fractions.",
  counted_too_large: "The counted amount is too large.",
  shift_invalid: "The shift could not be identified. Refresh the screen and try again.",
  no_open_shift: "There is no open shift to close.",
  shift_not_found: "The shift does not exist or you cannot access it.",
  not_own_shift: "You cannot close another user's shift.",
  shift_already_closed: "This shift is already closed. Refresh the screen.",
  history_invalid: "The drawer movements have a problem, so the shift cannot be closed now. Ask the manager.",
  time_invalid: "The close failed because of a problem with the shift time. Check the device clock and try again.",
  conflict: "The shift changed while it was being closed. Refresh the screen and try again.",
  forbidden: "You do not have permission to close the shift.",
  failed: "The shift could not be closed. Try again.",
};

/** The messages of every code, in the language. Same object every time. */
export function shiftCloseErrorWords(language: AppLanguage): Readonly<Record<ShiftCloseErrorCode, string>> {
  return language === "en" ? EN : AR;
}

/** True when the value is a code of the core. */
export function isShiftCloseErrorCode(code: unknown): code is ShiftCloseErrorCode {
  return typeof code === "string" && (SHIFT_CLOSE_ERROR_CODES as readonly string[]).includes(code);
}

/** The message of an error code of the core; a code that is not known (or none) gets the general one. Never the text of an exception. */
export function shiftCloseErrorMessage(code: unknown, language: AppLanguage): string {
  const words = shiftCloseErrorWords(language);
  return isShiftCloseErrorCode(code) ? words[code] : words.failed;
}

/** The field an error belongs under: the counted amount, or null (the whole dialog). */
export function shiftCloseErrorField(code: unknown): "counted" | null {
  return code === "counted_invalid" || code === "counted_too_large" ? "counted" : null;
}
