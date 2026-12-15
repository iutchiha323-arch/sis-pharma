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
