// Task 4.19.4أ.1. The logic of the shift-close dialog: reading the counted amount, the figures shown while typing, and the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  compareCountedWithExpected, formatCloseDifference, MONEY_TEXT_MAX, readCountedText, shiftCloseDialogState, shiftCloseDialogWords,
} from "../src/index.ts";
// The pure rules of 4.19.1 (no database): the logic of the dialog must give the same figures.
import { compareCash, planShiftClose } from "../../core/src/shift-close.ts";
import { CASH_MONEY_MAX } from "../../core/src/cash-shift.ts";

const source = readFileSync(new URL("../src/shift-close-dialog.ts", import.meta.url), "utf8");

test("both languages have the same words, none empty, and a hint and a name for every kind", () => {
  const ar = shiftCloseDialogWords("ar");
  const en = shiftCloseDialogWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["kinds", "kindHints", "countedErrors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  assert.deepEqual(Object.keys(ar.kinds), ["balanced", "surplus", "shortage"]);
  assert.deepEqual(Object.keys(ar.countedErrors), ["empty", "not_whole", "negative", "too_large"]);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.equal(shiftCloseDialogWords("ar"), ar);
});

test("the counted amount: zero is allowed, digits of any script and separators are read, everything else is refused and never rounded", () => {
  const ok = (text: string, value: number) => assert.deepEqual(readCountedText(text), { ok: true, value }, text);
  const no = (text: unknown, error: string) => assert.deepEqual(readCountedText(text), { ok: false, error }, String(text));
  ok("0", 0);
  ok("٠", 0);
  ok(" 1,250 ", 1250);
  ok("١٬٢٥٠", 1250);
  ok("۴۵", 45);
  ok("+7", 7);
  ok(String(MONEY_TEXT_MAX), MONEY_TEXT_MAX);
  no("", "empty");
  no("   ", "empty");
  no(undefined, "empty");
  no(null, "empty");
  no(12, "empty");
  no("2.5", "not_whole");
  no("٢٫٥", "not_whole");
  no("12a", "not_whole");
  no("abc", "not_whole");
  no("-5", "negative");
  no("−5", "negative");
  no("-0", "negative");
  no(String(MONEY_TEXT_MAX + 1), "too_large");
  no("99999999999999999999", "too_large");
  assert.ok(Object.is((readCountedText("0") as { value: number }).value, 0), "never -0");
});

test("the ceiling of the counted amount equals the one of the core", () => {
  assert.equal(MONEY_TEXT_MAX, CASH_MONEY_MAX);
  assert.deepEqual(readCountedText(String(CASH_MONEY_MAX)), { ok: true, value: CASH_MONEY_MAX });
  assert.deepEqual(readCountedText(String(CASH_MONEY_MAX + 1)), { ok: false, error: "too_large" });
});

test("while she types: nothing typed shows nothing, a bad text shows its code, a good text shows expected, counted, difference and kind", () => {
  assert.deepEqual(shiftCloseDialogState(1000, ""), { status: "empty", expected: 1000 });
  assert.deepEqual(shiftCloseDialogState(1000, "  "), { status: "empty", expected: 1000 });
  assert.deepEqual(shiftCloseDialogState(1000, "12.5"), { status: "invalid", expected: 1000, error: "not_whole" });
  assert.deepEqual(shiftCloseDialogState(1000, "-3"), { status: "invalid", expected: 1000, error: "negative" });
  assert.deepEqual(shiftCloseDialogState(1000, String(CASH_MONEY_MAX + 1)), { status: "invalid", expected: 1000, error: "too_large" });
  assert.deepEqual(shiftCloseDialogState(1000, "1000"), { status: "ready", expected: 1000, counted: 1000, difference: 0, kind: "balanced" });
  assert.deepEqual(shiftCloseDialogState(1000, "١٬٢٥٠"), { status: "ready", expected: 1000, counted: 1250, difference: 250, kind: "surplus" });
  assert.deepEqual(shiftCloseDialogState(1000, "700"), { status: "ready", expected: 1000, counted: 700, difference: -300, kind: "shortage" });
});

test("typing digit by digit changes the difference each time", () => {
  const kinds = ["1", "12", "125", "1250"].map((text) => {
    const state = shiftCloseDialogState(1250, text);
    assert.equal(state.status, "ready");
    return state.status === "ready" ? [state.counted, state.difference, state.kind] : [];
  });
  assert.deepEqual(kinds, [[1, -1249, "shortage"], [12, -1238, "shortage"], [125, -1125, "shortage"], [1250, 0, "balanced"]]);
});

test("zero counted is a real amount: an empty drawer is a shortage of everything expected, or balanced when nothing was expected", () => {
  assert.deepEqual(shiftCloseDialogState(500, "0"), { status: "ready", expected: 500, counted: 0, difference: -500, kind: "shortage" });
  assert.deepEqual(shiftCloseDialogState(0, "0"), { status: "ready", expected: 0, counted: 0, difference: 0, kind: "balanced" });
  const state = shiftCloseDialogState(0, "٠");
  assert.ok(state.status === "ready" && Object.is(state.difference, 0) && Object.is(state.counted, 0), "never -0");
});

test("expected cash below zero (refunds above the cash) is compared as it is", () => {
  assert.deepEqual(shiftCloseDialogState(-200, "0"), { status: "ready", expected: -200, counted: 0, difference: 200, kind: "surplus" });
  assert.deepEqual(shiftCloseDialogState(-200, "150"), { status: "ready", expected: -200, counted: 150, difference: 350, kind: "surplus" });
});

test("an expected amount that is not a whole number makes the dialog unavailable, whatever she types", () => {
  for (const expected of [Number.NaN, Infinity, 1.5, "100", null, undefined, {}, Number.MAX_SAFE_INTEGER + 2]) {
    assert.deepEqual(shiftCloseDialogState(expected, "100"), { status: "unavailable" }, String(expected));
    assert.deepEqual(shiftCloseDialogState(expected, ""), { status: "unavailable" }, String(expected));
  }
});

test("a difference that is not a safe whole number is never shown: unavailable", () => {
  assert.deepEqual(shiftCloseDialogState(-Number.MAX_SAFE_INTEGER, String(CASH_MONEY_MAX)), { status: "unavailable" });
  assert.equal(compareCountedWithExpected(-Number.MAX_SAFE_INTEGER, CASH_MONEY_MAX), null);
});

test("the comparison refuses numbers it cannot use", () => {
  assert.equal(compareCountedWithExpected(10, -1), null);
  assert.equal(compareCountedWithExpected(10, 2.5), null);
  assert.equal(compareCountedWithExpected(10, "5"), null);
  assert.equal(compareCountedWithExpected(10.5, 5), null);
  assert.equal(compareCountedWithExpected(Number.NaN, 5), null);
});

test("the figures equal those of the core (compareCash and planShiftClose) over many values", () => {
  const expectedValues = [-5_000, -1, 0, 1, 99, 1000, 123_456, 999_999_999_999];
  const countedValues = [0, 1, 99, 100, 1000, 1001, 123_456, 999_999_999_999, CASH_MONEY_MAX];
  for (const expected of expectedValues) {
    for (const counted of countedValues) {
      const core = compareCash(expected, counted);
      assert.deepEqual(compareCountedWithExpected(expected, counted), core, `${expected} ${counted}`);
      const state = shiftCloseDialogState(expected, String(counted));
      assert.equal(state.status, "ready");
      if (state.status === "ready") {
        assert.equal(state.difference, core.difference);
        assert.equal(state.kind, core.kind);
      }
    }
  }
  // with a real shift: opening 1000, a sale of 500, a withdrawal of 150 -> expected 1350
  const plan = planShiftClose({
    status: "open", opening: 1000, counted: 1300,
    movements: [{ type: "sale", amount: 500 }, { type: "withdrawal", amount: -150 }],
  });
  assert.equal(plan.expected, 1350);
  assert.deepEqual(shiftCloseDialogState(plan.expected, "1300"), { status: "ready", expected: 1350, counted: plan.counted, difference: plan.difference, kind: plan.kind });
});

test("the kind names are the same as the core's", () => {
  const core = readFileSync(new URL("../../core/src/shift-close.ts", import.meta.url), "utf8");
  const union = /export type CashDifferenceKind =([^;]+);/.exec(core)?.[1] ?? "";
  const coreKinds = [...union.matchAll(/"([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(coreKinds, Object.keys(shiftCloseDialogWords("ar").kinds));
});

test("the difference is shown with its sign and thousands separators", () => {
  assert.equal(formatCloseDifference(250), "+250");
  assert.equal(formatCloseDifference(-1500), "-1,500");
  assert.equal(formatCloseDifference(1_234_567), "+1,234,567");
  assert.equal(formatCloseDifference(0), "0");
  assert.equal(formatCloseDifference(-0), "0");
  assert.equal(formatCloseDifference(Number.NaN), "");
});

test("nothing throws, whatever is given", () => {
  const odd: unknown[] = [undefined, null, Number.NaN, {}, [], () => 1, Symbol("x"), 10n, "\u0000", "\ud800", "٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠٠"];
  for (const a of odd) for (const b of odd) {
    assert.doesNotThrow(() => shiftCloseDialogState(a, b));
    assert.doesNotThrow(() => compareCountedWithExpected(a, b));
  }
  for (const a of odd) assert.doesNotThrow(() => readCountedText(a));
});

test("the file is pure: it imports nothing but the two small files of the UI package, and has no clock or storage", () => {
  const imports = [...source.matchAll(/^import .* from "([^"]+)";/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["./cash-drawer.ts", "./rtl.ts"]);
  assert.ok(!/Date\.now|new Date|Math\.random|fetch\(|localStorage|process\./.test(source));
});
