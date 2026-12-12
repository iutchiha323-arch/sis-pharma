import { test } from "node:test";
import assert from "node:assert/strict";
import {
  AUTH_LIMITS, AUTH_TEXT, FIELD_METRICS, FIELD_STATES, OWNER_FIELD_ORDER, QUICK_CURRENCIES, THEME_MODES, UNAVAILABLE_NOTICE,
  bootGate, contrastRatio, errorCodeOf, fieldColors, firstInvalid, getColors, layout, loginFailureNotice, ownerSetupFailureNotice,
  retryAfterText, sessionEndNotice, validateLoginForm, validateOwnerForm, type OwnerForm,
} from "../src/index.ts";
// The limits here are a shortcut for quick feedback. If the core changes, this test fails until they are equal again.
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "../../core/src/password.ts";

const good: OwnerForm = {
  pharmacyName: "صيدلية النور", currencyCode: "yer", displayName: "أحمد علي", username: "owner.one", password: "correct-horse-1", confirmPassword: "correct-horse-1",
};

test("the limits equal the ones of @sis/core", () => {
  assert.equal(AUTH_LIMITS.passwordMin, MIN_PASSWORD_LENGTH);
  assert.equal(AUTH_LIMITS.passwordMax, MAX_PASSWORD_LENGTH);
});

test("the first screen: no user means setup, a living session means the app, otherwise sign-in", () => {
  assert.equal(bootGate({ hasAnyUser: false, sessionValid: false }), "setup");
  assert.equal(bootGate({ hasAnyUser: false, sessionValid: true }), "setup"); // a session without a user cannot exist: never trust it
  assert.equal(bootGate({ hasAnyUser: true, sessionValid: true }), "home");
  assert.equal(bootGate({ hasAnyUser: true, sessionValid: false }), "login");
});

test("a refusal never says whether the username exists, and a lock or a disabled account is told only by its own reason", () => {
  const wrong = loginFailureNotice({ reason: "invalid_credentials" });
  assert.equal(wrong.status, "danger");
  assert.match(wrong.text, /اسم المستخدم أو كلمة المرور/);
  assert.notEqual(loginFailureNotice({ reason: "account_disabled" }).text, wrong.text);
  assert.notEqual(loginFailureNotice({ reason: "account_locked" }).text, loginFailureNotice({ reason: "account_disabled" }).text);
  assert.equal(loginFailureNotice({ reason: "too_many_attempts", retryAfterMs: 90_000 }).status, "warning");
});

test("'cannot check right now' is never shown as a wrong password", () => {
  assert.doesNotMatch(UNAVAILABLE_NOTICE.text, /غير صحيحة/);
  assert.equal(UNAVAILABLE_NOTICE.text, AUTH_TEXT.unavailable);
});

test("retry time is rounded up and agrees with Arabic number rules", () => {
  assert.equal(retryAfterText(1), "بعد ثانية واحدة");
  assert.equal(retryAfterText(1500), "بعد ثانيتين");
  assert.equal(retryAfterText(5000), "بعد 5 ثوانٍ");
  assert.equal(retryAfterText(20_000), "بعد 20 ثانية");
  assert.equal(retryAfterText(59_001), "بعد دقيقة واحدة");
  assert.equal(retryAfterText(60_000), "بعد دقيقة واحدة");
  assert.equal(retryAfterText(61_000), "بعد دقيقتين");
  assert.equal(retryAfterText(4 * 60_000), "بعد 4 دقائق");
  assert.equal(retryAfterText(15 * 60_000), "بعد 15 دقيقة");
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(retryAfterText(bad), "بعد ثانية واحدة", String(bad));
});

test("a session that ended says why; no session says nothing", () => {
  for (const r of ["expired", "revoked", "user_inactive"]) assert.ok(sessionEndNotice(r), r);
  assert.equal(sessionEndNotice("invalid"), null);
  assert.equal(sessionEndNotice("anything else"), null);
});

test("sign-in form: both fields are needed; the password is never trimmed", () => {
  assert.deepEqual(validateLoginForm({ username: "  ", password: "" }), { username: "اكتب اسم المستخدم.", password: "اكتب كلمة المرور." });
  assert.deepEqual(validateLoginForm({ username: "owner", password: " " }), {}); // a password made of a space is still a password: the core decides
  assert.deepEqual(validateLoginForm({ username: " owner ", password: "x" }), {});
});

test("owner form: a good form has no error; the currency is accepted in any case", () => {
  assert.deepEqual(validateOwnerForm(good), {});
  assert.deepEqual(validateOwnerForm({ ...good, currencyCode: " Sar " }), {});
});

test("owner form: every field is checked by the same rules as the core", () => {
  const e = (patch: Partial<OwnerForm>) => validateOwnerForm({ ...good, ...patch });
  assert.ok(e({ pharmacyName: "   " }).pharmacyName);
  assert.ok(e({ pharmacyName: "ا".repeat(121) }).pharmacyName);
  assert.equal(e({ pharmacyName: "ا".repeat(120) }).pharmacyName, undefined);
  assert.ok(e({ currencyCode: "" }).currencyCode);
  assert.ok(e({ currencyCode: "YE" }).currencyCode);
  assert.ok(e({ currencyCode: "Y3R" }).currencyCode);
  assert.ok(e({ displayName: "" }).displayName);
  assert.ok(e({ displayName: "x".repeat(101) }).displayName);
  for (const bad of ["ab", "has space", "bad/name", "x".repeat(51), "", "a\u0000bc"]) assert.ok(e({ username: bad }).username, JSON.stringify(bad));
  for (const ok of ["abc", "علي_محمد", "a.b-c_d", "x".repeat(50)]) assert.equal(e({ username: ok }).username, undefined, ok);
});

test("owner form: password length is counted in characters, as the core counts it", () => {
  const e = (password: string) => validateOwnerForm({ ...good, password, confirmPassword: password });
  assert.ok(e("1234567").password);
  assert.equal(e("12345678").password, undefined);
  assert.equal(e("ك".repeat(8)).password, undefined);
  assert.equal(e("😀".repeat(8)).password, undefined); // 8 characters, 16 UTF-16 units
  assert.equal(e("a".repeat(AUTH_LIMITS.passwordMax)).password, undefined);
  assert.ok(e("a".repeat(AUTH_LIMITS.passwordMax + 1)).password);
});

test("owner form: the password may not equal the username, and the two passwords must match", () => {
  assert.ok(validateOwnerForm({ ...good, username: "Owner.One1", password: "owner.one1", confirmPassword: "owner.one1" }).password);
  assert.equal(validateOwnerForm({ ...good, confirmPassword: "different-one" }).confirmPassword, "كلمتا المرور غير متطابقتين.");
  assert.equal(validateOwnerForm({ ...good, password: "short", confirmPassword: "other" }).confirmPassword, undefined); // one error at a time
});

test("the first wrong field is found in screen order", () => {
  const errors = validateOwnerForm({ ...good, username: "x", password: "1" });
  assert.equal(firstInvalid(errors, OWNER_FIELD_ORDER), "username");
  assert.equal(firstInvalid({}, OWNER_FIELD_ORDER), undefined);
  assert.deepEqual([...OWNER_FIELD_ORDER], ["pharmacyName", "currencyCode", "displayName", "username", "password", "confirmPassword"]);
});

test("setup errors: known codes have their own words, unknown ones the general words, and already-set-up is information, not failure", () => {
  const codes = ["pharmacy_name_invalid", "currency_invalid", "username_invalid", "display_name_invalid", "password_same_as_username",
    "password_too_short", "password_too_long", "password_invalid", "already_setup"];
  assert.equal(new Set(codes.map((c) => ownerSetupFailureNotice(c).text)).size, codes.length);
  assert.equal(ownerSetupFailureNotice("already_setup").status, "info");
  for (const unknown of ["setup_failed", "engine_failed", "weird", undefined]) assert.equal(ownerSetupFailureNotice(unknown).text, AUTH_TEXT.setupUnavailable);
});

test("only the stable code of an error is read, never its message", () => {
  assert.equal(errorCodeOf({ code: "already_setup", message: "secret" }), "already_setup");
  assert.equal(errorCodeOf(new Error("boom")), undefined);
  assert.equal(errorCodeOf(null), undefined);
  assert.equal(errorCodeOf({ code: 5 }), undefined);
});

test("quick currencies are three capital letters, and the list cannot be changed", () => {
  for (const c of QUICK_CURRENCIES) assert.match(c, /^[A-Z]{3}$/);
  assert.ok(Object.isFrozen(QUICK_CURRENCIES));
});

for (const mode of THEME_MODES) {
  const c = getColors(mode);
  test(`${mode}: field text, placeholder and message are readable on the field (AA 4.5), also the error message`, () => {
    for (const state of FIELD_STATES) {
      const f = fieldColors(state, c);
      if (state === "disabled") { assert.ok(contrastRatio(f.text, f.background) >= 2.5, `${mode} disabled text`); }
      else assert.ok(contrastRatio(f.text, f.background) >= 4.5, `${mode} ${state} text`);
      assert.ok(contrastRatio(f.placeholder, f.background) >= (state === "disabled" ? 2.5 : 4.5), `${mode} ${state} placeholder`);
      for (const bg of [c.background, c.backgroundAlt, c.surface]) assert.ok(contrastRatio(f.message, bg) >= 4.5, `${mode} ${state} message on ${bg} ${contrastRatio(f.message, bg).toFixed(2)}`);
    }
  });
  test(`${mode}: the border of a live field can be seen against the card and the canvas (3.0); error and focus differ from normal`, () => {
    for (const state of ["default", "focused", "error"] as const) {
      const f = fieldColors(state, c);
      for (const bg of [c.background, c.surface]) assert.ok(contrastRatio(f.border, bg) >= 3, `${mode} ${state} ${contrastRatio(f.border, bg).toFixed(2)}`);
    }
    const borders = new Set((["default", "focused", "error"] as const).map((s) => fieldColors(s, c).border));
    assert.equal(borders.size, 3);
    assert.notEqual(fieldColors("disabled", c).background, fieldColors("default", c).background);
  });
}

test("a field is at least the 48 touch target and its thicker border marks focus", () => {
  assert.ok(FIELD_METRICS.minHeight >= layout.touchTarget);
  assert.ok(FIELD_METRICS.focusedBorderWidth > FIELD_METRICS.borderWidth);
  assert.ok(Object.isFrozen(FIELD_METRICS));
});

test("the form width keeps a sign-in card narrower than a reading column and on the 4-point scale", () => {
  assert.ok(layout.formMaxWidth < layout.maxContentWidth);
  assert.equal(layout.formMaxWidth % 4, 0);
});
