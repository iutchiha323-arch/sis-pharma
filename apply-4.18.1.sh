#!/usr/bin/env bash
# Task 4.18.1: the pure rules of the cash drawer (opening amount, manual deposit and withdrawal, signed amounts, balance) in @sis/core, with tests.
# The database, the schema and every screen are NOT changed. Safe to run twice. It never exits your terminal: run it with `bash`, as the paste block does.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/index.ts "Are you in the repo root?"
need packages/core/src/permissions.ts "Finish and commit stage 2.7 first."
need packages/db/schema/0001_initial.sql "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"

echo "== 1/4 writing files"
cat > packages/core/src/cash-shift.ts <<'SIS_4_18_1_FILE_0_EOF'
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
SIS_4_18_1_FILE_0_EOF
cat > packages/core/test/cash-shift.test.ts <<'SIS_4_18_1_FILE_1_EOF'
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  CASH_DIRECTION, CASH_MONEY_MAX, CASH_MOVEMENT_PERMISSION, CASH_MOVEMENT_TYPES, CASH_REASON_MAX, CashShiftError, MANUAL_CASH_KINDS,
  SHIFT_OPEN_PERMISSION, cashBalance, cleanCashAmount, cleanCashReason, cleanOpeningAmount, isCashSignValid, planManualCashMovement,
  summarizeCash,
} from "../src/cash-shift.ts";
import { ALL_PERMISSION_CODES } from "../src/permissions.ts";

/** The error code thrown by `work`, or "no error". Also checks the error class and that no typed value leaks into the message. */
function codeOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    expect(error instanceof CashShiftError).toBe(true);
    const { code, message } = error as CashShiftError;
    expect(message).toBe(`cash shift error: ${code}`);
    return code;
  }
  return "no error";
}

describe("matching the project", () => {
  it("types equal the CHECK of cash_movements in the schema", () => {
    const sql = readFileSync(new URL("../../db/schema/0001_initial.sql", import.meta.url), "utf8");
    const table = sql.slice(sql.indexOf("CREATE TABLE cash_movements"));
    const check = /type TEXT NOT NULL CHECK \(type IN \(([^)]*)\)\)/u.exec(table);
    expect(check === null).toBe(false);
    const inSchema = (check?.[1] ?? "").split(",").map((part) => part.trim().replace(/'/gu, ""));
    expect([...CASH_MOVEMENT_TYPES]).toEqual(inSchema);
  });

  it("every type has a direction, and the manual kinds are real types", () => {
    for (const type of CASH_MOVEMENT_TYPES) expect(["in", "out", "either"].includes(CASH_DIRECTION[type])).toBe(true);
    for (const kind of MANUAL_CASH_KINDS) expect((CASH_MOVEMENT_TYPES as readonly string[]).includes(kind)).toBe(true);
  });

  it("the permission codes exist in the permission catalog", () => {
    const codes: readonly string[] = ALL_PERMISSION_CODES;
    expect(codes.includes(SHIFT_OPEN_PERMISSION)).toBe(true);
    expect(codes.includes(CASH_MOVEMENT_PERMISSION)).toBe(true);
  });
});

describe("cleanOpeningAmount", () => {
  it("accepts a whole number from zero up to the ceiling", () => {
    expect(cleanOpeningAmount(0)).toBe(0);
    expect(cleanOpeningAmount(50_000)).toBe(50_000);
    expect(cleanOpeningAmount(CASH_MONEY_MAX)).toBe(CASH_MONEY_MAX);
  });
  it("turns -0 into 0", () => {
    expect(Object.is(cleanOpeningAmount(-0), 0)).toBe(true);
  });
  it("refuses every bad value", () => {
    for (const bad of [-1, 1.5, NaN, Infinity, "100", null, undefined, {}, [], true, 2 ** 53]) expect(codeOf(() => cleanOpeningAmount(bad))).toBe("amount_invalid");
    expect(codeOf(() => cleanOpeningAmount(CASH_MONEY_MAX + 1))).toBe("amount_too_large");
  });
});

describe("cleanCashAmount", () => {
  it("accepts one up to the ceiling", () => {
    expect(cleanCashAmount(1)).toBe(1);
    expect(cleanCashAmount(CASH_MONEY_MAX)).toBe(CASH_MONEY_MAX);
  });
  it("refuses zero, negatives, fractions and non-numbers", () => {
    for (const bad of [0, -0, -5, 0.5, NaN, "5", null, undefined]) expect(codeOf(() => cleanCashAmount(bad))).toBe("amount_invalid");
    expect(codeOf(() => cleanCashAmount(CASH_MONEY_MAX + 1))).toBe("amount_too_large");
  });
});

describe("cleanCashReason", () => {
  it("trims, collapses spaces and keeps Arabic", () => {
    expect(cleanCashReason("  إيداع   من \n المالك ")).toBe("إيداع من المالك");
  });
  it("keeps exactly the limit and refuses one more", () => {
    expect(cleanCashReason("ا".repeat(CASH_REASON_MAX))).toBe("ا".repeat(CASH_REASON_MAX));
    expect(codeOf(() => cleanCashReason("ا".repeat(CASH_REASON_MAX + 1)))).toBe("reason_required");
  });
  it("refuses empty, blank, control, invisible and non-text values", () => {
    for (const bad of ["", "   ", "\n\t", "a\u0000b", "a\u200Bb", "a\u202Eb", 5, null, undefined]) expect(codeOf(() => cleanCashReason(bad))).toBe("reason_required");
  });
});

describe("isCashSignValid", () => {
  it("money in is positive and money out is negative", () => {
    for (const type of ["sale", "deposit"] as const) {
      expect(isCashSignValid(type, 10)).toBe(true);
      expect(isCashSignValid(type, -10)).toBe(false);
    }
    for (const type of ["refund", "purchase", "expense", "withdrawal"] as const) {
      expect(isCashSignValid(type, -10)).toBe(true);
      expect(isCashSignValid(type, 10)).toBe(false);
    }
  });
  it("a correction goes either way but never zero", () => {
    expect(isCashSignValid("correction", 5)).toBe(true);
    expect(isCashSignValid("correction", -5)).toBe(true);
    expect(isCashSignValid("correction", 0)).toBe(false);
  });
  it("refuses a fraction and NaN", () => {
    expect(isCashSignValid("deposit", 1.5)).toBe(false);
    expect(isCashSignValid("deposit", NaN)).toBe(false);
  });
});

describe("planManualCashMovement", () => {
  it("a deposit is stored positive", () => {
    expect(planManualCashMovement({ kind: "deposit", amount: 500, reason: " تغذية الصندوق ", balance: 1_000 })).toEqual({ type: "deposit", amount: 500, reason: "تغذية الصندوق" });
  });
  it("a withdrawal is stored negative", () => {
    expect(planManualCashMovement({ kind: "withdrawal", amount: 300, reason: "سحب للبنك", balance: 1_000 })).toEqual({ type: "withdrawal", amount: -300, reason: "سحب للبنك" });
  });
  it("a withdrawal of the whole balance is allowed, one more is not", () => {
    expect(planManualCashMovement({ kind: "withdrawal", amount: 1_000, reason: "x", balance: 1_000 }).amount).toBe(-1_000);
    expect(codeOf(() => planManualCashMovement({ kind: "withdrawal", amount: 1_001, reason: "x", balance: 1_000 }))).toBe("insufficient_cash");
  });
  it("a withdrawal from an empty drawer is refused, a deposit into it is fine", () => {
    expect(codeOf(() => planManualCashMovement({ kind: "withdrawal", amount: 1, reason: "x", balance: 0 }))).toBe("insufficient_cash");
    expect(planManualCashMovement({ kind: "deposit", amount: 1, reason: "x", balance: 0 }).amount).toBe(1);
  });
  it("a negative balance (a refund above the cash) refuses any withdrawal", () => {
    expect(codeOf(() => planManualCashMovement({ kind: "withdrawal", amount: 1, reason: "x", balance: -50 }))).toBe("insufficient_cash");
  });
  it("refuses a kind that is not manual", () => {
    for (const bad of ["sale", "refund", "correction", "", "Deposit", null, undefined, 1]) expect(codeOf(() => planManualCashMovement({ kind: bad, amount: 5, reason: "x", balance: 10 }))).toBe("kind_invalid");
  });
  it("refuses a bad amount, a missing reason and a bad balance", () => {
    expect(codeOf(() => planManualCashMovement({ kind: "deposit", amount: 0, reason: "x", balance: 10 }))).toBe("amount_invalid");
    expect(codeOf(() => planManualCashMovement({ kind: "deposit", amount: 5, reason: "  ", balance: 10 }))).toBe("reason_required");
    for (const bad of [1.5, NaN, "10", null, undefined]) expect(codeOf(() => planManualCashMovement({ kind: "deposit", amount: 5, reason: "x", balance: bad }))).toBe("balance_invalid");
  });
  it("refuses a deposit that would pass the safe integer range", () => {
    expect(codeOf(() => planManualCashMovement({ kind: "deposit", amount: 10, reason: "x", balance: Number.MAX_SAFE_INTEGER - 5 }))).toBe("amount_too_large");
  });
  it("checks the kind first, then the amount, then the reason", () => {
    expect(codeOf(() => planManualCashMovement({ kind: "x", amount: 0, reason: "", balance: 0 }))).toBe("kind_invalid");
    expect(codeOf(() => planManualCashMovement({ kind: "deposit", amount: 0, reason: "", balance: 0 }))).toBe("amount_invalid");
  });
});

describe("summarizeCash and cashBalance", () => {
  const movements = [
    { type: "sale", amount: 1_200 }, { type: "sale", amount: 800 }, { type: "refund", amount: -200 },
    { type: "deposit", amount: 500 }, { type: "withdrawal", amount: -300 }, { type: "expense", amount: -100 },
    { type: "purchase", amount: -400 }, { type: "correction", amount: -50 },
  ];
  it("an empty shift holds exactly its opening amount", () => {
    expect(cashBalance(5_000, [])).toBe(5_000);
    expect(summarizeCash(0, []).movementCount).toBe(0);
  });
  it("opening plus every signed movement", () => {
    expect(cashBalance(1_000, movements)).toBe(1_000 + 1_200 + 800 - 200 + 500 - 300 - 100 - 400 - 50);
  });
  it("totals by type keep their sign", () => {
    const summary = summarizeCash(1_000, movements);
    expect(summary.totals).toEqual({ sale: 2_000, refund: -200, purchase: -400, expense: -100, deposit: 500, withdrawal: -300, correction: -50 });
    expect(summary.opening).toBe(1_000);
    expect(summary.movementCount).toBe(8);
    expect(summary.balance).toBe(2_450);
  });
  it("the balance can be negative when refunds pass the cash (it is shown, not hidden)", () => {
    expect(cashBalance(0, [{ type: "refund", amount: -75 }])).toBe(-75);
  });
  it("a deposit then a planned withdrawal of that deposit leaves the balance as it was", () => {
    const before = cashBalance(1_000, []);
    const deposit = planManualCashMovement({ kind: "deposit", amount: 250, reason: "x", balance: before });
    const withdrawal = planManualCashMovement({ kind: "withdrawal", amount: 250, reason: "x", balance: before + deposit.amount });
    expect(cashBalance(1_000, [deposit, withdrawal])).toBe(before);
  });
  it("refuses an unknown type, a wrong sign, a zero amount and a bad opening", () => {
    expect(codeOf(() => summarizeCash(0, [{ type: "gift", amount: 5 }]))).toBe("type_invalid");
    expect(codeOf(() => summarizeCash(0, [{ type: "sale", amount: -5 }]))).toBe("sign_invalid");
    expect(codeOf(() => summarizeCash(0, [{ type: "withdrawal", amount: 5 }]))).toBe("sign_invalid");
    expect(codeOf(() => summarizeCash(0, [{ type: "correction", amount: 0 }]))).toBe("sign_invalid");
    for (const bad of [-1, 1.5, NaN, "5", null, undefined]) expect(codeOf(() => summarizeCash(bad, []))).toBe("balance_invalid");
  });
  it("refuses a sum that leaves the safe integer range", () => {
    expect(codeOf(() => summarizeCash(Number.MAX_SAFE_INTEGER, [{ type: "sale", amount: 1 }]))).toBe("balance_invalid");
  });
  it("does not change the list it is given", () => {
    const copy = movements.map((movement) => ({ ...movement }));
    summarizeCash(10, movements);
    expect(movements).toEqual(copy);
  });
});
SIS_4_18_1_FILE_1_EOF
echo "  wrote packages/core/src/cash-shift.ts and packages/core/test/cash-shift.test.ts"

if ! grep -q 'from "./cash-shift.ts"' packages/core/src/index.ts; then
  [ -n "$(tail -c1 packages/core/src/index.ts)" ] && echo >> packages/core/src/index.ts
  echo 'export * from "./cash-shift.ts";' >> packages/core/src/index.ts
  echo "  added the export to packages/core/src/index.ts"
else
  echo "  export already in packages/core/src/index.ts"
fi

if ! grep -q '^## Stage 4.18 ' docs/ARCHITECTURE.md; then
  cat >> docs/ARCHITECTURE.md <<'SIS_4_18_1_FILE_2_EOF'

## Stage 4.18 - opening the cash drawer and its movements (4.18.1 CODE COMPLETE; 4.18.2 TO 4.18.4 NOT STARTED)

- 4.18 is split in four: 4.18.1 the pure rules (this part), 4.18.2 opening a shift in storage, 4.18.3 deposit and withdrawal in storage, 4.18.4 the screen. Closing the drawer is 4.19 and is NOT touched here.
- 4.18.1 adds `packages/core/src/cash-shift.ts` (pure: no database, no clock, no permissions) and exports it from `@sis/core`. The database and the schema are NOT changed.
- Money: a whole number in the smallest unit of the pharmacy currency, ceiling `CASH_MONEY_MAX` (same as purchases). `cleanOpeningAmount` allows zero (an empty drawer); `cleanCashAmount` needs at least one (the table refuses zero); `cleanCashReason` is required, one line, at most 200 characters, no control or invisible characters.
- SIGN RULE (decided here, 4.18.3 and 4.21 must follow it): the sign of `cash_movements.amount` carries the direction. Money in (sale, deposit) is positive; money out (refund, purchase, expense, withdrawal) is negative; `correction` may be either, never zero. So the drawer balance is the opening amount plus the sum of the amounts (`cashBalance`, `summarizeCash`). `isCashSignValid` checks a stored row.
- A manual movement is only a `deposit` or a `withdrawal` (`planManualCashMovement`): it returns the signed amount to store. A withdrawal larger than the balance is refused (`insufficient_cash`). A balance that is already negative (refunds above the cash) refuses any withdrawal. `summarizeCash` refuses an unknown type or a wrong sign, and gives totals by type for the close screen (4.19).
- Errors are `CashShiftError` with a fixed code and never a typed value. Codes: `amount_invalid`, `amount_too_large`, `reason_required`, `kind_invalid`, `type_invalid`, `sign_invalid`, `balance_invalid`, `insufficient_cash`.
- Tests: `packages/core/test/cash-shift.test.ts` (the movement types equal the CHECK in `0001_initial.sql`, the two permission codes exist in the catalog, every bad value, the limits, withdrawal against the balance, signs, totals, no input is changed).
- Not done here (on purpose): opening a shift and the default cash register (4.18.2), writing a movement and its audit event inside one transaction (4.18.3), any screen or words (4.18.4), closing and counting the drawer (4.19), the sale and refund movements (4.21, 4.25).
SIS_4_18_1_FILE_2_EOF
  echo "  added the 4.18 section to docs/ARCHITECTURE.md"
else
  echo "  docs/ARCHITECTURE.md already has the 4.18 section"
fi

NEW_LOG=/tmp/sis-4181-new.log; ALL_LOG=/tmp/sis-4181-all.log; TSC_LOG=/tmp/sis-4181-tsc.log
OK_NEW="NO"; OK_ALL="NO"; OK_TSC="NO"

if [ -d node_modules ]; then
  echo "== 2/4 new tests"
  ( timeout 250 pnpm --filter @sis/core exec vitest run test/cash-shift.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Last lines:"; tail -n 25 "$NEW_LOG" || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; tail -n 6 "$NEW_LOG" || true; }

  echo "== 3/4 all @sis/core tests"
  ( timeout 280 pnpm --filter @sis/core test > "$ALL_LOG" 2>&1 ) && OK_ALL="YES" || { echo "core tests FAILED. Last lines:"; tail -n 25 "$ALL_LOG" || true; echo "(details: $ALL_LOG)"; }
  [ "$OK_ALL" = "YES" ] && { echo "core tests OK"; tail -n 6 "$ALL_LOG" || true; }

  echo "== 4/4 typecheck @sis/core"
  ( timeout 250 pnpm --filter @sis/core typecheck > "$TSC_LOG" 2>&1 ) && OK_TSC="YES" || { echo "typecheck FAILED. First lines:"; head -n 20 "$TSC_LOG" || true; echo "(details: $TSC_LOG)"; }
  [ "$OK_TSC" = "YES" ] && echo "typecheck OK"
else
  OK_NEW="SKIPPED"; OK_ALL="SKIPPED"; OK_TSC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.18.1: new tests=$OK_NEW | all core tests=$OK_ALL | typecheck core=$OK_TSC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_TSC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.18.1: cash drawer rules (opening amount, deposit and withdrawal, signed amounts, balance)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
