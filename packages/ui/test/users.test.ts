// Task 4.1.2. The users list: words in both languages, and how the screen is wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { usersWords } from "../src/index.ts";
import { ROLE_NAMES } from "../../core/src/permissions.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");

test("every role and status has a word in both languages", () => {
  for (const language of ["ar", "en"] as const) {
    const words = usersWords(language);
    for (const role of Object.values(ROLE_NAMES)) assert.ok(words.roles[role], `${language} ${role}`);
    for (const status of ["active", "disabled", "locked"]) assert.ok(words.statuses[status], `${language} ${status}`);
  }
});

test("the screen asks for the permission, holds no Arabic of its own, and sits in the settings section", () => {
  const screen = read("UsersSection.tsx");
  assert.match(screen, /has\("users\.view"\)/);
  assert.match(screen, /listUsers\(/);
  assert.doesNotMatch(screen.replace(/\/\/.*$/gm, ""), /[\u0621-\u064A]/);
  assert.match(read("SignedInScreen.tsx"), /<UsersSection storage=\{storage\} \/>/);
});
