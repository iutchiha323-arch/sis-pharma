#!/usr/bin/env bash
# Task 4.22.2: the LOGIC of finding what to sell on the POS screen (no screen): reading what is typed or scanned (code or words), the rows of the
# search result, the choice of the pack, what a scanned code means, and the words. Pure logic in the UI package, no database.
# New: packages/ui/src/pos-search.ts, packages/ui/test/pos-search.test.ts. Small edits: packages/ui/src/index.ts (one export line), docs/ARCHITECTURE.md (notes).
# The core, the schema, the access policy and every screen are NOT changed. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/ui/src/pos-cart.ts "Finish and commit 4.22.1 first."
need packages/core/src/product-units.ts "Are you in the repo root?"
need packages/ui/src/index.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/ui/src/pos-cart.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.22.1 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.22.1: logic of the sale cart (add, merge, quantity, remove, figures, input for createSale)"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/4 new files"
cat > packages/ui/src/pos-search.ts <<'SIS_TS_EOF'
// Task 4.22.2. The LOGIC of finding what to sell on the POS screen, with no screen: what the cashier typed or scanned (a code or words), the rows of the
// search result, the choice of the pack (box or strip...), what a scanned code means, and the words. Pure: nothing here reads the database, the clock or the
// permissions, and nothing throws. The searching and the lookup of a code are done by the core (`searchProducts`, `findProductByBarcode`, `getProductPackaging`);
// the screen of 4.22.3 calls them with what this file decides.
//
// Rules kept here (a test compares the reading of a code with `checkBarcode` of @sis/core):
//  - What is typed is cleaned the way the core cleans a barcode: digits of any script become 0-9, spaces go, letters become capitals. It is a CODE when it is one
//    word of 3 to 64 characters of letters, digits and . - _ / + % $ that holds at least one digit; anything else (a name, Arabic letters, several words) is TEXT.
//    A damaged code (a wrong check digit) is still a code: it is looked up and simply not found, never an error (as `findProductByBarcode` does).
//  - A code that is not found is searched as text: a pharmacy's own SKU may look like a code. So `code` always comes with the `query` to fall back to.
//  - The search result lists inactive products too, but they cannot be picked (`selectable` false, with a note): the cashier sees why a product is missing.
//  - A product with only the base unit is picked at once; with packs, the cashier chooses. A unit with no selling price (0) cannot be chosen.
//  - A scanned code of an inactive product, or of a unit with no price, is refused with its own outcome; the cart (4.22.1) refuses them too.
//  - Not here (on purpose): the screen (4.22.3), calling the core and the cart (4.22.3), the save button and the errors of the core (4.22.4), the camera and external
//    scanner (11.2, 11.3), stock quantities in the result (the core refuses what is short when it saves).
import { formatCashAmount } from "./cash-drawer.ts";
import type { PosPick } from "./pos-cart.ts";
import type { AppLanguage } from "./rtl.ts";

/** How many products the search asks the core for. */
export const POS_SEARCH_LIMIT = 20;
/** How long the screen waits after the last key before it searches, in milliseconds. */
export const POS_SEARCH_DELAY_MS = 250;
/** The same length limits as BARCODE_MIN and BARCODE_MAX of @sis/core (a test compares them). */
export const POS_CODE_MIN = 3;
export const POS_CODE_MAX = 64;

export type PosInput =
  | { readonly kind: "empty" }
  /** One word that looks like a code. `code` is the cleaned code to look up; `query` is the text to search if no product has that code. */
  | { readonly kind: "code"; readonly code: string; readonly query: string }
  | { readonly kind: "text"; readonly query: string };

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;
const CODE_SHAPE = /^[A-Z0-9][A-Z0-9._/+%$-]*$/;

/** Reads what was typed or scanned. Never throws; a value that is not text is empty. */
export function readPosInput(input: unknown): PosInput {
  if (typeof input !== "string") return { kind: "empty" };
  const query = input.normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (query === "") return { kind: "empty" };
  const code = query.replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660)).replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0)).toUpperCase();
  if (!code.includes(" ") && code.length >= POS_CODE_MIN && code.length <= POS_CODE_MAX && CODE_SHAPE.test(code) && /\d/.test(code)) return { kind: "code", code, query };
  return { kind: "text", query };
}

// ---------------------------------------------------------------- the rows of the result

/** The part of `ProductSummary` of @sis/core that is shown. */
export interface PosProductLike {
  readonly id: string;
  readonly sku: string;
  readonly name: string;
  readonly baseUnit: string;
  readonly category: string | null;
  readonly status: string;
}
export interface PosSearchRow {
  readonly productId: string;
  readonly title: string;
  /** SKU and category, joined for reading. */
  readonly subtitle: string;
  readonly baseUnit: string;
  /** False for an inactive product: it is shown, with `note`, but cannot be picked. */
  readonly selectable: boolean;
  /** Empty when there is nothing to say. */
  readonly note: string;
}

export function posSearchRows(items: readonly PosProductLike[], language: AppLanguage): PosSearchRow[] {
  const words = posSearchWords(language);
  return items.map((p) => {
    const selectable = p.status === "active";
    return {
      productId: p.id, title: p.name, subtitle: [p.sku, p.category].filter((part): part is string => typeof part === "string" && part !== "").join(" · "),
      baseUnit: p.baseUnit, selectable, note: selectable ? "" : words.inactive,
    };
  });
}

/** `` when everything is shown; otherwise a line telling the cashier to narrow the search. */
export function posMoreResultsText(shown: number, total: number, language: AppLanguage): string {
  if (!Number.isSafeInteger(shown) || !Number.isSafeInteger(total) || total <= shown) return "";
  const words = posSearchWords(language);
  return words.more.replace("{shown}", String(shown)).replace("{total}", String(total));
}

// ---------------------------------------------------------------- the choice of the pack

/** The part of `ProductPackaging` of @sis/core that is needed to choose. `units` come smallest first and include inactive ones. */
export interface PosChoicesSource {
  readonly productId: string;
  readonly productName: string;
  readonly productStatus: string;
  readonly baseUnit: string;
  readonly baseSellingPrice: number;
  readonly units: readonly { readonly id: string; readonly name: string; readonly factor: number; readonly sellingPrice: number; readonly status: string }[];
}
export interface PosPackChoice {
  /** null: the base unit. */
  readonly unitId: string | null;
  /** `box` or `strip ×10`. */
  readonly label: string;
  readonly priceText: string;
  /** False when the unit has no selling price (0): it is shown but cannot be chosen. */
  readonly selectable: boolean;
  /** What goes into the cart; null when not selectable. */
  readonly pick: PosPick | null;
}

/** The base unit first, then every ACTIVE pack in the order given. Empty for an inactive product. */
export function posPackChoices(source: PosChoicesSource): PosPackChoice[] {
  if (source.productStatus !== "active") return [];
  const make = (unitId: string | null, name: string, factor: number, price: number): PosPackChoice => {
    const selectable = Number.isSafeInteger(price) && price > 0;
    return {
      unitId, label: factor > 1 ? `${name} ×${factor}` : name, priceText: formatCashAmount(price), selectable,
      pick: selectable ? { productId: source.productId, name: source.productName, unitId, unitName: name, unitPrice: price } : null,
    };
  };
  const choices = [make(null, source.baseUnit, 1, source.baseSellingPrice)];
  for (const unit of source.units) if (unit.status === "active") choices.push(make(unit.id, unit.name, unit.factor, unit.sellingPrice));
  return choices;
}

/** The pick to use at once: when there is exactly ONE choice (only the base unit) and it can be chosen. Otherwise null and the cashier chooses. */
export function posAutoPick(choices: readonly PosPackChoice[]): PosPick | null {
  return choices.length === 1 ? (choices[0]?.pick ?? null) : null;
}

// ---------------------------------------------------------------- what a scanned code means

/** The part of `BarcodeMatch` of @sis/core that is needed. */
export interface PosScanMatchLike {
  readonly productId: string;
  readonly productName: string;
  readonly productStatus: string;
  readonly unit: { readonly id: string; readonly name: string } | null;
  readonly sellingPrice: number;
}
export type PosScanOutcome =
  /** No product has this code: search the text instead. */
  | { readonly kind: "not_found" }
  | { readonly kind: "inactive" }
  | { readonly kind: "price_not_set" }
  | { readonly kind: "pick"; readonly pick: PosPick };

/** `baseUnitName` is the name of the base unit of the product (the screen has it from the search result), used when the code is of the base unit. */
export function posScanOutcome(match: PosScanMatchLike | null, baseUnitName: string): PosScanOutcome {
  if (match === null) return { kind: "not_found" };
  if (match.productStatus !== "active") return { kind: "inactive" };
  if (!Number.isSafeInteger(match.sellingPrice) || match.sellingPrice <= 0) return { kind: "price_not_set" };
  const unit = match.unit;
  return {
    kind: "pick",
    pick: { productId: match.productId, name: match.productName, unitId: unit === null ? null : unit.id, unitName: unit === null ? baseUnitName : unit.name, unitPrice: match.sellingPrice },
  };
}

// ---------------------------------------------------------------- words

const AR = {
  placeholder: "ابحث بالاسم أو الرمز، أو امسح الباركود",
  search: "بحث",
  noResults: "لا توجد منتجات مطابقة.",
  codeNotFound: "لا يوجد منتج بهذا الباركود.",
  inactive: "هذا المنتج غير مفعّل ولا يمكن بيعه.",
  priceNotSet: "لا يوجد سعر بيع لهذه الوحدة.",
  chooseUnit: "اختر الوحدة",
  more: "تظهر أول {shown} من {total} نتيجة. دقّق البحث.",
};

const EN: typeof AR = {
  placeholder: "Search by name or code, or scan a barcode",
  search: "Search",
  noResults: "No matching products.",
  codeNotFound: "No product has this barcode.",
  inactive: "This product is inactive and cannot be sold.",
  priceNotSet: "This unit has no selling price.",
  chooseUnit: "Choose the unit",
  more: "Showing the first {shown} of {total} results. Narrow the search.",
};

export type PosSearchWords = typeof AR;

export function posSearchWords(language: AppLanguage): PosSearchWords {
  return language === "en" ? EN : AR;
}

/** The message for a scan outcome that is not a pick; a pick has none (empty text). */
export function posScanMessage(outcome: PosScanOutcome, language: AppLanguage): string {
  const words = posSearchWords(language);
  switch (outcome.kind) {
    case "not_found": return words.codeNotFound;
    case "inactive": return words.inactive;
    case "price_not_set": return words.priceNotSet;
    case "pick": return "";
  }
}
SIS_TS_EOF
cat > packages/ui/test/pos-search.test.ts <<'SIS_TEST_EOF'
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
SIS_TEST_EOF
echo "pos-search.ts and pos-search.test.ts written"

echo "== 2/4 small edits"
if grep -q 'pos-search' packages/ui/src/index.ts; then
  echo "index.ts: export already there"
else
  [ -n "$(tail -c1 packages/ui/src/index.ts)" ] && echo >> packages/ui/src/index.ts
  echo 'export * from "./pos-search.ts";' >> packages/ui/src/index.ts
  echo "index.ts: export added"
fi
if grep -q '4.22.2 adds `packages/ui/src/pos-search.ts`' docs/ARCHITECTURE.md; then
  echo "ARCHITECTURE.md: notes already there"
else
  [ -n "$(tail -c1 docs/ARCHITECTURE.md)" ] && echo >> docs/ARCHITECTURE.md
  cat >> docs/ARCHITECTURE.md <<'SIS_NOTES_EOF'
- 4.22.2 adds `packages/ui/src/pos-search.ts` (exported from `@sis/ui`), PURE like 4.22.1: the logic of finding what to sell, with no screen. `readPosInput(text)` cleans what was typed or scanned the way the core cleans a barcode (digits of any script to 0-9, spaces out, capitals) and gives `empty`, `code` (ONE word of 3 to 64 characters with at least one digit, with `code` to look up and `query` to fall back to) or `text`; a damaged code (wrong check digit) is still a code, looked up and not found, never an error; a code not found is searched as text (a pharmacy SKU may look like a code); a code typed with inner spaces is text here although the core would join it (on purpose). `posSearchRows` turns `ProductSummary` rows into rows (inactive products are shown but not selectable, with a note), `posMoreResultsText` tells the cashier to narrow a long result (`POS_SEARCH_LIMIT` 20, `POS_SEARCH_DELAY_MS` 250). `posPackChoices(packaging)` lists the base unit then every ACTIVE pack of `ProductPackaging` (a unit with price 0 is shown but not selectable); `posAutoPick` picks at once when there is only the base unit, otherwise the cashier chooses. `posScanOutcome(match, baseUnitName)` turns a `BarcodeMatch` of `findProductByBarcode` into `not_found`, `inactive`, `price_not_set` or a `pick`; `posScanMessage` gives the words. Words in Arabic and English: `posSearchWords`. Tests: `packages/ui/test/pos-search.test.ts` (they compare the code reading and the length limits with `checkBarcode` of the core). Not done here (on purpose): the screen and the calls to the core and the cart (4.22.3), the save button and the errors of the core (4.22.4), the camera and external scanner (11.2, 11.3), stock quantities in the result. NOT verified: any screen. The core and the schema are NOT changed.
SIS_NOTES_EOF
  echo "ARCHITECTURE.md: notes added"
fi

NEW_LOG=/tmp/sis-4222-new.log; UI_LOG=/tmp/sis-4222-ui.log; TSC_UI=/tmp/sis-4222-tsc-ui.log
OK_NEW="NO"; OK_UI="NO"; OK_TC="NO"
if [ -d node_modules ]; then
  echo "== 3/4 new tests (logic of search and scan)"
  ( cd packages/ui && timeout 200 node --experimental-strip-types --test test/pos-search.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Failing tests:"; grep -E "^not ok|error:|expected:|actual:" "$NEW_LOG" | head -n 30 || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/4 all @sis/ui tests, then typecheck"
  ( timeout 290 pnpm --filter @sis/ui test > "$UI_LOG" 2>&1 ) && OK_UI="YES" || { echo "ui tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$UI_LOG" | head -n 20 || true; echo "(details: $UI_LOG)"; }
  [ "$OK_UI" = "YES" ] && { echo "ui tests OK"; grep -E "^# (tests|pass|fail)" "$UI_LOG" || true; }
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$TSC_UI" 2>&1 ) && OK_TC="YES" || { echo "typecheck ui FAILED. First lines:"; head -n 20 "$TSC_UI" || true; echo "(details: $TSC_UI)"; }
  [ "$OK_TC" = "YES" ] && echo "typecheck ui OK"
else
  OK_NEW="SKIPPED"; OK_UI="SKIPPED"; OK_TC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.22.2: new tests=$OK_NEW | all ui tests=$OK_UI | typecheck ui=$OK_TC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_TC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.22.2: logic of product search and barcode scan for the sale screen"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
