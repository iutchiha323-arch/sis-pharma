import { test } from "node:test";
import assert from "node:assert/strict";
import { authWords } from "../src/index.ts";

const ar = authWords("ar");
const en = authWords("en");
const arabic = /[\u0600-\u06FF]/;
const clean = (s: string) => { assert.ok(s.trim() !== ""); assert.doesNotMatch(s, arabic); };

test("every fixed word has English", () => {
  assert.deepEqual(Object.keys(en.text).sort(), Object.keys(ar.text).sort());
  Object.values(en.text).forEach(clean);
});

test("notices keep their status and are in English", () => {
  for (const reason of ["invalid_credentials", "account_disabled", "account_locked"] as const) {
    assert.equal(en.loginFailure({ reason }).status, ar.loginFailure({ reason }).status);
    clean(en.loginFailure({ reason }).text);
  }
  assert.match(en.loginFailure({ reason: "too_many_attempts", retryAfterMs: 61000 }).text, /in 2 minutes/);
  for (const r of ["expired", "revoked", "user_inactive"]) clean(en.sessionEnd(r)?.text ?? "");
  assert.equal(en.sessionEnd("invalid"), null);
  for (const c of ["currency_invalid", "password_too_short", "already_setup", undefined]) {
    assert.equal(en.ownerFailure(c).status, ar.ownerFailure(c).status);
    clean(en.ownerFailure(c).text);
  }
});

test("the same fields are wrong in both languages", () => {
  const bad = { pharmacyName: "", currencyCode: "1", displayName: "", username: "a", password: "x", confirmPassword: "y" };
  const same = { ...bad, username: "username1", password: "username1", confirmPassword: "z" };
  for (const form of [bad, same]) {
    assert.deepEqual(Object.keys(en.ownerErrors(form)), Object.keys(ar.ownerErrors(form)));
    Object.values(en.ownerErrors(form)).forEach(clean);
  }
  assert.match(en.ownerErrors(same).password ?? "", /must not match/);
  Object.values(en.loginErrors({ username: " ", password: "" })).forEach(clean);
});
