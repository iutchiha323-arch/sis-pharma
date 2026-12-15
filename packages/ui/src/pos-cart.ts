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
