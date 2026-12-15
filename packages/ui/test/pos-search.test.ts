// Task 4.22.2. The logic of finding what to sell: reading what was typed or scanned, the rows, the choice of the pack, what a scanned code means, and the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  posAutoPick, posMoreResultsText, posPackChoices, posScanMessage, posScanOutcome, posSearchRows, posSearchWords, readPosInput, addToPosCart, EMPTY_POS_CART,
  POS_CODE_MAX, POS_CODE_MIN, POS_SEARCH_DELAY_MS, POS_SEARCH_LIMIT, type PosChoicesSource, type PosScanMatchLike,
} from "../src/index.ts";
// The rules of the core (no database): a code is read the same way, and the limits are the same.
import { BARCODE_MAX, BARCODE_MIN, checkBarcode } from "../../core/src/product-units.ts";

test("the code length limits are the ones of the core, and the search numbers are sane", () => {
  assert.equal(POS_CODE_MIN, BARCODE_MIN);
  assert.equal(POS_CODE_MAX, BARCODE_MAX);
  assert.ok(POS_SEARCH_LIMIT >= 1 && POS_SEARCH_LIMIT <= 50);
  assert.ok(POS_SEARCH_DELAY_MS >= 100 && POS_SEARCH_DELAY_MS <= 1000);
});

test("both languages have the same words and none is empty", () => {
  const ar = posSearchWords("ar");
  const en = posSearchWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const text of [...Object.values(ar), ...Object.values(en)]) assert.ok(text.length > 0);
  assert.equal(posSearchWords("ar"), ar);
});

test("reading the input: nothing is empty; a name or several words is text; one word with a digit is a code; digits of any script and spaces are cleaned", () => {
  assert.deepEqual(readPosInput(""), { kind: "empty" });
  assert.deepEqual(readPosInput("   "), { kind: "empty" });
  for (const bad of [undefined, null, 5, {}]) assert.deepEqual(readPosInput(bad), { kind: "empty" }, String(bad));
  assert.deepEqual(readPosInput("  بنادول  "), { kind: "text", query: "بنادول" });
  assert.deepEqual(readPosInput("Panadol"), { kind: "text", query: "Panadol" });
  assert.deepEqual(readPosInput("Panadol  Extra 500"), { kind: "text", query: "Panadol Extra 500" });
  assert.deepEqual(readPosInput("6281234567890"), { kind: "code", code: "6281234567890", query: "6281234567890" });
  assert.deepEqual(readPosInput(" ٦٢٨١٢٣٤٥٦٧٨٩٠ "), { kind: "code", code: "6281234567890", query: "٦٢٨١٢٣٤٥٦٧٨٩٠" });
  assert.deepEqual(readPosInput("۱۲۳۴"), { kind: "code", code: "1234", query: "۱۲۳۴" });
  assert.deepEqual(readPosInput("ab-12"), { kind: "code", code: "AB-12", query: "ab-12" });
  assert.deepEqual(readPosInput("12"), { kind: "text", query: "12" }, "too short to be a code");
  assert.deepEqual(readPosInput("اموكسيل500"), { kind: "text", query: "اموكسيل500" }, "Arabic letters are never a code");
  assert.deepEqual(readPosInput("12 34"), { kind: "text", query: "12 34" }, "two words are not a code");
  assert.equal(readPosInput("1".repeat(POS_CODE_MAX)).kind, "code");
  assert.equal(readPosInput("1".repeat(POS_CODE_MAX + 1)).kind, "text");
});

test("a damaged code is still a code (looked up, never an error)", () => {
  assert.equal(checkBarcode("6281234567891").ok, false, "the core calls a wrong check digit a mistake when SAVING");
  assert.deepEqual(readPosInput("6281234567891"), { kind: "code", code: "6281234567891", query: "6281234567891" });
});

test("when the core accepts a typed value as a barcode that holds a digit, the same cleaned code is read; the cleaning matches over many values", () => {
  const samples = ["6281234567890", " ٦٢٨١٢٣٤٥٦٧٨٩٠ ", "۱۲۳۴۵", "ab-12", "abc/12+x", "A1", "x".repeat(10) + "1", "12 34", "0001", "7-8_9.1", "%12$", "12345678", "9" + "8".repeat(70)];
  for (const sample of samples) {
    const core = checkBarcode(sample);
    const read = readPosInput(sample);
    // The core also joins a code typed with inner spaces ("12 34" is 1234); a search of two words is text here, on purpose.
    if (core.ok && /\d/.test(core.barcode) && !/\S\s+\S/u.test(sample)) assert.deepEqual(read.kind === "code" ? read.code : null, core.barcode, sample);
    if (read.kind === "code") assert.ok(core.ok || core.code === "barcode_checksum", `a code of ours is a code of the core (or only a bad check digit): ${sample}`);
  }
});

test("the rows: name, SKU and category, the base unit; an inactive product is shown but cannot be picked, with a note", () => {
  const items = [
    { id: "1", sku: "AMX-1", name: "Amoxil", baseUnit: "box", category: "Antibiotics", status: "active" },
    { id: "2", sku: "OLD-1", name: "Old", baseUnit: "box", category: null, status: "inactive" },
    { id: "3", sku: "", name: "NoSku", baseUnit: "box", category: null, status: "active" },
  ];
  const rows = posSearchRows(items, "en");
  assert.deepEqual(rows[0], { productId: "1", title: "Amoxil", subtitle: "AMX-1 · Antibiotics", baseUnit: "box", selectable: true, note: "" });
  assert.deepEqual(rows[1], { productId: "2", title: "Old", subtitle: "OLD-1", baseUnit: "box", selectable: false, note: posSearchWords("en").inactive });
  assert.equal(rows[2]?.subtitle, "");
  assert.equal(posSearchRows(items, "ar")[1]?.note, posSearchWords("ar").inactive);
  assert.deepEqual(posSearchRows([], "ar"), []);
});

test("the line about more results appears only when some are not shown", () => {
  assert.equal(posMoreResultsText(20, 20, "en"), "");
  assert.equal(posMoreResultsText(5, 3, "en"), "");
  assert.equal(posMoreResultsText(20, 57, "en"), "Showing the first 20 of 57 results. Narrow the search.");
  assert.ok(posMoreResultsText(20, 57, "ar").includes("57"));
  assert.equal(posMoreResultsText(Number.NaN, 5, "en"), "");
});

const packaging = (over: Partial<PosChoicesSource> = {}): PosChoicesSource => ({
  productId: "p1", productName: "Amoxil", productStatus: "active", baseUnit: "box", baseSellingPrice: 500,
  units: [{ id: "u1", name: "strip", factor: 10, sellingPrice: 60, status: "active" }, { id: "u2", name: "old", factor: 5, sellingPrice: 30, status: "inactive" }, { id: "u3", name: "free", factor: 2, sellingPrice: 0, status: "active" }],
  ...over,
});

test("the choices: the base unit first, then the ACTIVE packs; a unit with no price is shown but cannot be chosen; an inactive product has none", () => {
  const choices = posPackChoices(packaging());
  assert.deepEqual(choices.map((c) => [c.unitId, c.label, c.selectable]), [[null, "box", true], ["u1", "strip ×10", true], ["u3", "free ×2", false]]);
  assert.deepEqual(choices[1]?.pick, { productId: "p1", name: "Amoxil", unitId: "u1", unitName: "strip", unitPrice: 60 });
  assert.equal(choices[2]?.pick, null);
  assert.equal(choices[0]?.priceText, "500");
  assert.deepEqual(posPackChoices(packaging({ productStatus: "inactive" })), []);
  assert.equal(posPackChoices(packaging({ baseSellingPrice: 0 }))[0]?.selectable, false);
});

test("a picked choice goes into the cart; a product with only the base unit is picked at once; with packs the cashier chooses", () => {
  const only = posPackChoices(packaging({ units: [] }));
  const pick = posAutoPick(only);
  assert.deepEqual(pick, { productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500 });
  assert.equal(addToPosCart(EMPTY_POS_CART, pick as never).ok, true);
  assert.equal(posAutoPick(posPackChoices(packaging())), null);
  assert.equal(posAutoPick(posPackChoices(packaging({ units: [], baseSellingPrice: 0 }))), null);
  assert.equal(posAutoPick([]), null);
});

test("what a scanned code means: not found, inactive, no price, or a pick of the scanned pack at its price", () => {
  const match: PosScanMatchLike = { productId: "p1", productName: "Amoxil", productStatus: "active", unit: { id: "u1", name: "strip" }, sellingPrice: 60 };
  assert.deepEqual(posScanOutcome(null, "box"), { kind: "not_found" });
  assert.deepEqual(posScanOutcome({ ...match, productStatus: "inactive" }, "box"), { kind: "inactive" });
  assert.deepEqual(posScanOutcome({ ...match, sellingPrice: 0 }, "box"), { kind: "price_not_set" });
  assert.deepEqual(posScanOutcome(match, "box"), { kind: "pick", pick: { productId: "p1", name: "Amoxil", unitId: "u1", unitName: "strip", unitPrice: 60 } });
  assert.deepEqual(posScanOutcome({ ...match, unit: null, sellingPrice: 500 }, "box"), { kind: "pick", pick: { productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500 } });
  const picked = posScanOutcome(match, "box");
  assert.equal(picked.kind === "pick" && addToPosCart(EMPTY_POS_CART, picked.pick).ok, true);
});

test("every outcome that is not a pick has a message, in both languages", () => {
  for (const language of ["ar", "en"] as const) {
    assert.equal(posScanMessage({ kind: "not_found" }, language), posSearchWords(language).codeNotFound);
    assert.equal(posScanMessage({ kind: "inactive" }, language), posSearchWords(language).inactive);
    assert.equal(posScanMessage({ kind: "price_not_set" }, language), posSearchWords(language).priceNotSet);
    assert.equal(posScanMessage({ kind: "pick", pick: { productId: "p", name: "n", unitId: null, unitName: "u", unitPrice: 1 } }, language), "");
  }
});
