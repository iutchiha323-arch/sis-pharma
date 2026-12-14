// Task 4.19.4.5.1. The words of the shift-close errors: every code of the core has a message in both languages, unknown codes get the general one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SHIFT_CLOSE_ERROR_CODES, isShiftCloseErrorCode, shiftCloseErrorField, shiftCloseErrorMessage, shiftCloseErrorWords,
} from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/shift-close-store.ts", import.meta.url), "utf8");

/** The codes written in `ShiftClosingErrorCode` of the core file, in order. */
function coreCodes(): string[] {
  const block = /export type ShiftClosingErrorCode =([^;]*);/.exec(core);
  assert.ok(block, "ShiftClosingErrorCode not found in the core");
  return [...(block[1] ?? "").matchAll(/"([a-z_]+)"/g)].map((m) => m[1] ?? "");
}

test("the codes are the same as the core codes", () => {
  const fromCore = coreCodes();
  assert.ok(fromCore.length > 0);
  assert.deepEqual([...SHIFT_CLOSE_ERROR_CODES].sort(), [...fromCore].sort());
});

test("both languages have a message for every code, none empty, none shared inside a language", () => {
  const ar = shiftCloseErrorWords("ar");
  const en = shiftCloseErrorWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual([...Object.keys(ar)].sort(), [...SHIFT_CLOSE_ERROR_CODES].sort());
  for (const words of [ar, en]) {
    for (const text of Object.values(words)) assert.ok(text.trim().length > 0);
    assert.equal(new Set(Object.values(words)).size, SHIFT_CLOSE_ERROR_CODES.length);
  }
  assert.equal(shiftCloseErrorWords("ar"), ar);
  assert.equal(shiftCloseErrorWords("en"), en);
});

test("the three first messages: not allowed, already closed, general failure", () => {
  assert.equal(shiftCloseErrorMessage("forbidden", "ar"), "ليست لديك صلاحية إقفال الوردية.");
  assert.equal(shiftCloseErrorMessage("shift_already_closed", "ar"), "هذه الوردية مقفلة مسبقاً. حدّث الشاشة.");
  assert.equal(shiftCloseErrorMessage("failed", "ar"), "تعذّر إقفال الوردية. حاول من جديد.");
  assert.equal(shiftCloseErrorMessage("forbidden", "en"), "You do not have permission to close the shift.");
  assert.equal(shiftCloseErrorMessage("shift_already_closed", "en"), "This shift is already closed. Refresh the screen.");
  assert.equal(shiftCloseErrorMessage("failed", "en"), "The shift could not be closed. Try again.");
});

test("an unknown code, no code or a strange value gets the general message and never throws", () => {
  for (const language of ["ar", "en"] as const) {
    const general = shiftCloseErrorWords(language).failed;
    for (const value of [undefined, null, "", "nope", "constructor", "__proto__", "toString", 5, {}, [], Number.NaN]) {
      assert.equal(shiftCloseErrorMessage(value, language), general, String(value));
    }
  }
});

test("a message never holds a typed value: no digits, no placeholders, no exception text", () => {
  for (const language of ["ar", "en"] as const) {
    for (const text of Object.values(shiftCloseErrorWords(language))) {
      assert.doesNotMatch(text, /[0-9\u0660-\u0669]/);
      assert.doesNotMatch(text, /\{|\}|\$|undefined|null|Error/);
    }
  }
});

test("isShiftCloseErrorCode knows only the real codes", () => {
  for (const code of SHIFT_CLOSE_ERROR_CODES) assert.equal(isShiftCloseErrorCode(code), true, code);
  for (const value of ["toString", "", undefined, 1, null]) assert.equal(isShiftCloseErrorCode(value), false);
});

test("only the counted-amount errors belong under the field", () => {
  assert.equal(shiftCloseErrorField("counted_invalid"), "counted");
  assert.equal(shiftCloseErrorField("counted_too_large"), "counted");
  for (const code of SHIFT_CLOSE_ERROR_CODES.filter((c) => !c.startsWith("counted_"))) assert.equal(shiftCloseErrorField(code), null, code);
  assert.equal(shiftCloseErrorField(undefined), null);
});
