import { test } from "node:test";
import assert from "node:assert/strict";
import { MESSAGES, translate } from "../src/index.ts";

test("both languages have the same keys and no empty words", () => {
  assert.deepEqual(Object.keys(MESSAGES.en).sort(), Object.keys(MESSAGES.ar).sort());
  for (const table of [MESSAGES.ar, MESSAGES.en]) for (const v of Object.values(table)) assert.ok(v.trim() !== "");
});

test("English has no Arabic letters", () => {
  for (const v of Object.values(MESSAGES.en)) assert.doesNotMatch(v, /[\u0600-\u06FF]/);
});

test("an unknown language falls back to Arabic", () => {
  assert.equal(translate("en", "nav.home"), "Home");
  assert.equal(translate("fr", "nav.home"), MESSAGES.ar["nav.home"]);
});
