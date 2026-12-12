import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, isRtlLanguage, writingDirectionFor } from "../src/index.ts";

test("Arabic is the default language and is right to left", () => {
  assert.equal(DEFAULT_LANGUAGE, "ar");
  assert.deepEqual([...SUPPORTED_LANGUAGES], ["ar", "en"]);
  assert.equal(writingDirectionFor(DEFAULT_LANGUAGE), "rtl");
});

test("language codes are read leniently", () => {
  for (const c of ["ar", "AR", "ar-MR", "ar_EG", " ar ", "fa", "he", "ur"]) assert.equal(isRtlLanguage(c), true, c);
  for (const c of ["en", "en-US", "fr", "", "   ", "arx", "zz"]) assert.equal(isRtlLanguage(c), false, c);
  assert.equal(isRtlLanguage(undefined), false);
  assert.equal(isRtlLanguage(null), false);
  assert.equal(writingDirectionFor("en"), "ltr");
});
