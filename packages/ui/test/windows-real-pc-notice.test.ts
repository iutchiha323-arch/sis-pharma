// Task 3.18.5: the one line of the Windows limits notice that depends on a real PC check. No PC has passed yet, so the flag is false and the
// line says "not checked". The flag is turned on only by scripts/verify-windows-pc-report.mjs --record (see scripts/test/windows-real-pc.test.mjs
// for the rule that the flag and docs/windows/REAL-PC-RESULT.json always agree).
import { test } from "node:test";
import assert from "node:assert/strict";
import { WINDOWS_REAL_PC_CHECKED, needsLimitNotice, webLimitLines, webLimitWords } from "../src/index.ts";

test("the flag is a plain boolean and, until a real PC passes, the notice says the database was not checked on a real PC", () => {
  assert.equal(typeof WINDOWS_REAL_PC_CHECKED, "boolean");
  for (const lang of ["ar", "en"] as const) {
    const words = webLimitWords(lang);
    const lines = webLimitLines("windows", lang);
    assert.equal(lines.length, 5);
    assert.equal(lines[1], WINDOWS_REAL_PC_CHECKED ? words.windowsDatabaseChecked : words.windowsDatabase);
  }
});

test("the checked wording exists in both languages, says it was ONE PC and is not a promise, and the other four lines do not change", () => {
  const en = webLimitWords("en");
  const ar = webLimitWords("ar");
  assert.match(en.windowsDatabaseChecked, /checked on one real Windows PC/);
  assert.match(en.windowsDatabaseChecked, /not a promise for every PC/);
  assert.match(ar.windowsDatabaseChecked, /جهاز ويندوز حقيقي واحد/);
  assert.match(ar.windowsDatabaseChecked, /لا يضمن/);
  assert.notEqual(en.windowsDatabaseChecked, en.windowsDatabase);
  assert.notEqual(ar.windowsDatabaseChecked, ar.windowsDatabase);
  for (const w of [en, ar]) assert.doesNotMatch(w.windowsDatabaseChecked, /browser|متصفح/i);
  const lines = webLimitLines("windows", "en");
  assert.deepEqual([lines[0], lines[2], lines[3], lines[4]], [en.windowsPreview, en.windowsSecretStore, en.windowsNoBackup, en.windowsSession]);
});

test("the notice itself is never removed for Windows, even after a real PC passes: the preview, Credential Manager, key backup and session lines stay true", () => {
  assert.equal(needsLimitNotice("windows"), true);
});
