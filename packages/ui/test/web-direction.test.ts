import { test } from "node:test";
import assert from "node:assert/strict";
import { applyDocumentDirection, documentAttributesFor, writingDirectionFor } from "../src/index.ts";

test("Arabic is right to left, English left to right, and the language code is the app's own", () => {
  assert.deepEqual({ ...documentAttributesFor("ar") }, { lang: "ar", dir: "rtl" });
  assert.deepEqual({ ...documentAttributesFor("en") }, { lang: "en", dir: "ltr" });
});

test("an unknown, empty or missing language gives Arabic, never an empty attribute", () => {
  for (const code of ["fr", "", "EN", "en-US", "ar-MR", null, undefined]) {
    const a = documentAttributesFor(code);
    assert.equal(a.lang, "ar", String(code));
    assert.equal(a.dir, "rtl", String(code));
  }
});

test("the direction always agrees with writingDirectionFor, and the result cannot be changed", () => {
  for (const code of ["ar", "en"] as const) {
    const a = documentAttributesFor(code);
    assert.equal(a.dir, writingDirectionFor(code));
    assert.ok(Object.isFrozen(a));
  }
});

test("the root element gets lang and dir, and switching language switches both", () => {
  const root = { dir: "", lang: "" };
  assert.deepEqual({ ...applyDocumentDirection(root, "ar")! }, { lang: "ar", dir: "rtl" });
  assert.deepEqual(root, { dir: "rtl", lang: "ar" });
  applyDocumentDirection(root, "en");
  assert.deepEqual(root, { dir: "ltr", lang: "en" });
  applyDocumentDirection(root, "en");
  assert.deepEqual(root, { dir: "ltr", lang: "en" }, "applying twice changes nothing more");
});

test("no page, or a page that refuses the change, gives null and never throws", () => {
  assert.equal(applyDocumentDirection(null, "ar"), null);
  assert.equal(applyDocumentDirection(undefined, "en"), null);
  const frozen = Object.freeze({ dir: "ltr", lang: "en" });
  assert.equal(applyDocumentDirection(frozen as { dir: string; lang: string }, "ar"), null);
  const thrower = { set dir(_v: string) { throw new Error("blocked"); }, get dir() { return ""; }, lang: "" };
  assert.equal(applyDocumentDirection(thrower, "ar"), null);
});
