#!/usr/bin/env bash
# Task 4.23.1: the RULES of paying for a sale (payment methods, split payment, change, what stays on account), with no database and no screen.
# 4.23 is too big for one conversation, so it is split in five: 4.23.1 the pure rules (this one), 4.23.2 saving payments and cash inside createSale,
# 4.23.3 words and small decisions of the payment dialog, 4.23.4 the dialog on the POS screen, 4.23.5 checks and notes.
# New: packages/core/src/sale-payment.ts, packages/db/test/sale-payment.test.ts.
# Small edits: packages/core/src/index.ts (one export line), docs/ARCHITECTURE.md (notes).
# createSale, the schema, the access policy and every screen are NOT changed. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/sale-save.ts "Finish and commit 4.21 first."
need packages/core/src/sale-totals.ts "Are you in the repo root?"
need packages/core/src/index.ts "Are you in the repo root?"
need packages/db/schema/0001_initial.sql "Are you in the repo root?"
need packages/db/test/pos-flow.test.ts "Finish and commit 4.22.5 first."
need docs/ARCHITECTURE.md "Are you in the repo root?"
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/db/test/pos-flow.test.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.22.5 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.22.5: closing checks of the POS screen"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/4 new files"
cat > packages/core/src/sale-payment.ts <<'SIS_TS_EOF'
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
SIS_TS_EOF
cat > packages/db/test/sale-payment.test.ts <<'SIS_TEST_EOF'
// Task 4.23.1. The pure rules of paying for a sale (packages/core/src/sale-payment.ts). No database is opened: the file is here because the tests of the
// core that read the schema live in this package (strip-types mode), and one test compares the method list with the CHECK of `payments` in 0001_initial.sql.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SALE_PAYMENT_MAX, SALE_PAYMENT_METHODS, SALE_PAYMENTS_MAX, SalePaymentError, isSalePaymentMethod, planSalePayment,
  type SalePaymentErrorCode, type SalePaymentInput,
} from "../../core/src/sale-payment.ts";
import { SALE_LINES_MAX, SALE_MONEY_MAX } from "../../core/src/sale-totals.ts";

const pay = (method: string, amount: number): SalePaymentInput => ({ method, amount });
function codeOf(work: () => unknown): { code: SalePaymentErrorCode | "no error"; line: number | undefined } {
  try { work(); return { code: "no error", line: undefined }; } catch (error) {
    if (error instanceof SalePaymentError) return { code: error.code, line: error.line };
    throw error;
  }
}
const refused = (work: () => unknown, code: SalePaymentErrorCode, line?: number) => assert.deepEqual(codeOf(work), { code, line });

test("the methods are the five that the payments table accepts", () => {
  const sql = readFileSync(new URL("../schema/0001_initial.sql", import.meta.url), "utf8");
  const table = /CREATE TABLE payments \(([\s\S]*?)\) STRICT;/u.exec(sql)?.[1] ?? "";
  const listed = /method TEXT NOT NULL CHECK \(method IN \(([^)]*)\)\)/u.exec(table)?.[1] ?? "";
  const fromSchema = [...listed.matchAll(/'([a-z_]+)'/gu)].map((m) => m[1]);
  assert.deepEqual([...SALE_PAYMENT_METHODS], fromSchema);
  assert.equal(fromSchema.length, 5);
  for (const method of SALE_PAYMENT_METHODS) assert.equal(isSalePaymentMethod(method), true);
  for (const bad of ["credit", "CASH", " cash", "", null, undefined, 1]) assert.equal(isSalePaymentMethod(bad), false);
});

test("the limits agree with the limits of a sale (4.20)", () => {
  assert.equal(SALE_PAYMENT_MAX, SALE_MONEY_MAX * SALE_LINES_MAX);
  assert.equal(SALE_PAYMENTS_MAX, 10);
  assert.ok(Number.isSafeInteger(SALE_PAYMENT_MAX * SALE_PAYMENTS_MAX), "the sum of all lines can never leave the safe integers");
});

test("cash that is exact: one row, no change, paid", () => {
  const plan = planSalePayment({ total: 1000, payments: [pay("cash", 1000)] });
  assert.deepEqual(plan, { total: 1000, tendered: 1000, change: 0, paid: 1000, remaining: 0, status: "paid", lines: [{ method: "cash", amount: 1000 }], cashIn: 1000 });
});

test("cash above the total: the change is given back and the row holds only what stayed", () => {
  const plan = planSalePayment({ total: 1000, payments: [pay("cash", 1500)] });
  assert.equal(plan.tendered, 1500);
  assert.equal(plan.change, 500);
  assert.equal(plan.paid, 1000);
  assert.deepEqual(plan.lines, [{ method: "cash", amount: 1000 }]);
  assert.equal(plan.cashIn, 1000);
  assert.equal(plan.status, "paid");
});

test("a split payment keeps the order given; with change, only the cash row is reduced", () => {
  const exact = planSalePayment({ total: 1000, payments: [pay("card", 600), pay("cash", 400)] });
  assert.deepEqual(exact.lines, [{ method: "card", amount: 600 }, { method: "cash", amount: 400 }]);
  assert.equal(exact.change, 0);
  const extra = planSalePayment({ total: 1000, payments: [pay("card", 600), pay("cash", 500)] });
  assert.equal(extra.tendered, 1100);
  assert.equal(extra.change, 100);
  assert.deepEqual(extra.lines, [{ method: "card", amount: 600 }, { method: "cash", amount: 400 }]);
  assert.equal(extra.cashIn, 400);
  const three = planSalePayment({ total: 900, payments: [pay("wallet", 300), pay("bank_transfer", 300), pay("other", 300)] });
  assert.deepEqual(three.lines.map((l) => l.method), ["wallet", "bank_transfer", "other"]);
  assert.equal(three.cashIn, 0);
});

test("change can only come from cash: extra on a card or more than the cash is refused", () => {
  refused(() => planSalePayment({ total: 1000, payments: [pay("card", 1200)] }), "change_not_cash");
  refused(() => planSalePayment({ total: 1000, payments: [pay("card", 1100), pay("cash", 100)] }), "change_not_cash");
  const ok = planSalePayment({ total: 1000, payments: [pay("card", 900), pay("cash", 200)] });
  assert.equal(ok.change, 100);
  assert.deepEqual(ok.lines, [{ method: "card", amount: 900 }, { method: "cash", amount: 100 }]);
});

test("cash that is handed over and returned whole leaves no cash row (the table refuses an amount of 0)", () => {
  const plan = planSalePayment({ total: 1000, payments: [pay("card", 1000), pay("cash", 50)] });
  assert.equal(plan.change, 50);
  assert.deepEqual(plan.lines, [{ method: "card", amount: 1000 }]);
  assert.equal(plan.cashIn, 0);
  assert.equal(plan.paid, 1000);
});

test("lines of the same method are added into one, in the place of the first", () => {
  const plan = planSalePayment({ total: 1000, payments: [pay("cash", 300), pay("card", 200), pay("cash", 500)] });
  assert.deepEqual(plan.lines, [{ method: "cash", amount: 800 }, { method: "card", amount: 200 }]);
  assert.equal(plan.tendered, 1000);
});

test("without a customer the total must be covered: nothing paid is payment_required, less is underpaid", () => {
  refused(() => planSalePayment({ total: 1000, payments: [] }), "payment_required");
  refused(() => planSalePayment({ total: 1000, payments: [pay("cash", 999)] }), "underpaid");
  refused(() => planSalePayment({ total: 1000, payments: [pay("cash", 400), pay("card", 500)], hasCustomer: false }), "underpaid");
  refused(() => planSalePayment({ total: 1000, payments: [], hasCustomer: undefined }), "payment_required");
});

test("with a customer the rest stays on account: partial, or fully on account when nothing is paid", () => {
  const partial = planSalePayment({ total: 1000, payments: [pay("cash", 400)], hasCustomer: true });
  assert.deepEqual(partial, { total: 1000, tendered: 400, change: 0, paid: 400, remaining: 600, status: "partial", lines: [{ method: "cash", amount: 400 }], cashIn: 400 });
  const none = planSalePayment({ total: 1000, payments: [], hasCustomer: true });
  assert.deepEqual(none, { total: 1000, tendered: 0, change: 0, paid: 0, remaining: 1000, status: "on_account", lines: [], cashIn: 0 });
  const card = planSalePayment({ total: 1000, payments: [pay("card", 250)], hasCustomer: true });
  assert.equal(card.cashIn, 0);
  assert.equal(card.remaining, 750);
  const paidInFull = planSalePayment({ total: 1000, payments: [pay("cash", 1200)], hasCustomer: true });
  assert.equal(paidInFull.status, "paid");
  assert.equal(paidInFull.change, 200);
});

test("a customer does not make non-cash overpayment possible", () => {
  refused(() => planSalePayment({ total: 1000, payments: [pay("card", 1300)], hasCustomer: true }), "change_not_cash");
});

test("a sale of total 0 needs no payment; cash handed over is all returned; other methods cannot be returned", () => {
  const none = planSalePayment({ total: 0, payments: [] });
  assert.deepEqual(none, { total: 0, tendered: 0, change: 0, paid: 0, remaining: 0, status: "paid", lines: [], cashIn: 0 });
  const cash = planSalePayment({ total: 0, payments: [pay("cash", 100)] });
  assert.equal(cash.change, 100);
  assert.deepEqual(cash.lines, []);
  refused(() => planSalePayment({ total: 0, payments: [pay("card", 100)] }), "change_not_cash");
});

test("bad totals, bad lists and bad lines are refused with a code and the line", () => {
  for (const total of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, SALE_PAYMENT_MAX + 1, "1000", null, undefined]) {
    refused(() => planSalePayment({ total: total as never, payments: [] }), "total_invalid");
  }
  refused(() => planSalePayment({ total: 100, payments: "cash" as never }), "payments_invalid");
  refused(() => planSalePayment({ total: 100, payments: undefined as never }), "payments_invalid");
  refused(() => planSalePayment(null as never), "payments_invalid");
  refused(() => planSalePayment({ total: 100, payments: Array.from({ length: SALE_PAYMENTS_MAX + 1 }, () => pay("cash", 1)) }), "too_many_payments");
  assert.equal(planSalePayment({ total: 10, payments: Array.from({ length: SALE_PAYMENTS_MAX }, () => pay("cash", 1)) }).tendered, 10);
  refused(() => planSalePayment({ total: 100, payments: [pay("cash", 100), null as never] }), "payment_invalid", 1);
  refused(() => planSalePayment({ total: 100, payments: ["cash" as never] }), "payment_invalid", 0);
  refused(() => planSalePayment({ total: 100, payments: [pay("cash", 50), pay("credit", 50)] }), "method_invalid", 1);
  refused(() => planSalePayment({ total: 100, payments: [pay("CASH", 100)] }), "method_invalid", 0);
  refused(() => planSalePayment({ total: 100, payments: [{ amount: 100 } as never] }), "method_invalid", 0);
  for (const amount of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "100", null, undefined]) {
    refused(() => planSalePayment({ total: 100, payments: [pay("cash", 100), { method: "card", amount: amount as never }] }), "amount_invalid", 1);
  }
  refused(() => planSalePayment({ total: 100, payments: [pay("cash", SALE_PAYMENT_MAX + 1)] }), "amount_too_large", 0);
  const big = planSalePayment({ total: SALE_PAYMENT_MAX, payments: [pay("card", SALE_PAYMENT_MAX)] });
  assert.equal(big.paid, SALE_PAYMENT_MAX);
});

test("an error never carries a typed value, and nothing but SalePaymentError is thrown", () => {
  try { planSalePayment({ total: 100, payments: [pay("secret-method-777", 5)] }); assert.fail("must throw"); } catch (error) {
    assert.ok(error instanceof SalePaymentError);
    assert.equal(error.message, "sale payment error: method_invalid");
    assert.equal(error.message.includes("777"), false);
  }
  for (const weird of [undefined, null, 5, "x", [], {}, { total: {} }, { total: 10, payments: [{ method: {}, amount: {} }] }]) {
    const outcome = codeOf(() => planSalePayment(weird as never));
    assert.notEqual(outcome.code, "no error");
  }
});

test("the request is never changed", () => {
  const request = Object.freeze({ total: 1000, hasCustomer: true, payments: Object.freeze([Object.freeze(pay("cash", 300)), Object.freeze(pay("cash", 100)), Object.freeze(pay("card", 100))]) });
  const before = JSON.stringify(request);
  const plan = planSalePayment(request);
  assert.equal(JSON.stringify(request), before);
  assert.deepEqual(plan.lines, [{ method: "cash", amount: 400 }, { method: "card", amount: 100 }]);
});

// a small seeded generator, so a failure can be repeated
function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state / 0x100000000; };
}

test("400 seeded random payments: the figures always add up and every row would pass the payments table CHECKs", () => {
  const next = seeded(4231);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T;
  let accepted = 0;
  for (let round = 0; round < 400; round += 1) {
    const total = next() < 0.1 ? 0 : 1 + Math.floor(next() * 5000);
    const count = Math.floor(next() * 5);
    const payments = Array.from({ length: count }, () => pay(pick(SALE_PAYMENT_METHODS), 1 + Math.floor(next() * 3000)));
    const hasCustomer = next() < 0.5;
    let plan;
    try { plan = planSalePayment({ total, payments, hasCustomer }); } catch (error) {
      assert.ok(error instanceof SalePaymentError);
      continue;
    }
    accepted += 1;
    const tendered = payments.reduce((sum, p) => sum + p.amount, 0);
    assert.equal(plan.tendered, tendered);
    assert.equal(plan.paid + plan.change, tendered);
    assert.equal(plan.paid + plan.remaining, total);
    assert.equal(plan.lines.reduce((sum, l) => sum + l.amount, 0), plan.paid);
    assert.ok(plan.change >= 0 && plan.remaining >= 0);
    assert.ok(plan.change === 0 || plan.remaining === 0, "change and a remainder never exist together");
    assert.ok(plan.remaining === 0 || hasCustomer, "a remainder only for a sale with a customer");
    const cashGiven = payments.filter((p) => p.method === "cash").reduce((sum, p) => sum + p.amount, 0);
    assert.ok(plan.change <= cashGiven, "change never exceeds the cash handed over");
    assert.equal(new Set(plan.lines.map((l) => l.method)).size, plan.lines.length, "one row per method");
    for (const line of plan.lines) {
      assert.ok(Number.isSafeInteger(line.amount) && line.amount > 0, "payments.amount > 0");
      assert.ok((SALE_PAYMENT_METHODS as readonly string[]).includes(line.method), "payments.method IN (...)");
    }
    assert.equal(plan.cashIn, plan.lines.find((l) => l.method === "cash")?.amount ?? 0);
    assert.equal(plan.status, plan.remaining === 0 ? "paid" : plan.paid === 0 ? "on_account" : "partial");
  }
  assert.ok(accepted > 100, "the generator must produce plenty of accepted payments");
});

test("the file is pure: only one relative import, no clock, random, network, storage, log or database", () => {
  const source = readFileSync(new URL("../../core/src/sale-payment.ts", import.meta.url), "utf8");
  const code = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const imports = [...code.matchAll(/^import .* from "([^"]+)";/gmu)].map((m) => m[1]);
  assert.deepEqual(imports, ["./sale-totals.ts"]);
  for (const banned of ["Date.", "new Date", "Math.random", "performance.", "fetch(", "localStorage", "console.", "process.", "require(", "tx.", "store."]) {
    assert.equal(code.includes(banned), false, `must not use ${banned}`);
  }
});
SIS_TEST_EOF
echo "sale-payment.ts and sale-payment.test.ts written"

echo "== 2/4 small edits"
if grep -q 'sale-payment' packages/core/src/index.ts; then
  echo "index.ts: export already there"
elif grep -q '^export \* from "./sale-save.ts";' packages/core/src/index.ts; then
  sed -i 's|^export \* from "./sale-save.ts";|&\nexport * from "./sale-payment.ts";|' packages/core/src/index.ts
  echo "index.ts: export added"
else
  [ -n "$(tail -c1 packages/core/src/index.ts)" ] && echo >> packages/core/src/index.ts
  echo 'export * from "./sale-payment.ts";' >> packages/core/src/index.ts
  echo "index.ts: export added at the end"
fi
if grep -q '4.23.1 adds `packages/core/src/sale-payment.ts`' docs/ARCHITECTURE.md; then
  echo "ARCHITECTURE.md: notes already there"
else
  [ -n "$(tail -c1 docs/ARCHITECTURE.md)" ] && echo >> docs/ARCHITECTURE.md
  cat >> docs/ARCHITECTURE.md <<'SIS_NOTES_EOF'
- 4.23 (payment methods and split payment) is split into five small tasks, one per conversation, in this order: 4.23.1 the pure rules (this one), 4.23.2 saving the payments and the cash of the drawer inside `createSale`, 4.23.3 the words and small decisions for the payment dialog (UI logic, no screen), 4.23.4 the payment dialog on the POS screen, 4.23.5 checks and notes.
- 4.23.1 adds `packages/core/src/sale-payment.ts` (exported from `@sis/core`): `planSalePayment({ total, payments, hasCustomer? })`, PURE (no database, no clock, no permission check, nothing is stored). Methods: `SALE_PAYMENT_METHODS` = cash, card, bank_transfer, wallet, other (the same five as the CHECK of `payments.method`; a test reads 0001_initial.sql and compares). A payment is a method and a whole amount from 1. A split is 1 to 10 lines (`SALE_PAYMENTS_MAX`); lines of the same method are added into one, in the place of the first. `tendered` is everything handed over; when it is above the total the extra is CHANGE and only cash can give it (`change_not_cash` when the extra is larger than the cash handed over, so extra on a card is refused). The change is taken out of the cash line, so `lines` (the rows to record) add up to what stayed with the pharmacy (`paid = tendered - change`) and no row has an amount of 0 (the table refuses it; a cash line returned whole is dropped). When `tendered` is below the total the rest is `remaining`, a sale on account, ONLY when `hasCustomer` is true: otherwise `payment_required` (nothing paid) or `underpaid`. A customer with nothing paid is a sale fully on account. A sale of total 0 needs no payment, and cash handed over for it is all returned. `status` is `paid`, `partial` or `on_account`; `cashIn` is the amount of the cash row (what goes into the drawer). Limits: a line and a total up to `SALE_PAYMENT_MAX` = the largest sale total of 4.20 (a test checks the sum of ten lines stays a safe integer). Errors are `SalePaymentError` with a code and the position of the line (from 0), never a typed value; nothing else is thrown; the request is never changed. Tests: `packages/db/test/sale-payment.test.ts` (the method list against the schema, every rule, every refusal, 400 seeded random payments checked against the CHECKs of `payments`, and a scan that the file is pure). Decisions left to the owner, written here and NOT decided in code: a credit limit for a customer (the `customers` table has no such column), a permission for selling on account (the permission list has none; today any cashier who can sell and picks a customer could leave a remainder, once 4.23.2 and 4.23.4 exist), and how a debt is settled later (5.9). Not done here (on purpose): writing `payments` and the cash movement (4.23.2), the words and the screen (4.23.3, 4.23.4), choosing a customer on the POS screen (not planned yet), refunds (4.25), rounding the total to a coin. NOT verified: any screen (there is none for payments yet). The schema, the access policy, `createSale` and the POS screen are NOT changed.
SIS_NOTES_EOF
  echo "ARCHITECTURE.md: notes added"
fi

NEW_LOG=/tmp/sis-4231-new.log; DB_LOG=/tmp/sis-4231-db.log; TSC_LOG=/tmp/sis-4231-tsc.log
OK_NEW="NO"; OK_DB="NO"; OK_TC="NO"
if [ -d node_modules ]; then
  echo "== 3/4 new tests (rules of payment)"
  ( cd packages/db && timeout 200 node --experimental-strip-types --no-warnings --test test/sale-payment.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Failing tests:"; grep -E "^not ok|error:|expected:|actual:" "$NEW_LOG" | head -n 30 || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/4 all @sis/db tests (about one minute), then typecheck of @sis/core"
  ( timeout 290 pnpm --filter @sis/db test > "$DB_LOG" 2>&1 ) && OK_DB="YES" || { echo "db tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$DB_LOG" | grep -v "# TODO" | head -n 20 || true; echo "(details: $DB_LOG)"; }
  [ "$OK_DB" = "YES" ] && { echo "db tests OK"; grep -E "^# (tests|pass|fail)" "$DB_LOG" || true; }
  ( timeout 250 pnpm --filter @sis/core typecheck > "$TSC_LOG" 2>&1 ) && OK_TC="YES" || { echo "typecheck core FAILED. First lines:"; head -n 20 "$TSC_LOG" || true; echo "(details: $TSC_LOG)"; }
  [ "$OK_TC" = "YES" ] && echo "typecheck core OK"
else
  OK_NEW="SKIPPED"; OK_DB="SKIPPED"; OK_TC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.23.1: new tests=$OK_NEW | all db tests=$OK_DB | typecheck core=$OK_TC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_DB" = "YES" ] && [ "$OK_TC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.23.1: rules of payment methods, split payment, change and sale on account"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
