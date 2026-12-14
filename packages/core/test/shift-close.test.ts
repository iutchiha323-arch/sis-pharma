import { describe, expect, it } from "vitest";
import { CASH_MONEY_MAX, CASH_MOVEMENT_TYPES } from "../src/cash-shift.ts";
import { ALL_PERMISSION_CODES } from "../src/permissions.ts";
import {
  SHIFT_CLOSE_PERMISSION, ShiftCloseError, cleanCountedAmount, compareCash, expectedCash, planShiftClose,
  type ShiftCloseInput,
} from "../src/shift-close.ts";

/** The error code thrown by `work`, or "no error". Also checks the error class and that no typed value leaks into the message. */
function codeOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    expect(error instanceof ShiftCloseError).toBe(true);
    const { code, message } = error as ShiftCloseError;
    expect(message).toBe(`shift close error: ${code}`);
    return code;
  }
  return "no error";
}

const MOVES = [
  { type: "sale", amount: 5_000 },
  { type: "sale", amount: 2_500 },
  { type: "deposit", amount: 1_000 },
  { type: "withdrawal", amount: -2_000 },
  { type: "refund", amount: -500 },
  { type: "expense", amount: -300 },
];
// 10_000 opening + 5_000 + 2_500 + 1_000 - 2_000 - 500 - 300 = 15_700
const EXPECTED = 15_700;

function input(over: Partial<Record<keyof ShiftCloseInput, unknown>> = {}): ShiftCloseInput {
  return { status: "open", opening: 10_000, movements: MOVES, counted: EXPECTED, ...over } as ShiftCloseInput;
}

describe("matching the project", () => {
  it("the permission code exists in the permission catalog", () => {
    const codes: readonly string[] = ALL_PERMISSION_CODES;
    expect(codes.includes(SHIFT_CLOSE_PERMISSION)).toBe(true);
  });
});

describe("cleanCountedAmount", () => {
  it("accepts a whole number from zero up to the ceiling", () => {
    expect(cleanCountedAmount(0)).toBe(0);
    expect(cleanCountedAmount(15_700)).toBe(15_700);
    expect(cleanCountedAmount(CASH_MONEY_MAX)).toBe(CASH_MONEY_MAX);
  });
  it("turns -0 into 0", () => {
    expect(Object.is(cleanCountedAmount(-0), 0)).toBe(true);
  });
  it("refuses every bad value", () => {
    for (const bad of [-1, 1.5, NaN, Infinity, -Infinity, "100", null, undefined, {}, [], true, 2 ** 53]) expect(codeOf(() => cleanCountedAmount(bad))).toBe("counted_invalid");
    expect(codeOf(() => cleanCountedAmount(CASH_MONEY_MAX + 1))).toBe("counted_too_large");
  });
});

describe("expectedCash", () => {
  it("is the opening amount alone when there is no movement", () => {
    expect(expectedCash(0, [])).toBe(0);
    expect(expectedCash(8_000, [])).toBe(8_000);
  });
  it("is the opening amount plus the signed sum of every movement", () => {
    expect(expectedCash(10_000, MOVES)).toBe(EXPECTED);
  });
  it("can be below zero when refunds are larger than the cash, and says so", () => {
    expect(expectedCash(0, [{ type: "refund", amount: -700 }])).toBe(-700);
  });
  it("counts a correction either way", () => {
    expect(expectedCash(100, [{ type: "correction", amount: -40 }, { type: "correction", amount: 15 }])).toBe(75);
  });
  it("refuses a bad opening amount", () => {
    for (const bad of [-1, 1.5, NaN, "5", null, undefined]) expect(codeOf(() => expectedCash(bad, []))).toBe("opening_invalid");
  });
  it("refuses an unknown type or a wrong sign (damaged history)", () => {
    expect(codeOf(() => expectedCash(0, [{ type: "gift", amount: 5 }]))).toBe("history_invalid");
    expect(codeOf(() => expectedCash(0, [{ type: "sale", amount: -5 }]))).toBe("history_invalid");
    expect(codeOf(() => expectedCash(0, [{ type: "withdrawal", amount: 5 }]))).toBe("history_invalid");
    expect(codeOf(() => expectedCash(0, [{ type: "deposit", amount: 0 }]))).toBe("history_invalid");
  });
  it("refuses a sum that is no longer a safe integer", () => {
    expect(codeOf(() => expectedCash(Number.MAX_SAFE_INTEGER, [{ type: "sale", amount: 10 }]))).toBe("balance_invalid");
  });
  it("does not change its input", () => {
    const copy = MOVES.map((move) => ({ ...move }));
    expectedCash(10_000, MOVES);
    expect(MOVES).toEqual(copy);
  });
});

describe("compareCash", () => {
  it("equal amounts are balanced", () => {
    expect(compareCash(15_700, 15_700)).toEqual({ difference: 0, kind: "balanced" });
    expect(compareCash(0, 0)).toEqual({ difference: 0, kind: "balanced" });
  });
  it("more counted than expected is a surplus, with a positive difference", () => {
    expect(compareCash(15_700, 15_900)).toEqual({ difference: 200, kind: "surplus" });
  });
  it("less counted than expected is a shortage, with a negative difference", () => {
    expect(compareCash(15_700, 15_000)).toEqual({ difference: -700, kind: "shortage" });
    expect(compareCash(500, 0)).toEqual({ difference: -500, kind: "shortage" });
  });
  it("a negative expected amount is a surplus against any counted amount, never hidden", () => {
    expect(compareCash(-700, 0)).toEqual({ difference: 700, kind: "surplus" });
    expect(compareCash(-700, 300)).toEqual({ difference: 1_000, kind: "surplus" });
  });
  it("never returns -0", () => {
    expect(Object.is(compareCash(0, 0).difference, 0)).toBe(true);
  });
  it("refuses a bad counted amount or a bad expected amount", () => {
    for (const bad of [-1, 0.5, "5", null, undefined, NaN]) expect(codeOf(() => compareCash(100, bad))).toBe("counted_invalid");
    expect(codeOf(() => compareCash(100, CASH_MONEY_MAX + 1))).toBe("counted_too_large");
    for (const bad of [0.5, "5", null, undefined, NaN, Infinity]) expect(codeOf(() => compareCash(bad, 100))).toBe("balance_invalid");
  });
});

describe("planShiftClose", () => {
  it("balanced: counted equals expected", () => {
    const plan = planShiftClose(input());
    expect(plan.expected).toBe(EXPECTED);
    expect(plan.counted).toBe(EXPECTED);
    expect(plan.difference).toBe(0);
    expect(plan.kind).toBe("balanced");
    expect(plan.opening).toBe(10_000);
    expect(plan.movementCount).toBe(MOVES.length);
  });
  it("surplus and shortage are recorded, not refused", () => {
    const surplus = planShiftClose(input({ counted: EXPECTED + 250 }));
    expect([surplus.difference, surplus.kind]).toEqual([250, "surplus"]);
    const shortage = planShiftClose(input({ counted: EXPECTED - 1_700 }));
    expect([shortage.difference, shortage.kind]).toEqual([-1_700, "shortage"]);
  });
  it("an empty drawer counted as zero is allowed", () => {
    const plan = planShiftClose(input({ counted: 0 }));
    expect([plan.counted, plan.difference, plan.kind]).toEqual([0, -EXPECTED, "shortage"]);
  });
  it("a shift with no movement closes against its opening amount", () => {
    const plan = planShiftClose(input({ opening: 4_000, movements: [], counted: 4_000 }));
    expect([plan.expected, plan.difference, plan.kind, plan.movementCount]).toEqual([4_000, 0, "balanced", 0]);
  });
  it("gives the totals by type for the close screen, with the signs as stored", () => {
    const { totals } = planShiftClose(input());
    expect(totals.sale).toBe(7_500);
    expect(totals.deposit).toBe(1_000);
    expect(totals.withdrawal).toBe(-2_000);
    expect(totals.refund).toBe(-500);
    expect(totals.expense).toBe(-300);
    expect(totals.purchase).toBe(0);
    expect(totals.correction).toBe(0);
    expect(Object.keys(totals).sort()).toEqual([...CASH_MOVEMENT_TYPES].sort());
  });
  it("totals and the opening amount add up to the expected cash", () => {
    const plan = planShiftClose(input());
    const sum = Object.values(plan.totals).reduce((a, b) => a + b, 0);
    expect(plan.opening + sum).toBe(plan.expected);
  });
  it("only an open shift can be closed", () => {
    for (const bad of ["closed", "OPEN", "", null, undefined, 1, {}]) expect(codeOf(() => planShiftClose(input({ status: bad })))).toBe("shift_not_open");
  });
  it("a closed shift is refused even when everything else is wrong too (status first)", () => {
    expect(codeOf(() => planShiftClose(input({ status: "closed", counted: -5, opening: "x" })))).toBe("shift_not_open");
  });
  it("refuses a bad counted amount", () => {
    for (const bad of [-1, 1.5, NaN, "100", null, undefined]) expect(codeOf(() => planShiftClose(input({ counted: bad })))).toBe("counted_invalid");
    expect(codeOf(() => planShiftClose(input({ counted: CASH_MONEY_MAX + 1 })))).toBe("counted_too_large");
  });
  it("refuses a bad opening amount and damaged history", () => {
    expect(codeOf(() => planShiftClose(input({ opening: -1 })))).toBe("opening_invalid");
    expect(codeOf(() => planShiftClose(input({ movements: [{ type: "sale", amount: -1 }] })))).toBe("history_invalid");
    expect(codeOf(() => planShiftClose(input({ movements: [{ type: "bogus", amount: 1 }] })))).toBe("history_invalid");
  });
  it("times: the close may be at the same moment or later than the opening, never before", () => {
    expect(planShiftClose(input({ openedAt: 1_000, closedAt: 1_000 })).kind).toBe("balanced");
    expect(planShiftClose(input({ openedAt: 1_000, closedAt: 9_000 })).kind).toBe("balanced");
    expect(codeOf(() => planShiftClose(input({ openedAt: 2_000, closedAt: 1_999 })))).toBe("time_invalid");
  });
  it("times: both or none; a bad or half-given time is refused", () => {
    expect(codeOf(() => planShiftClose(input({ openedAt: 1_000 })))).toBe("time_invalid");
    expect(codeOf(() => planShiftClose(input({ closedAt: 1_000 })))).toBe("time_invalid");
    for (const bad of [0, -5, 1.5, NaN, "1000", null]) {
      expect(codeOf(() => planShiftClose(input({ openedAt: bad, closedAt: 5_000 })))).toBe("time_invalid");
      expect(codeOf(() => planShiftClose(input({ openedAt: 1_000, closedAt: bad })))).toBe("time_invalid");
    }
  });
  it("no time given: no time rule", () => {
    expect(planShiftClose(input()).kind).toBe("balanced");
  });
  it("does not change its input and returns the same plan twice", () => {
    const given = input({ counted: 15_000 });
    const copy = JSON.stringify(given);
    const first = planShiftClose(given);
    expect(JSON.stringify(given)).toBe(copy);
    expect(planShiftClose(given)).toEqual(first);
  });
  it("a negative expected cash (refunds above the cash) closes as a surplus against a counted zero", () => {
    const plan = planShiftClose(input({ opening: 0, movements: [{ type: "refund", amount: -700 }], counted: 0 }));
    expect([plan.expected, plan.difference, plan.kind]).toEqual([-700, 700, "surplus"]);
  });
});
