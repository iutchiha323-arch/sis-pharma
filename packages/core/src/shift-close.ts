// Task 4.19.1. The pure rules of CLOSING a shift: the cash the drawer should hold (expected), the cash the person counted, the difference
// between them (surplus or shortage), and the rules a close must pass. Pure: nothing here reads the database, the clock or the permissions.
// The storage part (close inside ONE transaction with its audit event, free the register, refuse a second close) is 4.19.3 and will call
// these functions again; the access policy for the cashier is 4.19.2; the screen is 4.19.4.
//
// Rules kept here (docs/SPEC.md, the `shifts` table of 0001_initial.sql, the pure rules of cash-shift.ts / 4.18.1):
//  - Money is a whole number in the smallest unit of the pharmacy currency, never a fraction.
//  - EXPECTED cash = opening amount + the signed sum of every movement of the shift (the same figure as `cashBalance`). It can be below zero
//    when refunds are larger than the cash; that is reported as it is and never hidden.
//  - COUNTED cash is what the person counted in the drawer: a whole number, zero allowed (an empty drawer), never negative (the database
//    column `shifts.closing_amount` refuses a negative value).
//  - DIFFERENCE = counted - expected. Positive = surplus (`surplus`), negative = shortage (`shortage`), zero = `balanced`.
//    A difference does NOT stop the close: the drawer is closed and the difference is recorded (4.19.3). Nothing is "corrected" silently.
//  - Only an OPEN shift can be closed (`shift_not_open`). When both times are given, the close cannot be before the opening (`time_invalid`).
//  - Stored history must be clean: a movement with an unknown type or a wrong sign is refused (`history_invalid`) and never summed.
//  - Errors carry a fixed code and never a typed value (no amount).
import { CASH_MONEY_MAX, CashShiftError, summarizeCash, type CashMovementLike, type CashMovementType } from "./cash-shift.ts";

/** The permission that closes a shift and the drawer (it exists in the permission catalog; a test checks it). */
export const SHIFT_CLOSE_PERMISSION = "shifts.close";

export type ShiftCloseErrorCode =
  | "counted_invalid" | "counted_too_large" | "opening_invalid" | "history_invalid" | "balance_invalid" | "shift_not_open" | "time_invalid";

export class ShiftCloseError extends Error {
  readonly code: ShiftCloseErrorCode;
  constructor(code: ShiftCloseErrorCode) {
    super(`shift close error: ${code}`); // never include typed values
    this.name = "ShiftCloseError";
    this.code = code;
  }
}
const fail = (code: ShiftCloseErrorCode): ShiftCloseError => new ShiftCloseError(code);

/** The result of comparing the counted cash with the expected cash. */
export type CashDifferenceKind = "balanced" | "surplus" | "shortage";

/** The amount the person counted in the drawer: a whole number from zero up to the money ceiling. */
export function cleanCountedAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw fail("counted_invalid");
  if (value > CASH_MONEY_MAX) throw fail("counted_too_large");
  return value === 0 ? 0 : value; // never -0
}

/** The cash the drawer should hold: the opening amount plus every movement of the shift. May be negative (refunds above the cash). */
export function expectedCash(opening: unknown, movements: readonly CashMovementLike[]): number {
  return summarize(opening, movements).balance;
}

/** Counted minus expected, as a whole number, and its kind. Both values must be whole numbers (expected may be negative). */
export function compareCash(expected: unknown, counted: unknown): { difference: number; kind: CashDifferenceKind } {
  if (typeof expected !== "number" || !Number.isSafeInteger(expected)) throw fail("balance_invalid");
  const amount = cleanCountedAmount(counted);
  const difference = amount - expected;
  if (!Number.isSafeInteger(difference)) throw fail("balance_invalid");
  if (difference === 0) return { difference: 0, kind: "balanced" };
  return { difference, kind: difference > 0 ? "surplus" : "shortage" };
}

function summarize(opening: unknown, movements: readonly CashMovementLike[]) {
  try {
    return summarizeCash(opening, movements);
  } catch (error) {
    if (!(error instanceof CashShiftError)) throw error;
    if (error.code === "type_invalid" || error.code === "sign_invalid") throw fail("history_invalid");
    // `balance_invalid` is a bad opening amount, or a sum that is no longer a safe integer.
    if (typeof opening !== "number" || !Number.isSafeInteger(opening) || opening < 0) throw fail("opening_invalid");
    throw fail("balance_invalid");
  }
}

export interface ShiftCloseInput {
  /** The stored status of the shift: only "open" may be closed. */
  readonly status: unknown;
  /** The opening amount of the shift, as stored. */
  readonly opening: unknown;
  /** Every movement of THIS shift (the caller reads them inside the closing transaction). */
  readonly movements: readonly CashMovementLike[];
  /** What the person counted in the drawer. */
  readonly counted: unknown;
  /** Optional: when the shift opened and when it is being closed (milliseconds). If both are given, closedAt must not be before openedAt. */
  readonly openedAt?: unknown;
  readonly closedAt?: unknown;
}

export interface ShiftClosePlan {
  readonly opening: number;
  /** The signed sum of the movements of each type (refunds, purchases, expenses and withdrawals are negative). */
  readonly totals: Readonly<Record<CashMovementType, number>>;
  readonly movementCount: number;
  /** What the drawer should hold: opening + movements. */
  readonly expected: number;
  /** What the person counted: the value stored as `closing_amount`. */
  readonly counted: number;
  /** counted - expected: positive is a surplus, negative a shortage. */
  readonly difference: number;
  readonly kind: CashDifferenceKind;
}

/**
 * Works out the whole close of one shift: expected, counted, difference and its kind, with the totals by type for the close screen.
 * Refuses (and returns nothing) as the header says. The order of the checks is fixed: status, times, history, counted amount.
 */
export function planShiftClose(input: ShiftCloseInput): ShiftClosePlan {
  if (input.status !== "open") throw fail("shift_not_open");
  if (input.openedAt !== undefined || input.closedAt !== undefined) {
    const { openedAt, closedAt } = input;
    if (typeof openedAt !== "number" || !Number.isSafeInteger(openedAt) || openedAt <= 0) throw fail("time_invalid");
    if (typeof closedAt !== "number" || !Number.isSafeInteger(closedAt) || closedAt < openedAt) throw fail("time_invalid");
  }
  const summary = summarize(input.opening, input.movements);
  const { difference, kind } = compareCash(summary.balance, input.counted);
  const counted = cleanCountedAmount(input.counted);
  return { opening: summary.opening, totals: summary.totals, movementCount: summary.movementCount, expected: summary.balance, counted, difference, kind };
}
