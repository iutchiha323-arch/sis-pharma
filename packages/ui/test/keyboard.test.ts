import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FIELD_KINDS, FIELD_METRICS, KEYBOARD_RULES, layout, space,
  fieldInputProfile, keyboardOverlap, nextScrollOffset, returnKeyFor, sanitizeFieldText, scrollDeltaToReveal, submitBehaviorFor, toWesternDigits,
} from "../src/index.ts";

const base = { viewTop: 100, viewBottom: 700, keyboardTop: null, margin: 16 } as const;

test("a field already in view does not move the screen", () => {
  assert.equal(scrollDeltaToReveal({ ...base, fieldTop: 300, fieldBottom: 400 }), 0);
});

test("a field under the keyboard is scrolled up exactly into the room above it, with the margin", () => {
  const delta = scrollDeltaToReveal({ ...base, keyboardTop: 400, fieldTop: 380, fieldBottom: 440 });
  assert.equal(delta, 440 - (400 - 16)); // its bottom lands one margin above the keyboard
  assert.equal(delta, 56);
});

test("a field above the top edge is scrolled down (negative move)", () => {
  assert.equal(scrollDeltaToReveal({ ...base, fieldTop: 90, fieldBottom: 150 }), 90 - (100 + 16));
});

test("a field below the view with no keyboard is scrolled into view", () => {
  assert.equal(scrollDeltaToReveal({ ...base, fieldTop: 680, fieldBottom: 740 }), 740 - (700 - 16));
});

test("a field taller than the visible room is lined up with the top", () => {
  assert.equal(scrollDeltaToReveal({ ...base, keyboardTop: 300, fieldTop: 150, fieldBottom: 500 }), 150 - 116);
});

test("when the keyboard hides everything there is no jump", () => {
  assert.equal(scrollDeltaToReveal({ ...base, keyboardTop: 110, fieldTop: 300, fieldBottom: 360 }), 0);
});

test("bad measures never move the screen", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(scrollDeltaToReveal({ ...base, fieldTop: bad, fieldBottom: 400 }), 0);
    assert.equal(scrollDeltaToReveal({ ...base, fieldTop: 300, fieldBottom: 400, viewBottom: bad }), 0);
  }
  assert.equal(scrollDeltaToReveal({ ...base, fieldTop: 400, fieldBottom: 300 }), 0);
  assert.equal(scrollDeltaToReveal({ ...base, viewTop: 500, viewBottom: 500, fieldTop: 300, fieldBottom: 400 }), 0);
  assert.equal(scrollDeltaToReveal({ ...base, keyboardTop: Number.NaN, fieldTop: 300, fieldBottom: 400 }), 0);
});

test("the result is a whole number and never -0", () => {
  assert.ok(Number.isInteger(scrollDeltaToReveal({ ...base, fieldTop: 90.4, fieldBottom: 150.2 })));
  assert.ok(Object.is(scrollDeltaToReveal({ ...base, fieldTop: 115.8, fieldBottom: 200 }), 0));
});

test("keyboard overlap: how much of the view bottom is covered", () => {
  assert.equal(keyboardOverlap({ viewBottom: 800, keyboardTop: 500 }), 300);
  assert.equal(keyboardOverlap({ viewBottom: 400, keyboardTop: 500 }), 0);
  assert.equal(keyboardOverlap({ viewBottom: 800, keyboardTop: null }), 0);
  assert.equal(keyboardOverlap({ viewBottom: Number.NaN, keyboardTop: 500 }), 0);
  assert.equal(keyboardOverlap({ viewBottom: 800, keyboardTop: Number.NaN }), 0);
  assert.ok(Object.is(keyboardOverlap({ viewBottom: 500, keyboardTop: 500 }), 0));
});

test("scroll offset never goes below 0 and a bad number keeps the place", () => {
  assert.equal(nextScrollOffset(100, 56), 156);
  assert.equal(nextScrollOffset(20, -50), 0);
  assert.equal(nextScrollOffset(100, Number.NaN), 100);
  assert.equal(nextScrollOffset(Number.NaN, 30), 30);
  assert.equal(nextScrollOffset(-5, 0), 0);
});

test("return key: next for all but the last field, done for the last and for a lone field", () => {
  assert.equal(returnKeyFor(0, 1), "done");
  assert.equal(returnKeyFor(0, 3), "next");
  assert.equal(returnKeyFor(1, 3), "next");
  assert.equal(returnKeyFor(2, 3), "done");
  assert.equal(returnKeyFor(-1, 3), "done");
  assert.equal(returnKeyFor(0, 0), "done");
  assert.equal(returnKeyFor(0.5, 3), "done");
});

test("submit behavior: next keeps the keyboard, done closes it, multi-line only makes a new line", () => {
  assert.equal(submitBehaviorFor("next", false), "submit");
  assert.equal(submitBehaviorFor("done", false), "blurAndSubmit");
  assert.equal(submitBehaviorFor(undefined, false), "blurAndSubmit");
  assert.equal(submitBehaviorFor("next", true), "newline");
  assert.equal(submitBehaviorFor("done", true), "newline");
});

test("every kind has a profile; numbers and accounts are typed in Latin, names and notes in the app language", () => {
  for (const kind of FIELD_KINDS) {
    const p = fieldInputProfile(kind);
    assert.ok(Object.isFrozen(p), kind);
    assert.equal(p.multiline, kind === "multiline", kind);
  }
  assert.equal(fieldInputProfile("integer").keyboardType, "number-pad");
  assert.equal(fieldInputProfile("decimal").keyboardType, "decimal-pad");
  assert.equal(fieldInputProfile("phone").keyboardType, "phone-pad");
  assert.equal(fieldInputProfile("email").keyboardType, "email-address");
  for (const kind of ["username", "password", "integer", "decimal", "phone", "email"] as const) assert.equal(fieldInputProfile(kind).contentLanguage, "en", kind);
  for (const kind of ["text", "search", "multiline"] as const) assert.equal(fieldInputProfile(kind).contentLanguage, "ar", kind);
  assert.equal(fieldInputProfile("text").keyboardType, "default");
  assert.ok(fieldInputProfile("decimal").selectOnFocus && fieldInputProfile("integer").selectOnFocus);
  assert.ok(!fieldInputProfile("password").selectOnFocus);
});

test("Arabic-Indic and Persian digits become 0-9; other text is kept", () => {
  assert.equal(toWesternDigits("٠١٢٣٤٥٦٧٨٩"), "0123456789");
  assert.equal(toWesternDigits("۰۱۲۳۴۵۶۷۸۹"), "0123456789");
  assert.equal(toWesternDigits("ab ١٢ cd"), "ab 12 cd");
});

test("text, username, password, email, search and multiline fields are never edited", () => {
  for (const kind of ["text", "username", "password", "email", "search", "multiline"] as const) {
    assert.equal(sanitizeFieldText(kind, " ١٢ ab, .٫ -+ \n"), " ١٢ ab, .٫ -+ \n", kind);
  }
});

test("integer field keeps only digits, Arabic digits included", () => {
  assert.equal(sanitizeFieldText("integer", "١٢٣"), "123");
  assert.equal(sanitizeFieldText("integer", "12a3.4-5"), "12345");
  assert.equal(sanitizeFieldText("integer", ""), "");
});

test("decimal field: one point, digits only, all decimal marks become the point", () => {
  assert.equal(sanitizeFieldText("decimal", "12.5"), "12.5");
  assert.equal(sanitizeFieldText("decimal", "١٢٫٥"), "12.5");
  assert.equal(sanitizeFieldText("decimal", "12,5"), "12.5");
  assert.equal(sanitizeFieldText("decimal", "12،5"), "12.5");
  assert.equal(sanitizeFieldText("decimal", "1.2.3"), "1.23");
  assert.equal(sanitizeFieldText("decimal", "-5"), "5"); // no negative typing
  assert.equal(sanitizeFieldText("decimal", "1٬000"), "1000"); // Arabic thousands mark dropped
  assert.equal(sanitizeFieldText("decimal", ".5"), ".5");
  assert.equal(sanitizeFieldText("decimal", "abc"), "");
});

test("decimal field limits the digits after the point", () => {
  assert.equal(sanitizeFieldText("decimal", "1.2345", { maxFractionDigits: 2 }), "1.23");
  assert.equal(sanitizeFieldText("decimal", "1.5", { maxFractionDigits: 0 }), "15"); // 0 digits allowed: no point accepted
  assert.equal(sanitizeFieldText("decimal", "1.5", { maxFractionDigits: Number.NaN }), "1.5");
  assert.equal(sanitizeFieldText("decimal", "1.234", { maxFractionDigits: -3 }), "1234");
});

test("sanitizing is stable: a second pass changes nothing", () => {
  for (const kind of ["integer", "decimal", "phone"] as const) {
    for (const text of ["١٢٣٫٤٥", "+٩٦٧ 77-123", "a1,2.3b"]) {
      const once = sanitizeFieldText(kind, text, { maxFractionDigits: 2 });
      assert.equal(sanitizeFieldText(kind, once, { maxFractionDigits: 2 }), once, `${kind} ${text}`);
    }
  }
});

test("phone field keeps digits and one leading plus", () => {
  assert.equal(sanitizeFieldText("phone", "+967 777-123 456"), "+967777123456");
  assert.equal(sanitizeFieldText("phone", "٠٧٧٧١٢٣"), "0777123");
  assert.equal(sanitizeFieldText("phone", "07+77"), "0777");
  assert.equal(sanitizeFieldText("phone", "  +٩٦٧"), "+967");
});

test("rules and metrics come from the scale and cannot change", () => {
  assert.equal(KEYBOARD_RULES.revealMargin, space[4]);
  assert.ok(Object.isFrozen(KEYBOARD_RULES));
  assert.equal(FIELD_METRICS.multilineMinHeight, layout.touchTarget * 2);
  assert.ok(FIELD_METRICS.multilineMinHeight > FIELD_METRICS.minHeight);
  assert.ok(layout.scrollBottomClearance >= layout.touchTarget); // clears a 3-button navigation bar (48)
});
