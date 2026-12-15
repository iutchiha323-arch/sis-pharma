#!/usr/bin/env bash
# Task 4.22.1: the LOGIC of the sale cart (no screen): adding and merging products and packs, the typed quantity, removing, the figures,
# what is sent to createSale (no price), picking from a product or a scanned code, and the words. Pure logic in the UI package, no database.
# New: packages/ui/src/pos-cart.ts, packages/ui/test/pos-cart.test.ts. Small edits: packages/ui/src/index.ts (one export line), docs/ARCHITECTURE.md (notes).
# The core, the schema, the access policy and every screen are NOT changed. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/sale-save.ts "Finish and commit 4.21 first."
need packages/core/src/sale-totals.ts "Finish and commit 4.20 first."
need packages/ui/src/cash-drawer.ts "Are you in the repo root?"
need packages/ui/src/index.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/core/src/sale-save.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.21 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.21: save a sale and take stock by FEFO in one transaction"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/4 new files"
cat > packages/ui/src/pos-cart.ts <<'SIS_TS_EOF'
// Task 4.22.1. The LOGIC of the sale cart (سلة البيع) of the POS screen, with no screen: adding a product or a pack, merging the same one, reading a typed
// quantity, removing, the figures shown on the screen, the words, and the input given to `createSale` of @sis/core (4.21). Pure: nothing here reads the
// database, the clock or the permissions, and nothing throws.
//
// Rules kept here (a test compares the limits and the figures with @sis/core):
//  - A line is a product and a chosen pack (`unitId`; null = the base unit). The same product in the same pack is ONE line: adding it again adds to its quantity.
//    The same product in another pack is another line. The order of lines is the order they were first added.
//  - The quantity is a whole number from 1 (of the chosen pack). Zero is refused (to remove a line, remove it). Digits of any script are read.
//  - The PRICE on a line is for showing only (it came from the database when the product was picked). It is NEVER sent: `cartToSaleInput` holds no price, because
//    the core reads the price again inside the sale transaction, so a cashier cannot change it. A product whose price is 0 cannot be picked (`price_not_set`).
//  - Limits are the ones of the core: 200 lines, 1,000,000 of a unit, 1,000,000,000,000 for an amount.
//  - Discount, tax, stock and the customer are not here (they are decided by the core at saving; the screen shows them in 4.22.3 and 4.22.4).
//  - Not here (on purpose): the search and barcode screen logic (4.22.2), the screen (4.22.3), the save button and the errors of the core (4.22.4), payments (4.23).
import { parseMoneyText } from "./cash-drawer.ts";
import type { AppLanguage } from "./rtl.ts";

/** The same numbers as SALE_LINES_MAX, SALE_UNIT_QUANTITY_MAX and SALE_MONEY_MAX of @sis/core (a test compares them). */
export const POS_LINES_MAX = 200;
export const POS_QUANTITY_MAX = 1_000_000;
export const POS_MONEY_MAX = 1_000_000_000_000;

export type PosCartCode = "pick_invalid" | "price_not_set" | "lines_full" | "quantity_invalid" | "quantity_too_large" | "line_not_found";

export interface PosPick {
  readonly productId: string;
  readonly name: string;
  /** null: the base unit. */
  readonly unitId: string | null;
  readonly unitName: string;
  /** Price of ONE of this unit, from the database; for showing only. */
  readonly unitPrice: number;
}
export interface PosCartLine extends PosPick {
  /** `productId` and the pack: the same pair is the same line. */
  readonly key: string;
  readonly quantity: number;
}
export type PosCart = readonly PosCartLine[];
export type PosCartResult = { readonly ok: true; readonly cart: PosCart; readonly key: string } | { readonly ok: false; readonly code: PosCartCode };

export const EMPTY_POS_CART: PosCart = [];

export function posLineKey(productId: string, unitId: string | null): string {
  return `${productId}|${unitId ?? ""}`;
}

const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";
const isQuantity = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/** Adds `quantity` (default 1) of a picked product and pack. The same product and pack adds to its line. Never changes the cart it is given. */
export function addToPosCart(cart: PosCart, pick: PosPick, quantity = 1): PosCartResult {
  if (typeof pick !== "object" || pick === null || !isText(pick.productId) || !isText(pick.name) || !isText(pick.unitName)) return { ok: false, code: "pick_invalid" };
  if (pick.unitId !== null && !isText(pick.unitId)) return { ok: false, code: "pick_invalid" };
  if (typeof pick.unitPrice !== "number" || !Number.isSafeInteger(pick.unitPrice) || pick.unitPrice < 0) return { ok: false, code: "pick_invalid" };
  if (pick.unitPrice === 0) return { ok: false, code: "price_not_set" };
  if (!isQuantity(quantity)) return { ok: false, code: "quantity_invalid" };
  const key = posLineKey(pick.productId, pick.unitId);
  const at = cart.findIndex((line) => line.key === key);
  if (at === -1) {
    if (cart.length >= POS_LINES_MAX) return { ok: false, code: "lines_full" };
    if (quantity > POS_QUANTITY_MAX) return { ok: false, code: "quantity_too_large" };
    const line: PosCartLine = { key, productId: pick.productId, name: pick.name, unitId: pick.unitId, unitName: pick.unitName, unitPrice: pick.unitPrice, quantity };
    return { ok: true, cart: [...cart, line], key };
  }
  const old = cart[at] as PosCartLine;
  const total = old.quantity + quantity;
  if (total > POS_QUANTITY_MAX) return { ok: false, code: "quantity_too_large" };
  return { ok: true, cart: cart.map((line, i) => (i === at ? { ...line, quantity: total } : line)), key };
}

/** Sets the quantity of a line to a number typed as text (zero, a fraction, a minus sign or letters are refused; digits of any script are read). */
export function setPosLineQuantity(cart: PosCart, key: string, text: unknown): PosCartResult {
  const at = cart.findIndex((line) => line.key === key);
  if (at === -1) return { ok: false, code: "line_not_found" };
  const read = parseMoneyText(text);
  if (!read.ok) return { ok: false, code: read.code === "too_large" ? "quantity_too_large" : "quantity_invalid" };
  if (read.value > POS_QUANTITY_MAX) return { ok: false, code: "quantity_too_large" };
  return { ok: true, cart: cart.map((line, i) => (i === at ? { ...line, quantity: read.value } : line)), key };
}

/** Removes one line. An unknown key is `line_not_found`. */
export function removePosLine(cart: PosCart, key: string): PosCartResult {
  if (!cart.some((line) => line.key === key)) return { ok: false, code: "line_not_found" };
  return { ok: true, cart: cart.filter((line) => line.key !== key), key };
}

/** Quantity x price of a line, or null when the figure is too big to be a valid amount. */
export function posLineGross(line: Pick<PosCartLine, "quantity" | "unitPrice">): number | null {
  const gross = line.quantity * line.unitPrice;
  return Number.isSafeInteger(gross) && gross <= POS_MONEY_MAX ? gross : null;
}

/** The sum of the lines (before any discount or tax, as `subtotal` of 4.20), or null when a line or the sum is too big. An empty cart is 0. */
export function posSubtotal(cart: PosCart): number | null {
  let sum = 0;
  for (const line of cart) {
    const gross = posLineGross(line);
    if (gross === null) return null;
    sum += gross;
    if (!Number.isSafeInteger(sum) || sum > POS_MONEY_MAX) return null;
  }
  return sum;
}

/** Whether the cart can be sent: at least one line and every figure inside the limits. */
export function posCartReady(cart: PosCart): boolean {
  return cart.length >= 1 && cart.length <= POS_LINES_MAX && posSubtotal(cart) !== null;
}

/** The same shape as NewSale of @sis/core, for the lines only. NO price, discount or tax: the core reads the price itself. Left out of it: the customer and the invoice number. */
export interface PosSaleInput {
  readonly lines: readonly { readonly productId: string; readonly unitId: string | null; readonly unitQuantity: number }[];
}
export function cartToSaleInput(cart: PosCart): PosSaleInput {
  return { lines: cart.map((line) => ({ productId: line.productId, unitId: line.unitId, unitQuantity: line.quantity })) };
}

// ---------------------------------------------------------------- picking from what the core gives (structural, a test checks the shapes)

/** The part of `ProductPackaging` of @sis/core that is needed to pick. */
export interface PosPackagingLike {
  readonly productId: string;
  readonly productName: string;
  readonly productStatus: string;
  readonly baseUnit: string;
  readonly baseSellingPrice: number;
  readonly units: readonly { readonly id: string; readonly name: string; readonly sellingPrice: number; readonly status: string }[];
}
/** What the cashier picks from a product: the base unit (`unitId` null) or one active pack. Null when the product or the pack is inactive or not found. */
export function pickFromPackaging(packaging: PosPackagingLike, unitId: string | null): PosPick | null {
  if (packaging.productStatus !== "active") return null;
  if (unitId === null) return { productId: packaging.productId, name: packaging.productName, unitId: null, unitName: packaging.baseUnit, unitPrice: packaging.baseSellingPrice };
  const unit = packaging.units.find((u) => u.id === unitId);
  if (unit === undefined || unit.status !== "active") return null;
  return { productId: packaging.productId, name: packaging.productName, unitId: unit.id, unitName: unit.name, unitPrice: unit.sellingPrice };
}

/** The part of `BarcodeMatch` of @sis/core that is needed to pick. */
export interface PosBarcodeLike {
  readonly productId: string;
  readonly productName: string;
  readonly productStatus: string;
  readonly unit: { readonly id: string; readonly name: string } | null;
  readonly sellingPrice: number;
}
/** What a scanned code puts in the cart: the product and the scanned pack at its price. `baseUnitName` is the name of the base unit when the code is of the base unit. */
export function pickFromBarcode(match: PosBarcodeLike, baseUnitName: string): PosPick | null {
  if (match.productStatus !== "active") return null;
  return {
    productId: match.productId, name: match.productName, unitId: match.unit === null ? null : match.unit.id,
    unitName: match.unit === null ? baseUnitName : match.unit.name, unitPrice: match.sellingPrice,
  };
}

// ---------------------------------------------------------------- words

const AR = {
  title: "سلة البيع",
  empty: "السلة فارغة. ابحث عن منتج أو امسح الباركود.",
  product: "المنتج",
  unit: "الوحدة",
  quantity: "الكمية",
  price: "السعر",
  lineTotal: "المجموع",
  subtotal: "إجمالي المنتجات",
  lines: "عدد البنود",
  add: "إضافة",
  remove: "حذف",
  clear: "تفريغ السلة",
  errors: {
    pick_invalid: "تعذّرت إضافة هذا المنتج. أعد اختياره.",
    price_not_set: "لا يوجد سعر بيع لهذا المنتج. حدّد سعره أولاً.",
    lines_full: "بلغت السلة أقصى عدد من البنود.",
    quantity_invalid: "الكمية يجب أن تكون عدداً صحيحاً من 1 فأكثر.",
    quantity_too_large: "الكمية كبيرة أكثر من اللازم.",
    line_not_found: "هذا البند لم يعد في السلة.",
  } as Record<PosCartCode, string>,
};

const EN: typeof AR = {
  title: "Sale cart",
  empty: "The cart is empty. Search for a product or scan a barcode.",
  product: "Product",
  unit: "Unit",
  quantity: "Quantity",
  price: "Price",
  lineTotal: "Total",
  subtotal: "Products total",
  lines: "Lines",
  add: "Add",
  remove: "Remove",
  clear: "Clear cart",
  errors: {
    pick_invalid: "This product could not be added. Pick it again.",
    price_not_set: "This product has no selling price. Set its price first.",
    lines_full: "The cart has reached the maximum number of lines.",
    quantity_invalid: "The quantity must be a whole number from 1 up.",
    quantity_too_large: "The quantity is too large.",
    line_not_found: "This line is no longer in the cart.",
  },
};

export type PosCartWords = typeof AR;

export function posCartWords(language: AppLanguage): PosCartWords {
  return language === "en" ? EN : AR;
}

/** The message for a cart code; a code that is not known gets the general one for a bad pick (never an empty text). */
export function posCartMessage(code: string | undefined, language: AppLanguage): string {
  const errors = posCartWords(language).errors as Record<string, string>;
  return (code === undefined ? undefined : errors[code]) ?? errors["pick_invalid"] ?? "";
}
SIS_TS_EOF
cat > packages/ui/test/pos-cart.test.ts <<'SIS_TEST_EOF'
// Task 4.22.1. The logic of the sale cart: adding and merging, the typed quantity, removing, the figures, what is sent to the core, picking, and the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addToPosCart, cartToSaleInput, EMPTY_POS_CART, pickFromBarcode, pickFromPackaging, POS_LINES_MAX, POS_MONEY_MAX, POS_QUANTITY_MAX, posCartMessage, posCartReady,
  posCartWords, posLineGross, posLineKey, posSubtotal, removePosLine, setPosLineQuantity, type PosCart, type PosPick,
} from "../src/index.ts";
// The rules of the core (no database): the cart must keep the same limits and give the same figures.
import { computeSaleTotals, SALE_LINES_MAX, SALE_MONEY_MAX, SALE_UNIT_QUANTITY_MAX } from "../../core/src/sale-totals.ts";

const pick = (id: string, unitId: string | null = null, price = 100, name = `P${id}`): PosPick => ({ productId: id, name, unitId, unitName: unitId === null ? "box" : "strip", unitPrice: price });
const add = (cart: PosCart, p: PosPick, quantity?: number): PosCart => {
  const r = addToPosCart(cart, p, quantity);
  assert.ok(r.ok, JSON.stringify(r));
  return r.cart;
};
const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

test("the limits are the ones of the core", () => {
  assert.equal(POS_LINES_MAX, SALE_LINES_MAX);
  assert.equal(POS_QUANTITY_MAX, SALE_UNIT_QUANTITY_MAX);
  assert.equal(POS_MONEY_MAX, SALE_MONEY_MAX);
});

test("both languages have the same words and every cart code has a message", () => {
  const ar = posCartWords("ar");
  const en = posCartWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors), Object.keys(ar.errors));
  assert.deepEqual(Object.keys(ar.errors), ["pick_invalid", "price_not_set", "lines_full", "quantity_invalid", "quantity_too_large", "line_not_found"]);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.equal(posCartWords("ar"), ar);
  assert.equal(posCartMessage("lines_full", "en"), en.errors.lines_full);
  assert.equal(posCartMessage("nothing", "ar"), ar.errors.pick_invalid);
  assert.equal(posCartMessage(undefined, "en"), en.errors.pick_invalid);
});

test("adding: a new product is a line; the same product and pack adds to its quantity; another pack is another line; order is the order of first adding", () => {
  let cart = add(EMPTY_POS_CART, pick("a"));
  cart = add(cart, pick("b"), 3);
  cart = add(cart, pick("a"), 2);
  cart = add(cart, pick("a", "u1", 40));
  assert.deepEqual(cart.map((l) => [l.key, l.quantity]), [[posLineKey("a", null), 3], [posLineKey("b", null), 3], [posLineKey("a", "u1"), 1]]);
  assert.notEqual(posLineKey("a", null), posLineKey("a", "u1"));
  assert.deepEqual(EMPTY_POS_CART, []);
});

test("adding never changes the cart it is given", () => {
  const before = add(EMPTY_POS_CART, pick("a"), 2);
  const snapshot = JSON.stringify(before);
  add(before, pick("a"), 5);
  add(before, pick("b"));
  assert.equal(JSON.stringify(before), snapshot);
});

test("adding refuses a bad pick, a price of 0, a bad quantity, a full cart and a quantity above the limit", () => {
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a", null, 0))), "price_not_set");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a", null, -5))), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a", null, 2.5))), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, { ...pick("a"), productId: "" })), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, { ...pick("a"), name: "  " })), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, { ...pick("a"), unitId: "" })), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, null as unknown as PosPick)), "pick_invalid");
  for (const q of [0, -1, 1.5, Number.NaN, Infinity]) assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a"), q)), "quantity_invalid", String(q));
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a"), POS_QUANTITY_MAX + 1)), "quantity_too_large");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a"), POS_QUANTITY_MAX)), "ok");
  const near = add(EMPTY_POS_CART, pick("a"), POS_QUANTITY_MAX);
  assert.equal(code(addToPosCart(near, pick("a"))), "quantity_too_large");
  let full: PosCart = EMPTY_POS_CART;
  for (let i = 0; i < POS_LINES_MAX; i += 1) full = add(full, pick(`p${i}`));
  assert.equal(full.length, POS_LINES_MAX);
  assert.equal(code(addToPosCart(full, pick("another"))), "lines_full");
  assert.equal(code(addToPosCart(full, pick("p0"))), "ok"); // an existing line can still grow
});

test("a typed quantity: digits of any script are read; zero, fractions, minus signs and letters are refused", () => {
  const cart = add(EMPTY_POS_CART, pick("a"));
  const key = posLineKey("a", null);
  const set = (text: unknown) => setPosLineQuantity(cart, key, text);
  const value = (text: unknown) => { const r = set(text); return r.ok ? r.cart[0]?.quantity : r.code; };
  assert.equal(value("5"), 5);
  assert.equal(value("٧"), 7);
  assert.equal(value(" 1,250 "), 1250);
  assert.equal(value(String(POS_QUANTITY_MAX)), POS_QUANTITY_MAX);
  assert.equal(value(String(POS_QUANTITY_MAX + 1)), "quantity_too_large");
  assert.equal(value("99999999999999999999"), "quantity_too_large");
  for (const bad of ["0", "٠", "", "  ", "2.5", "-3", "12a", "abc", undefined, null, 5]) assert.equal(value(bad), "quantity_invalid", String(bad));
  assert.equal(code(setPosLineQuantity(cart, "missing", "3")), "line_not_found");
  assert.equal(cart[0]?.quantity, 1, "the cart it was given is not changed");
});

test("removing a line, and an unknown line", () => {
  let cart = add(EMPTY_POS_CART, pick("a"));
  cart = add(cart, pick("b"));
  const r = removePosLine(cart, posLineKey("a", null));
  assert.ok(r.ok);
  assert.deepEqual(r.cart.map((l) => l.productId), ["b"]);
  assert.equal(code(removePosLine(cart, "missing")), "line_not_found");
  assert.equal(cart.length, 2);
});

test("figures: a line is quantity x price; the subtotal is the sum and equals `subtotal` of 4.20; too big is null", () => {
  let cart = add(EMPTY_POS_CART, pick("a", null, 125), 3);
  cart = add(cart, pick("b", "u1", 40), 7);
  assert.equal(posLineGross(cart[0] as never), 375);
  assert.equal(posSubtotal(cart), 655);
  assert.equal(posSubtotal(EMPTY_POS_CART), 0);
  const totals = computeSaleTotals(cart.map((l) => ({ unitQuantity: l.quantity, unitPrice: l.unitPrice })));
  assert.equal(posSubtotal(cart), totals.subtotal);
  assert.equal(posLineGross({ quantity: POS_QUANTITY_MAX, unitPrice: POS_MONEY_MAX }), null);
  assert.equal(posLineGross({ quantity: 1, unitPrice: POS_MONEY_MAX }), POS_MONEY_MAX);
  const big = add(add(EMPTY_POS_CART, pick("a", null, POS_MONEY_MAX)), pick("b", null, 1));
  assert.equal(posSubtotal(big), null);
  assert.equal(posCartReady(big), false);
});

test("the cart is ready when it has a line and every figure is valid", () => {
  assert.equal(posCartReady(EMPTY_POS_CART), false);
  assert.equal(posCartReady(add(EMPTY_POS_CART, pick("a"))), true);
});

test("what is sent to the core holds the product, the pack and the quantity: NO price, discount, tax, name or customer", () => {
  let cart = add(EMPTY_POS_CART, pick("a", null, 125), 3);
  cart = add(cart, pick("b", "u1", 40), 7);
  const input = cartToSaleInput(cart);
  assert.deepEqual(input, { lines: [{ productId: "a", unitId: null, unitQuantity: 3 }, { productId: "b", unitId: "u1", unitQuantity: 7 }] });
  assert.deepEqual(Object.keys(input), ["lines"]);
  for (const line of input.lines) assert.deepEqual(Object.keys(line).sort(), ["productId", "unitId", "unitQuantity"]);
  assert.deepEqual(cartToSaleInput(EMPTY_POS_CART), { lines: [] });
});

test("picking from a product's packaging: the base unit or an active pack; an inactive product or pack, or an unknown pack, gives nothing", () => {
  const packaging = {
    productId: "p1", productName: "Amoxil", productStatus: "active", baseUnit: "box", baseSellingPrice: 500,
    units: [{ id: "u1", name: "strip", sellingPrice: 60, status: "active" }, { id: "u2", name: "old", sellingPrice: 10, status: "inactive" }],
  };
  assert.deepEqual(pickFromPackaging(packaging, null), { productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500 });
  assert.deepEqual(pickFromPackaging(packaging, "u1"), { productId: "p1", name: "Amoxil", unitId: "u1", unitName: "strip", unitPrice: 60 });
  assert.equal(pickFromPackaging(packaging, "u2"), null);
  assert.equal(pickFromPackaging(packaging, "nope"), null);
  assert.equal(pickFromPackaging({ ...packaging, productStatus: "inactive" }, null), null);
});

test("picking from a scanned code: the scanned pack at its price; the base unit takes the base unit's name; an inactive product gives nothing", () => {
  const match = { productId: "p1", productName: "Amoxil", productStatus: "active", unit: { id: "u1", name: "strip" }, sellingPrice: 60 };
  assert.deepEqual(pickFromBarcode(match, "box"), { productId: "p1", name: "Amoxil", unitId: "u1", unitName: "strip", unitPrice: 60 });
  assert.deepEqual(pickFromBarcode({ ...match, unit: null, sellingPrice: 500 }, "box"), { productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500 });
  assert.equal(pickFromBarcode({ ...match, productStatus: "inactive" }, "box"), null);
});
SIS_TEST_EOF
echo "pos-cart.ts and pos-cart.test.ts written"

echo "== 2/4 small edits"
if grep -q 'pos-cart' packages/ui/src/index.ts; then
  echo "index.ts: export already there"
else
  [ -n "$(tail -c1 packages/ui/src/index.ts)" ] && echo >> packages/ui/src/index.ts
  echo 'export * from "./pos-cart.ts";' >> packages/ui/src/index.ts
  echo "index.ts: export added"
fi
if grep -q '4.22.1 adds `packages/ui/src/pos-cart.ts`' docs/ARCHITECTURE.md; then
  echo "ARCHITECTURE.md: notes already there"
else
  [ -n "$(tail -c1 docs/ARCHITECTURE.md)" ] && echo >> docs/ARCHITECTURE.md
  cat >> docs/ARCHITECTURE.md <<'SIS_NOTES_EOF'
- 4.22 (the POS screen) is split into five small tasks: 4.22.1 the logic of the cart (this one), 4.22.2 the logic of searching a product and reading a scanned code for the sale screen, 4.22.3 the screen (cart, search, totals; it saves nothing), 4.22.4 the save button that calls `createSale` and shows its errors, 4.22.5 checks and notes.
- 4.22.1 adds `packages/ui/src/pos-cart.ts` (exported from `@sis/ui`), PURE: no database, no clock, no permission check, nothing throws. A cart line is a product and a chosen pack (`unitId`, null = base unit); the same product in the same pack is ONE line (adding again adds to its quantity), another pack is another line, and the order is the order of first adding. `addToPosCart`, `setPosLineQuantity` (a typed quantity: whole number from 1, digits of any script, zero is refused), `removePosLine` return `{ ok, cart, key }` or `{ ok: false, code }` and never change the cart they are given. Codes: `pick_invalid`, `price_not_set` (a price of 0 cannot be picked), `lines_full`, `quantity_invalid`, `quantity_too_large`, `line_not_found`. Limits equal the core's (200 lines, 1,000,000 of a unit, 1,000,000,000,000 an amount; a test compares them). `posLineGross`, `posSubtotal` (equals `subtotal` of 4.20; null when too big), `posCartReady`. `cartToSaleInput(cart)` gives `{ lines: [{ productId, unitId, unitQuantity }] }` for `createSale` of 4.21: NO price, discount, tax or name, because the core reads the price again inside the sale transaction (the price on a cart line is for showing only). `pickFromPackaging` (base unit or an active pack of `ProductPackaging`) and `pickFromBarcode` (a `BarcodeMatch` of `findProductByBarcode`, at the scanned pack's price) give nothing for an inactive product or pack. Words in Arabic and English: `posCartWords`, `posCartMessage`. Tests: `packages/ui/test/pos-cart.test.ts`. Not done here (on purpose): search and barcode reading logic (4.22.2), the screen (4.22.3), the save button, the customer, the discount and the errors of the core (4.22.4), payments (4.23). NOT verified: any screen (there is none yet). The core and the schema are NOT changed.
SIS_NOTES_EOF
  echo "ARCHITECTURE.md: notes added"
fi

NEW_LOG=/tmp/sis-4221-new.log; UI_LOG=/tmp/sis-4221-ui.log; TSC_UI=/tmp/sis-4221-tsc-ui.log
OK_NEW="NO"; OK_UI="NO"; OK_TC="NO"
if [ -d node_modules ]; then
  echo "== 3/4 new tests (logic of the cart)"
  ( cd packages/ui && timeout 200 node --experimental-strip-types --test test/pos-cart.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Failing tests:"; grep -E "^not ok|error:|expected:|actual:" "$NEW_LOG" | head -n 30 || true; echo "(details: $NEW_LOG)"; }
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
echo "RESULT 4.22.1: new tests=$OK_NEW | all ui tests=$OK_UI | typecheck ui=$OK_TC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_TC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.22.1: logic of the sale cart (add, merge, quantity, remove, figures, input for createSale)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
