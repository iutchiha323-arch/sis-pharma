// Task 4.1.3. The add-user form: words in both languages, error placement, and how the screen is wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { userErrorField, userFormWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const CODES = [
  "username_invalid", "username_taken", "display_name_invalid", "password_too_short", "password_too_long", "password_invalid",
  "password_same_as_username", "password_mismatch", "role_invalid", "forbidden", "failed",
  "not_found", "owner_locked", "update_forbidden", "update_failed",
];

test("every error has words in both languages", () => {
  for (const language of ["ar", "en"] as const) for (const code of CODES) assert.ok(userFormWords(language).errors[code], `${language} ${code}`);
});

test("errors appear under their field", () => {
  assert.equal(userErrorField("username_taken"), "username");
  assert.equal(userErrorField("display_name_invalid"), "displayName");
  assert.equal(userErrorField("password_too_short"), "password");
  assert.equal(userErrorField("password_mismatch"), "confirm");
  assert.equal(userErrorField("failed"), undefined);
});

test("the form hides passwords, blocks a double save, and the screen scrolls above the keyboard", () => {
  const form = read("AddUserForm.tsx");
  assert.equal((form.match(/\bsecure\b/g) ?? []).length, 2);
  assert.match(form, /if \(busy\) return;/);
  assert.match(form, /createUser\(/);
  assert.doesNotMatch(form, /\bconsole\./);
  assert.doesNotMatch(form.replace(/\/\/.*$/gm, ""), /[\u0621-\u064A]/);
  assert.match(read("UsersSection.tsx"), /has\("users\.create"\) && granted\.has\("users\.assign_roles"\)/);
  assert.match(read("SignedInScreen.tsx"), /<FormScroll /);
});

test("the edit form saves through the core, blocks a double save, and holds no Arabic of its own", () => {
  const form = read("EditUserForm.tsx");
  assert.match(form, /if \(busy\) return;/);
  assert.match(form, /updateUser\(/);
  assert.doesNotMatch(form, /\bconsole\./);
  assert.doesNotMatch(form.replace(/\/\/.*$/gm, ""), /[\u0621-\u064A]/);
});
