// Task 4.20. Sale arithmetic (منطق البيع): subtotal, discount, tax and total of ONE sale. PURE: no database, no clock, no permission check, no stock.
// Saving the sale and taking stock by FEFO is 4.21; the screen is 4.22; payments are 4.23. This file only answers "how much?".
//
// Rules kept here (docs/SPEC.md rules 9 and 14, and the `sales` / `sale_items` CHECKs of migration 0001):
//  - Money is a whole number in the smallest unit of the currency. Nothing here uses fractions: a percentage is given in BASIS POINTS
//    (1 % = 100, 15 % = 1500, 100 % = 10000) and is turned into an amount with ONE rounding rule: half up, on integers (BigInt inside, so a big amount never loses a digit).
//  - A line is `unitQuantity x unitPrice - lineDiscount + lineTax` (the same CHECK `sale_items.line_total` holds). `unitPrice` is the price of ONE chosen unit.
//  - A line discount is an amount OR a percentage of the line (never both). The invoice discount is an amount OR a percentage of
//    `subtotal - line discounts` (never both).
//  - The invoice discount is SPLIT between the lines in proportion to what each line still costs after its own discount (largest remainder, ties to the
//    earlier line), so the parts add up to it exactly. The tax of a line is taken on what is left AFTER its own discount and its share of the
//    invoice discount: a discount never leaves tax charged on money that was not paid.
//  - Tax is added on top of the price (the price does NOT include tax). The rate is per line (0 = exempt, as many medicines are); the tax of a line is rounded
//    once, on that line; the invoice tax is the sum of the line taxes (so the invoice never differs from its lines).
//  - The invoice row keeps: `subtotal` = sum of `unitQuantity x unitPrice`; `discount` = line discounts + invoice discount; `tax` = sum of line taxes;
//    `total = subtotal - discount + tax` (the CHECK of `sales`). The invoice discount is NOT written into the lines (their CHECK has no place for it):
//    `lineTotal` of a line therefore does not include its share, and `sum(lineTotal) - invoiceDiscount = total`.
//  - A discount can never be more than what it is taken from; a total is never negative.
//  - Whether the person MAY give a discount (`sales.discount`) is checked when the sale is saved (4.21): `saleHasDiscount` tells whether the figures hold one.
//  - Errors carry a code only: never a typed amount.
//  - Not here (on purpose): tax-inclusive prices, rounding of the final total to a coin, the default tax rate setting, payments and change.

export const SALE_LINES_MAX = 200;
/** Largest money amount of one line, of a discount or of the whole sale (an extra zero typed by mistake is refused). */
export const SALE_MONEY_MAX = 1_000_000_000_000;
export const SALE_UNIT_QUANTITY_MAX = 1_000_000;
/** 100 % in basis points. */
export const SALE_BASIS_POINTS_MAX = 10_000;
export const SALE_DISCOUNT_PERMISSION = "sales.discount";

export type SaleTotalsErrorCode = "lines_invalid" | "quantity_invalid" | "price_invalid" | "discount_invalid" | "tax_invalid" | "amount_too_large";

export class SaleTotalsError extends Error {
  readonly code: SaleTotalsErrorCode;
  constructor(code: SaleTotalsErrorCode) {
    super(`sale totals error: ${code}`); // never include typed values
    this.name = "SaleTotalsError";
    this.code = code;
  }
}
const fail = (code: SaleTotalsErrorCode): SaleTotalsError => new SaleTotalsError(code);

/** A discount: a fixed amount, or a percentage in basis points. */
export type SaleDiscount =
  | { readonly kind: "amount"; readonly amount: number }
  | { readonly kind: "percent"; readonly basisPoints: number };

export interface SaleLineFigures {
  /** How many of the chosen unit: a whole number from 1. */
  unitQuantity: number;
  /** The price of ONE such unit (a whole number, may be 0). */
  unitPrice: number;
  /** Left out: no discount on this line. */
  discount?: SaleDiscount | undefined;
  /** Tax rate in basis points, 0 to 10000. Left out: 0 (no tax). */
  taxRateBasisPoints?: number | undefined;
}

export interface SaleLineTotals {
  /** `unitQuantity x unitPrice`. */
  gross: number;
  /** The line's own discount, as an amount: what `sale_items.discount` keeps. */
  discount: number;
  /** The line's share of the invoice discount (NOT stored in the line). */
  invoiceShare: number;
  /** `gross - discount - invoiceShare`: what the tax is taken on. */
  taxable: number;
  /** What `sale_items.tax` keeps. */
  tax: number;
  /** `gross - discount + tax`: what `sale_items.line_total` keeps. */
  lineTotal: number;
}

export interface SaleTotals {
  /** Sum of the gross amounts: what `sales.subtotal` keeps. */
  subtotal: number;
  /** Sum of the line discounts. */
  lineDiscounts: number;
  /** The discount on the whole invoice, as an amount. */
  invoiceDiscount: number;
  /** `lineDiscounts + invoiceDiscount`: what `sales.discount` keeps. */
  discount: number;
  /** Sum of the line taxes: what `sales.tax` keeps. */
  tax: number;
  /** `subtotal - discount + tax`: what `sales.total` keeps. */
  total: number;
  /** Per line, in the order given. */
  lines: SaleLineTotals[];
}

// ---------------------------------------------------------------- integer helpers

/** `value x basisPoints / 10000`, rounded half up, on integers. */
export function percentOf(value: number, basisPoints: number): number {
  if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(basisPoints) || basisPoints < 0 || basisPoints > SALE_BASIS_POINTS_MAX) throw fail("discount_invalid");
  return Number((BigInt(value) * BigInt(basisPoints) + 5000n) / 10000n);
}

function amountOf(value: unknown, code: SaleTotalsErrorCode): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw fail(code);
  if (value > SALE_MONEY_MAX) throw fail("amount_too_large");
  return value;
}

/** A discount turned into an amount, taken from `base`. An amount above `base` is refused. */
function discountAmount(discount: SaleDiscount | undefined, base: number): number {
  if (discount === undefined) return 0;
  if (typeof discount !== "object" || discount === null) throw fail("discount_invalid");
  let value: number;
  if (discount.kind === "amount") value = amountOf(discount.amount, "discount_invalid");
  else if (discount.kind === "percent") {
    if (typeof discount.basisPoints !== "number") throw fail("discount_invalid");
    value = percentOf(base, discount.basisPoints);
  } else throw fail("discount_invalid");
  if (value > base) throw fail("discount_invalid");
  return value;
}

/**
 * Splits `total` between `weights` in proportion, so the parts add up to `total` exactly (largest remainder; equal remainders go to the earlier
 * place). `total` must not be more than the sum of the weights (so a part is never more than its weight).
 */
export function splitProportionally(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!Number.isSafeInteger(total) || total < 0 || weights.some((w) => !Number.isSafeInteger(w) || w < 0) || total > sum) throw fail("discount_invalid");
  if (total === 0) return weights.map(() => 0);
  const bigTotal = BigInt(total);
  const bigSum = BigInt(sum);
  const parts = weights.map((w) => (bigTotal * BigInt(w)) / bigSum);
  const rests = weights.map((w) => (bigTotal * BigInt(w)) % bigSum);
  let left = Number(bigTotal - parts.reduce((a, b) => a + b, 0n));
  const order = weights.map((_, i) => i).sort((a, b) => (rests[a] === rests[b] ? a - b : (rests[a] as bigint) > (rests[b] as bigint) ? -1 : 1));
  for (const i of order) {
    if (left === 0) break;
    if (BigInt(weights[i] as number) > (parts[i] as bigint)) { parts[i] = (parts[i] as bigint) + 1n; left -= 1; } // never more than the weight itself
  }
  return parts.map((p) => Number(p));
}

// ---------------------------------------------------------------- the calculation

/**
 * The figures of a sale. Pure. Throws `SaleTotalsError`. The result satisfies, line by line and for the whole sale, the CHECKs of the `sales` and
 * `sale_items` tables (`line_total = unit_quantity x unit_price - discount + tax`, `total = subtotal - discount + tax`).
 */
export function computeSaleTotals(lines: readonly SaleLineFigures[], invoiceDiscount?: SaleDiscount): SaleTotals {
  if (!Array.isArray(lines) || lines.length < 1 || lines.length > SALE_LINES_MAX) throw fail("lines_invalid");
  const grosses: number[] = [];
  const discounts: number[] = [];
  const rates: number[] = [];
  let subtotal = 0;
  let lineDiscounts = 0;
  for (const line of lines) {
    if (typeof line !== "object" || line === null) throw fail("lines_invalid");
    if (typeof line.unitQuantity !== "number" || !Number.isSafeInteger(line.unitQuantity) || line.unitQuantity < 1 || line.unitQuantity > SALE_UNIT_QUANTITY_MAX) throw fail("quantity_invalid");
    const price = amountOf(line.unitPrice, "price_invalid");
    const gross = line.unitQuantity * price;
    if (!Number.isSafeInteger(gross) || gross > SALE_MONEY_MAX) throw fail("amount_too_large");
    const rate = line.taxRateBasisPoints ?? 0;
    if (typeof rate !== "number" || !Number.isSafeInteger(rate) || rate < 0 || rate > SALE_BASIS_POINTS_MAX) throw fail("tax_invalid");
    const discount = discountAmount(line.discount, gross);
    grosses.push(gross);
    discounts.push(discount);
    rates.push(rate);
    subtotal += gross;
    lineDiscounts += discount;
  }
  const netBeforeInvoice = grosses.map((g, i) => g - (discounts[i] as number));
  const extra = discountAmount(invoiceDiscount, subtotal - lineDiscounts);
  const shares = splitProportionally(extra, netBeforeInvoice);
  const out: SaleLineTotals[] = [];
  let tax = 0;
  for (const [i, gross] of grosses.entries()) {
    const discount = discounts[i] as number;
    const invoiceShare = shares[i] as number;
    const taxable = gross - discount - invoiceShare;
    const lineTax = percentOf(taxable, rates[i] as number);
    out.push({ gross, discount, invoiceShare, taxable, tax: lineTax, lineTotal: gross - discount + lineTax });
    tax += lineTax;
  }
  const discount = lineDiscounts + extra;
  const total = subtotal - discount + tax;
  if (![subtotal, discount, tax, total].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= SALE_MONEY_MAX * SALE_LINES_MAX)) throw fail("amount_too_large");
  return { subtotal, lineDiscounts, invoiceDiscount: extra, discount, tax, total, lines: out };
}

/** True when the figures hold any discount (so saving the sale needs `sales.discount`, checked in 4.21). */
export function saleHasDiscount(totals: Pick<SaleTotals, "discount">): boolean {
  return totals.discount > 0;
}
