// Task 4.23.1. The RULES of paying for a sale (طرق الدفع والدفع المقسم), with no database: which payment methods exist, how a payment split over
// several methods is checked, how the change is worked out, and what is left unpaid (a sale on account). PURE: no database, no clock, no permission
// check, nothing is stored. Saving the payment rows and the cash of the drawer is 4.23.2; the words and the screen are 4.23.3 and 4.23.4.
//
// Rules kept here (the `payments` table of 0001_initial.sql is the reference; a test compares the method list with its CHECK):
//  - Methods: cash, card, bank_transfer, wallet, other (the same five the table accepts). A payment is a method and a whole amount from 1: money is a whole number.
//  - A split payment is 1 to 10 lines. Lines of the SAME method are added into one (two cash lines are one cash amount); the order of first appearance is kept.
//  - What is handed over is `tendered` (the sum of the lines). When it is MORE than the total, the extra is CHANGE, and only CASH can give change: the extra
//    must not be larger than the cash handed over (`change_not_cash`). The change is taken out of the cash line, so the rows to record add up to exactly what
//    stayed with the pharmacy. A cash line reduced to nothing is not recorded (the table refuses an amount of 0).
//  - When it is LESS than the total, the rest is left on account (`remaining`), but ONLY when the sale has a customer (`hasCustomer`): without one the payment is
//    refused (`underpaid`; `payment_required` when nothing was paid at all). With a customer, nothing paid at all is a sale fully on account.
//  - A sale of total 0 (a full discount) needs no payment: no lines is fine, and any cash handed over is all returned as change.
//  - `status`: `paid` (nothing remains), `partial` (some paid, some remains), `on_account` (total above 0 and nothing paid).
//  - Never changes what it is given. Errors are `SalePaymentError` with a code (and the position of the line, from 0) only: never a typed value.
//
// Not here (on purpose): writing `payments` and the cash movement (4.23.2), the words and the screen (4.23.3, 4.23.4), a credit limit or a permission for
// selling on account (the customer table has no limit and the permission list has no such right: left for the owner to decide), settling a debt later (5.9),
// refunds (4.25), tax-inclusive prices and rounding the total to a coin (not done in 4.20 either).
import { SALE_LINES_MAX, SALE_MONEY_MAX } from "./sale-totals.ts";

/** The same list as the CHECK of `payments.method` (a test compares them). */
export const SALE_PAYMENT_METHODS = ["cash", "card", "bank_transfer", "wallet", "other"] as const;
export type SalePaymentMethod = (typeof SALE_PAYMENT_METHODS)[number];
/** The only method that can give change. */
export const SALE_CHANGE_METHOD: SalePaymentMethod = "cash";
/** How many payment lines a sale can be split over. */
export const SALE_PAYMENTS_MAX = 10;
/** The largest amount of one line and of a total: the largest total of a sale (200 lines of the largest line, as 4.20 allows). */
export const SALE_PAYMENT_MAX = SALE_MONEY_MAX * SALE_LINES_MAX;

export function isSalePaymentMethod(value: unknown): value is SalePaymentMethod {
  return typeof value === "string" && (SALE_PAYMENT_METHODS as readonly string[]).includes(value);
}

export type SalePaymentErrorCode =
  | "total_invalid" | "payments_invalid" | "too_many_payments" | "payment_invalid" | "method_invalid" | "amount_invalid" | "amount_too_large"
  | "payment_required" | "underpaid" | "change_not_cash";

export class SalePaymentError extends Error {
  readonly code: SalePaymentErrorCode;
  /** For the errors of one line: its position (from 0) in the request. Never a typed value. */
  readonly line: number | undefined;
  constructor(code: SalePaymentErrorCode, line?: number) {
    super(`sale payment error: ${code}`); // never include typed values
    this.name = "SalePaymentError";
    this.code = code;
    this.line = line;
  }
}
const fail = (code: SalePaymentErrorCode, line?: number): SalePaymentError => new SalePaymentError(code, line);

export interface SalePaymentInput {
  /** One of `SALE_PAYMENT_METHODS`. */
  method: string;
  /** A whole number from 1: what was handed over by this method. */
  amount: number;
}
export interface SalePaymentRequest {
  /** The total of the sale (`totals.total` of 4.20): a whole number from 0. */
  total: number;
  /** In the order the cashier gave them. May be empty (see the rules above). */
  payments: readonly SalePaymentInput[];
  /** True when the sale is tied to a customer: only then can part or all of the total stay unpaid. Left out: false. */
  hasCustomer?: boolean | undefined;
}
/** A payment row to record: the amount that STAYED with the pharmacy by this method (the change is already taken out of cash). */
export interface SalePaymentLine { method: SalePaymentMethod; amount: number }
export type SalePaymentStatus = "paid" | "partial" | "on_account";
export interface SalePaymentPlan {
  total: number;
  /** Everything handed over, change included. */
  tendered: number;
  /** Given back in cash. 0 when nothing is given back. */
  change: number;
  /** What stayed with the pharmacy: `tendered - change`; the sum of `lines`. */
  paid: number;
  /** What is left unpaid (a sale on account); 0 when fully paid. `paid + remaining = total`. */
  remaining: number;
  status: SalePaymentStatus;
  /** One row per method (merged, in order of first appearance), with the change taken out of cash; no row has an amount of 0. */
  lines: SalePaymentLine[];
  /** The cash that goes into the drawer: the amount of the cash row, or 0. */
  cashIn: number;
}

/**
 * Checks a split payment against the total of a sale and works out the change and what remains. Throws `SalePaymentError` (and nothing else) for: a total
 * that is not a whole number from 0, payments that are not a list or are more than 10, a line that is not an object, has an unknown method or an amount that
 * is not a whole number from 1 (or is above the limit), a payment that is missing or short for a sale without a customer, or change larger than the cash.
 */
export function planSalePayment(request: SalePaymentRequest): SalePaymentPlan {
  if (typeof request !== "object" || request === null) throw fail("payments_invalid");
  const { total, payments } = request;
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || total > SALE_PAYMENT_MAX) throw fail("total_invalid");
  if (!Array.isArray(payments)) throw fail("payments_invalid");
  if (payments.length > SALE_PAYMENTS_MAX) throw fail("too_many_payments");
  const hasCustomer = request.hasCustomer === true;

  // 1. check every line and add the lines of the same method together (the order of first appearance is kept)
  const byMethod = new Map<SalePaymentMethod, number>();
  let tendered = 0;
  for (const [index, raw] of payments.entries()) {
    if (typeof raw !== "object" || raw === null) throw fail("payment_invalid", index);
    const line = raw as Record<string, unknown>;
    const method = line["method"];
    if (!isSalePaymentMethod(method)) throw fail("method_invalid", index);
    const amount = line["amount"];
    if (typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 1) throw fail("amount_invalid", index);
    if (amount > SALE_PAYMENT_MAX) throw fail("amount_too_large", index);
    byMethod.set(method, (byMethod.get(method) ?? 0) + amount); // at most 10 lines of at most SALE_PAYMENT_MAX: always a safe integer
    tendered += amount;
  }

  // 2. nothing paid, or less than the total: on account (customer only); more than the total: change (cash only)
  if (tendered < total && !hasCustomer) throw fail(tendered === 0 ? "payment_required" : "underpaid");
  const change = tendered > total ? tendered - total : 0;
  const cash = byMethod.get(SALE_CHANGE_METHOD) ?? 0;
  if (change > cash) throw fail("change_not_cash");

  // 3. the rows to record: what stayed with the pharmacy, with the change taken out of cash
  const lines: SalePaymentLine[] = [];
  for (const [method, amount] of byMethod) {
    const kept = method === SALE_CHANGE_METHOD ? amount - change : amount;
    if (kept > 0) lines.push({ method, amount: kept });
  }
  const paid = tendered - change;
  const remaining = total - paid;
  const status: SalePaymentStatus = remaining === 0 ? "paid" : paid === 0 ? "on_account" : "partial";
  const cashIn = lines.find((l) => l.method === SALE_CHANGE_METHOD)?.amount ?? 0;
  return { total, tendered, change, paid, remaining, status, lines, cashIn };
}
