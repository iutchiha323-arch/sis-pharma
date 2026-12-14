#!/usr/bin/env bash
# Task 4.19.4a.1: the LOGIC of the shift-close dialog (no screen): how the counted amount is read, the expected cash, the difference (surplus,
# shortage or balanced) while she types, and the words. Pure logic, in the UI package, no database.
# New: packages/ui/src/shift-close-dialog.ts, packages/ui/test/shift-close-dialog.test.ts.
# Edited by small safe steps: packages/ui/src/index.ts (one export line), docs/ARCHITECTURE.md (notes).
# The core, the schema, the access policy and every screen are NOT changed. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/shift-close.ts "Finish and commit 4.19.1 first."
need packages/core/src/shift-close-store.ts "Finish and commit 4.19.3 first."
need packages/ui/src/cash-drawer.ts "Finish and commit 4.18.4 first."
need packages/ui/src/index.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is needed for the small edits."; exit 1; }
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/core/src/shift-close-store.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.19.3 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.19.3: close a shift in storage (one transaction, audit event, register freed, second close refused)"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/5 writing files"
mkdir -p packages/ui/src packages/ui/test
cat > packages/ui/src/shift-close-dialog.ts <<'SIS_41941_FILE_0_EOF'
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
SIS_41941_FILE_0_EOF
cat > packages/ui/test/shift-close-dialog.test.ts <<'SIS_41941_FILE_1_EOF'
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
SIS_41941_FILE_1_EOF
cat > /tmp/sis-41941-notes.md <<'SIS_41941_NOTES_EOF'
- 4.19.4 (the close screen) is split in two: 4.19.4a the close dialog, 4.19.4b the summary after the close. 4.19.4a is split in four: 4.19.4a.1 the logic (this part), 4.19.4a.2 the dialog component (display only), 4.19.4a.3 the confirm button and the repeated-close guard, 4.19.4a.4 the errors and the link to the close of 4.19.3 (the `onClosed` property that 4.19.4b will use).
- 4.19.4a.1 adds `packages/ui/src/shift-close-dialog.ts` (exported from `@sis/ui`): `readCountedText`, `shiftCloseDialogState`, `compareCountedWithExpected`, `formatCloseDifference`, `shiftCloseDialogWords`. PURE logic only: no component, no database, no clock, no permission check, nothing throws. The core, the schema and the access policy are NOT changed. `@sis/ui` does not import `@sis/core`: it repeats the rules for quick feedback and the tests compare the figures with `compareCash` and `planShiftClose` of 4.19.1 (they import the core file by its path).
- The counted amount typed by the person: a whole number from 0 up to the money ceiling; ZERO IS ALLOWED (an empty drawer). Arabic and Persian digits and separators are read; a fraction and a minus sign are refused, never rounded (`not_whole`, `negative`, `too_large`; an empty box is `empty`).
- `shiftCloseDialogState(expected, countedText)` gives the state while she types: `unavailable` (the expected amount is not a whole number: nothing can be confirmed), `empty` (shows nothing, no error yet), `invalid` (with the error code) or `ready` (`expected`, `counted`, `difference`, `kind`). Difference = counted - expected: positive `surplus`, negative `shortage`, zero `balanced`. A difference never stops the close. The expected amount comes from the core (opening + movements) and may be below zero.
- Words in Arabic and English for the dialog figures: counted amount, expected amount, difference, the three kinds with a short hint each, and the messages of the counted-amount errors. The words of the buttons and of the errors of the close itself belong to 4.19.4a.3 and 4.19.4a.4.
- Tests: `packages/ui/test/shift-close-dialog.test.ts` (fast, no database: both languages, every typed text, zero counted, expected below zero, digit-by-digit typing, an unusable expected amount, the same figures as the core over many values, nothing throws, the file is pure).
- Not done here (on purpose): the component and its layout (4.19.4a.2), the confirm button and the guard against a repeated close (4.19.4a.3), calling the close of 4.19.3 and showing its errors (4.19.4a.4), the summary screen and reading a closed shift (4.19.4b).
SIS_41941_NOTES_EOF

echo "== 2/5 small edits (export, architecture notes)"
python3 - <<'SIS_41941_PY_EOF'
import io
def read(p):
    with io.open(p, encoding="utf-8") as f:
        return f.read()
def write(p, s):
    with io.open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)

idx = "packages/ui/src/index.ts"
s = read(idx)
line = 'export * from "./shift-close-dialog.ts";'
if line not in s:
    write(idx, s.rstrip("\n") + "\n" + line + "\n")
    print("index.ts: export added")
else:
    print("index.ts: export already there")

doc = "docs/ARCHITECTURE.md"
d = read(doc)
if "4.19.4a.1 adds `packages/ui/src/shift-close-dialog.ts`" in d:
    print("ARCHITECTURE.md: notes already there")
else:
    notes = read("/tmp/sis-41941-notes.md")
    write(doc, d.rstrip("\n") + "\n" + notes)
    print("ARCHITECTURE.md: notes added")
SIS_41941_PY_EOF
PY_RC=$?
[ "$PY_RC" -eq 0 ] || { echo "A small edit failed (see above). Fix that first, then run this script again."; exit 1; }

NEW_LOG=/tmp/sis-41941-new.log; UI_LOG=/tmp/sis-41941-ui.log; TSC_UI=/tmp/sis-41941-tsc-ui.log
OK_NEW="NO"; OK_UI="NO"; OK_TC="NO"

if [ -d node_modules ]; then
  echo "== 3/5 new tests (logic of the close dialog)"
  ( cd packages/ui && timeout 200 node --experimental-strip-types --test test/shift-close-dialog.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Failing tests:"; grep -E "^not ok|error:|expected:|actual:" "$NEW_LOG" | head -n 30 || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/5 all @sis/ui tests"
  ( timeout 290 pnpm --filter @sis/ui test > "$UI_LOG" 2>&1 ) && OK_UI="YES" || { echo "ui tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$UI_LOG" | head -n 20 || true; echo "(details: $UI_LOG)"; }
  [ "$OK_UI" = "YES" ] && { echo "ui tests OK"; grep -E "^# (tests|pass|fail)" "$UI_LOG" || true; }

  echo "== 5/5 typecheck @sis/ui"
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$TSC_UI" 2>&1 ) && OK_TC="YES" || { echo "typecheck ui FAILED. First lines:"; head -n 20 "$TSC_UI" || true; echo "(details: $TSC_UI)"; }
  [ "$OK_TC" = "YES" ] && echo "typecheck ui OK"
else
  OK_NEW="SKIPPED"; OK_UI="SKIPPED"; OK_TC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.19.4a.1: new tests=$OK_NEW | all ui tests=$OK_UI | typecheck ui=$OK_TC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_TC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.19.4a.1: logic of the shift-close dialog (counted amount, expected, difference)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
