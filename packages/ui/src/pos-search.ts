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
