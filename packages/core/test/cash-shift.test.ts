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
