// Task 4.18.1. The pure rules of the cash drawer: what an opening amount and a manual cash movement may be, how a movement is stored (its
// sign), and how the drawer balance is worked out. Pure: nothing here reads the database, the clock or the permissions. The storage part
// (open a shift, write a movement inside one transaction with its audit event) is 4.18.2 and 4.18.3 and will call these functions again.
//
// Rules kept here (docs/SPEC.md and the `cash_movements` table of 0001_initial.sql):
//  - Money is a whole number in the smallest unit of the pharmacy currency, never a fraction.
//  - The SIGN of `amount` carries the direction: money entering the drawer is positive (sale, deposit), money leaving it is negative
//    (refund, purchase, expense, withdrawal). `correction` may go either way. So the balance is simply: opening amount + the sum of amounts.
//  - A manual movement is only a deposit or a withdrawal. A reason is always required. A withdrawal can never take out more than the
//    drawer holds. History is never rewritten: a wrong movement is fixed by a new, opposite one (the database refuses update and delete).
//  - Errors carry a fixed code and never a typed value (no amount, no reason text).
export const SHIFT_OPEN_PERMISSION = "shifts.open";
export const CASH_MOVEMENT_PERMISSION = "cash.movements";

/** Same ceiling as every other money value of the project (purchases.ts). */
export const CASH_MONEY_MAX = 1_000_000_000_000;
export const CASH_REASON_MAX = 200;

/** Equal to the CHECK of `cash_movements.type` in the database (a test compares them with the schema file). */
export const CASH_MOVEMENT_TYPES = ["sale", "refund", "purchase", "expense", "deposit", "withdrawal", "correction"] as const;
export type CashMovementType = (typeof CASH_MOVEMENT_TYPES)[number];

/** The two kinds a person may enter by hand in the drawer screen. */
export const MANUAL_CASH_KINDS = ["deposit", "withdrawal"] as const;
export type ManualCashKind = (typeof MANUAL_CASH_KINDS)[number];

/** Which way each type moves money: into the drawer, out of it, or either (a correction). */
export const CASH_DIRECTION: Readonly<Record<CashMovementType, "in" | "out" | "either">> = {
  sale: "in", refund: "out", purchase: "out", expense: "out", deposit: "in", withdrawal: "out", correction: "either",
};

export type CashShiftErrorCode =
  | "amount_invalid" | "amount_too_large" | "reason_required" | "kind_invalid" | "type_invalid" | "sign_invalid"
  | "balance_invalid" | "insufficient_cash";

export class CashShiftError extends Error {
  readonly code: CashShiftErrorCode;
  constructor(code: CashShiftErrorCode) {
    super(`cash shift error: ${code}`); // never include typed values
    this.name = "CashShiftError";
    this.code = code;
  }
}
const fail = (code: CashShiftErrorCode): CashShiftError => new CashShiftError(code);

function isMovementType(value: unknown): value is CashMovementType {
  return typeof value === "string" && (CASH_MOVEMENT_TYPES as readonly string[]).includes(value);
}

/** The amount counted into the drawer when a shift opens: a whole number, zero allowed (an empty drawer). */
export function cleanOpeningAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw fail("amount_invalid");
  if (value > CASH_MONEY_MAX) throw fail("amount_too_large");
  return value === 0 ? 0 : value; // never -0
}

/** The amount of a manual movement: a whole number of at least one (the database refuses zero). */
export function cleanCashAmount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) throw fail("amount_invalid");
  if (value > CASH_MONEY_MAX) throw fail("amount_too_large");
  return value;
}

/** The written reason of a movement: required, one line, at most CASH_REASON_MAX characters, no control or invisible characters. */
export function cleanCashReason(value: unknown): string {
  if (typeof value !== "string") throw fail("reason_required");
  const reason = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (reason === "" || [...reason].length > CASH_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_required");
  return reason;
}

/** Whether a STORED amount has the sign its type requires (and is not zero). */
export function isCashSignValid(type: CashMovementType, amount: number): boolean {
  if (!Number.isSafeInteger(amount) || amount === 0) return false;
  const direction = CASH_DIRECTION[type];
  return direction === "either" || (direction === "in" ? amount > 0 : amount < 0);
}

export interface PlannedCashMovement {
  readonly type: ManualCashKind;
  /** Signed, as it is stored: positive for a deposit, negative for a withdrawal. */
  readonly amount: number;
  readonly reason: string;
}

/**
 * Turns what the person typed (a kind, a positive amount, a reason) into the movement to store, given the drawer balance right now.
 * A withdrawal larger than the balance is refused (`insufficient_cash`), so the drawer never goes below zero by hand.
 */
export function planManualCashMovement(input: { kind: unknown; amount: unknown; reason: unknown; balance: unknown }): PlannedCashMovement {
  const { kind } = input;
  if (kind !== "deposit" && kind !== "withdrawal") throw fail("kind_invalid");
  const amount = cleanCashAmount(input.amount);
  const reason = cleanCashReason(input.reason);
  const { balance } = input;
  if (typeof balance !== "number" || !Number.isSafeInteger(balance)) throw fail("balance_invalid");
  if (kind === "withdrawal") {
    if (amount > balance) throw fail("insufficient_cash");
    return { type: "withdrawal", amount: -amount, reason };
  }
  if (!Number.isSafeInteger(balance + amount)) throw fail("amount_too_large");
  return { type: "deposit", amount, reason };
}

export interface CashMovementLike {
  readonly type: string;
  readonly amount: number;
}

export interface CashSummary {
  readonly opening: number;
  /** The signed sum of every movement of each type (refunds, purchases, expenses and withdrawals are negative). */
  readonly totals: Readonly<Record<CashMovementType, number>>;
  readonly movementCount: number;
  /** What the drawer should hold now: the opening amount plus every movement. */
  readonly balance: number;
}

/** Totals by type and the balance of one shift. A movement with an unknown type or a wrong sign is refused: stored history must be clean. */
export function summarizeCash(opening: unknown, movements: readonly CashMovementLike[]): CashSummary {
  if (typeof opening !== "number" || !Number.isSafeInteger(opening) || opening < 0) throw fail("balance_invalid");
  const totals: Record<CashMovementType, number> = { sale: 0, refund: 0, purchase: 0, expense: 0, deposit: 0, withdrawal: 0, correction: 0 };
  let balance = opening;
  for (const movement of movements) {
    if (!isMovementType(movement.type)) throw fail("type_invalid");
    if (!isCashSignValid(movement.type, movement.amount)) throw fail("sign_invalid");
    totals[movement.type] += movement.amount;
    balance += movement.amount;
    if (!Number.isSafeInteger(balance) || !Number.isSafeInteger(totals[movement.type])) throw fail("balance_invalid");
  }
  return { opening, totals, movementCount: movements.length, balance };
}

/** The drawer balance of one shift: the opening amount plus the signed sum of its movements. */
export function cashBalance(opening: unknown, movements: readonly CashMovementLike[]): number {
  return summarizeCash(opening, movements).balance;
}
