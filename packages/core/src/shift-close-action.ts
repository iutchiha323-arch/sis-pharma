// Task 4.19.4.5.2. The ONE call a screen makes to close a shift: it runs `closeShift` (4.19.3) and gives back either "closed" or a fixed error
// message. Nothing here decides a rule: the permission, the shift and the amount are all checked by `closeShift` inside its own transaction.
//
// Rules kept here:
//  - NEVER throws. Every failure becomes `{ ok: false, code, message }`; a failure that is not a ShiftClosingError (or has no known code) is `failed`.
//  - The message comes from the caller (`messageOf`, in practice `shiftCloseErrorMessage(code, language)` of @sis/ui: the core has no words and does not
//    import the UI). If `messageOf` itself fails or gives something that is not text, the message is an empty text, never an exception text.
//  - Never the text of an exception and never a typed value (amount, shift id) in the outcome or in the message.
//  - Not here (on purpose): the dialog, showing the message and the `onClosed` property (4.19.4.5.3).
import { ShiftClosingError, closeShift, type CloseShiftInput, type CloseShiftOptions, type CloseShiftResult, type ShiftCloseStore, type ShiftClosingErrorCode } from "./shift-close-store.ts";

export type CloseShiftOutcome =
  | { readonly ok: true; readonly result: CloseShiftResult }
  | { readonly ok: false; readonly code: ShiftClosingErrorCode; readonly message: string };

/** Gives the fixed message of an error code (for example `(code) => shiftCloseErrorMessage(code, language)` of @sis/ui). */
export type ShiftCloseMessageOf = (code: ShiftClosingErrorCode) => string;

const KNOWN: readonly string[] = [
  "counted_invalid", "counted_too_large", "shift_invalid", "no_open_shift", "shift_not_found", "not_own_shift",
  "shift_already_closed", "history_invalid", "time_invalid", "conflict", "forbidden", "failed",
] satisfies readonly ShiftClosingErrorCode[];

function codeOf(error: unknown): ShiftClosingErrorCode {
  if (error instanceof ShiftClosingError && KNOWN.includes(error.code)) return error.code;
  return "failed";
}

function messageFor(messageOf: ShiftCloseMessageOf, code: ShiftClosingErrorCode): string {
  try {
    const text: unknown = messageOf(code);
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

/** Closes the person's shift. Returns `{ ok: true, result }`, or `{ ok: false, code, message }`. Never throws. */
export async function closeShiftWithMessage(
  store: ShiftCloseStore, scope: { pharmacyId: string; userId: string }, input: CloseShiftInput, messageOf: ShiftCloseMessageOf, options: CloseShiftOptions = {},
): Promise<CloseShiftOutcome> {
  try {
    return { ok: true, result: await closeShift(store, scope, input, options) };
  } catch (error) {
    const code = codeOf(error);
    return { ok: false, code, message: messageFor(messageOf, code) };
  }
}
