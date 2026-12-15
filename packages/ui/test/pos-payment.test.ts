// Task 4.23.3. Payment-dialog words and small decisions only: no screen, database or payment business rules.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  POS_PAYMENT_AMOUNT_MAX, POS_PAYMENT_LINES_MAX, POS_PAYMENT_METHODS, isPosPaymentMethod, parsePosPaymentAmount,
  posPaymentErrorField, posPaymentErrorMessage, posPaymentInputFromDrafts, posPaymentMethodLabel, posPaymentStatusLabel,
  posPaymentSummary, posPaymentWords,
} from "../src/index.ts";

const source = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const corePayment = source("../../core/src/sale-payment.ts");
const coreTotals = source("../../core/src/sale-totals.ts");
const coreSave = source("../../core/src/sale-save.ts");

const numberConstant = (text: string, name: string): number => {
  const match = new RegExp(`export const ${name} = ([\\d_]+);`).exec(text);
  assert.ok(match, `${name} exists in source`);
  return Number((match[1] as string).replace(/_/g, ""));
};

test("payment methods and limits stay exactly aligned with the core", () => {
  const methodBlock = /export const SALE_PAYMENT_METHODS = \[([^\]]+)\]/.exec(corePayment)?.[1] ?? "";
  const methods = [...methodBlock.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
  assert.deepEqual([...POS_PAYMENT_METHODS], methods);
  assert.equal(POS_PAYMENT_LINES_MAX, numberConstant(corePayment, "SALE_PAYMENTS_MAX"));
  assert.equal(POS_PAYMENT_AMOUNT_MAX, numberConstant(coreTotals, "SALE_MONEY_MAX") * numberConstant(coreTotals, "SALE_LINES_MAX"));
  assert.equal(isPosPaymentMethod("cash"), true);
  assert.equal(isPosPaymentMethod("bank_transfer"), true);
  assert.equal(isPosPaymentMethod("credit"), false);
});

test("the amount reader accepts western, Arabic and Persian whole numbers and grouping separators", () => {
  assert.deepEqual(parsePosPaymentAmount("1250"), { ok: true, value: 1250 });
  assert.deepEqual(parsePosPaymentAmount("١٬٢٣٤"), { ok: true, value: 1234 });
  assert.deepEqual(parsePosPaymentAmount("۱۲،۳۴۵"), { ok: true, value: 12345 });
  assert.deepEqual(parsePosPaymentAmount(" + 1,000 "), { ok: true, value: 1000 });
  assert.deepEqual(parsePosPaymentAmount("12,345,678"), { ok: true, value: 12345678 });
  assert.deepEqual(parsePosPaymentAmount("007"), { ok: true, value: 7 });
  assert.deepEqual(parsePosPaymentAmount(String(POS_PAYMENT_AMOUNT_MAX)), { ok: true, value: POS_PAYMENT_AMOUNT_MAX });
});

test("the amount reader refuses blanks, zero, negative, fractions and values above the core limit without rounding", () => {
  assert.deepEqual(parsePosPaymentAmount(""), { ok: false, code: "empty" });
  assert.deepEqual(parsePosPaymentAmount("   "), { ok: false, code: "empty" });
  assert.deepEqual(parsePosPaymentAmount("0"), { ok: false, code: "zero" });
  assert.deepEqual(parsePosPaymentAmount("-4"), { ok: false, code: "negative" });
  assert.deepEqual(parsePosPaymentAmount("−4"), { ok: false, code: "negative" });
  assert.deepEqual(parsePosPaymentAmount("1.5"), { ok: false, code: "not_whole" });
  assert.deepEqual(parsePosPaymentAmount("1٫5"), { ok: false, code: "not_whole" });
  // a decimal comma or a misplaced separator is refused, never read as a bigger amount (1,5 must not become 15)
  for (const bad of ["1,5", "1،5", "1,23", "1,2,3", "1,0000", ",100", "100,", "1,,000", "12,34,567"]) {
    assert.deepEqual(parsePosPaymentAmount(bad), { ok: false, code: "not_whole" }, bad);
  }
  assert.deepEqual(parsePosPaymentAmount(String(POS_PAYMENT_AMOUNT_MAX + 1)), { ok: false, code: "too_large" });
  assert.deepEqual(parsePosPaymentAmount(Number.NaN as never), { ok: false, code: "empty" });
});

test("dialog drafts become payment inputs in order; repeated methods are left for the core to merge", () => {
  assert.deepEqual(posPaymentInputFromDrafts([
    { method: "cash", amountText: "٤٠٠" },
    { method: "card", amountText: "600" },
    { method: "cash", amountText: "100" },
  ]), {
    ok: true,
    payments: [
      { method: "cash", amount: 400 },
      { method: "card", amount: 600 },
      { method: "cash", amount: 100 },
    ],
  });
  assert.deepEqual(posPaymentInputFromDrafts([]), { ok: true, payments: [] }, "empty is valid for a full account sale; core checks for a customer");
});

test("dialog drafts refuse malformed lines and more than the core limit with a stable line position", () => {
  assert.deepEqual(posPaymentInputFromDrafts("cash"), { ok: false, code: "lines_invalid", line: undefined });
  assert.deepEqual(posPaymentInputFromDrafts([null]), { ok: false, code: "line_invalid", line: 0 });
  assert.deepEqual(posPaymentInputFromDrafts([{ method: "unknown", amountText: "10" }]), { ok: false, code: "method_invalid", line: 0 });
  assert.deepEqual(posPaymentInputFromDrafts([{ method: "cash", amountText: "" }]), { ok: false, code: "empty", line: 0 });
  assert.deepEqual(posPaymentInputFromDrafts([{ method: "cash", amountText: "0" }]), { ok: false, code: "zero", line: 0 });
  assert.deepEqual(posPaymentInputFromDrafts([{ method: "cash", amountText: "1.25" }]), { ok: false, code: "not_whole", line: 0 });
  assert.deepEqual(posPaymentInputFromDrafts(Array.from({ length: POS_PAYMENT_LINES_MAX + 1 }, () => ({ method: "cash", amountText: "1" }))), {
    ok: false, code: "too_many_payments", line: undefined,
  });
});

test("Arabic and English dialog words have the same keys, complete method labels and fixed error messages", () => {
  const ar = posPaymentWords("ar");
  const en = posPaymentWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors).sort(), Object.keys(ar.errors).sort());
  for (const text of [...Object.values(ar), ...Object.values(en)]) {
    if (typeof text === "string") assert.ok(text.trim().length > 0);
  }
  for (const text of [...Object.values(ar.errors), ...Object.values(en.errors)]) assert.ok(text.trim().length > 0);
  for (const text of [...Object.values(en), ...Object.values(en.errors)]) {
    if (typeof text === "string") assert.doesNotMatch(text, /[\u0600-\u06FF]/);
  }
  for (const method of POS_PAYMENT_METHODS) {
    assert.ok(posPaymentMethodLabel(method, "ar").length > 0);
    assert.ok(posPaymentMethodLabel(method, "en").length > 0);
  }
  assert.equal(posPaymentMethodLabel("future", "en"), "future");
  assert.equal(posPaymentWords("fr" as never), ar);
});

test("every payment error code of the core and of createSale has its own message, not the general one", () => {
  const codesOf = (text: string, typeName: string): string[] => {
    const block = new RegExp(`export type ${typeName} =([^;]+);`).exec(text)?.[1] ?? "";
    return [...block.matchAll(/"([a-z_]+)"/g)].map((match) => match[1] as string);
  };
  const planCodes = codesOf(corePayment, "SalePaymentErrorCode");
  assert.ok(planCodes.length >= 10, "core payment codes were found");
  for (const language of ["ar", "en"] as const) {
    const failed = posPaymentWords(language).errors.failed;
    for (const code of planCodes) assert.notEqual(posPaymentErrorMessage(code, language), failed, `${language}: ${code}`);
    for (const code of ["payment_invalid", "payment_required", "underpaid", "change_not_cash"]) {
      assert.ok(coreSave.includes(`"${code}"`), `createSale still reports ${code}`);
      assert.notEqual(posPaymentErrorMessage(code, language), failed, `${language}: ${code}`);
    }
  }
  assert.equal(posPaymentErrorField("amount_invalid"), "amount");
  assert.equal(posPaymentErrorField("amount_too_large"), "amount");
  assert.equal(posPaymentErrorField("payments_invalid"), "payments");
  assert.equal(posPaymentErrorField("payment_invalid"), "payments");
});

test("status labels, fixed error messages and error focus fields never expose an exception", () => {
  assert.equal(posPaymentStatusLabel("paid", "ar"), posPaymentWords("ar").statusPaid);
  assert.equal(posPaymentStatusLabel("partial", "en"), posPaymentWords("en").statusPartial);
  assert.equal(posPaymentStatusLabel("on_account", "en"), posPaymentWords("en").statusOnAccount);
  assert.equal(posPaymentStatusLabel("unknown", "en"), "unknown");
  assert.equal(posPaymentErrorMessage("change_not_cash", "ar"), posPaymentWords("ar").errors.change_not_cash);
  assert.equal(posPaymentErrorMessage("secret=token", "en"), posPaymentWords("en").errors.failed);
  assert.equal(posPaymentErrorMessage("toString", "en"), posPaymentWords("en").errors.failed);
  assert.equal(posPaymentErrorMessage("__proto__", "en"), posPaymentWords("en").errors.failed);
  assert.equal(posPaymentErrorMessage(undefined, "en"), posPaymentWords("en").errors.failed);
  assert.equal(posPaymentErrorField("not_whole"), "amount");
  assert.equal(posPaymentErrorField("method_invalid"), "method");
  assert.equal(posPaymentErrorField("too_many_payments"), "payments");
  assert.equal(posPaymentErrorField("change_not_cash"), null);
  assert.equal(posPaymentErrorField(undefined), null);
});

test("payment summary formats only the plan returned by the core and rejects damaged results", () => {
  const summary = posPaymentSummary({ tendered: 1000, paid: 500, change: 500, remaining: 0, status: "paid" }, "en");
  assert.deepEqual(summary, {
    statusLabel: posPaymentWords("en").statusPaid,
    rows: [
      { key: "tendered", label: posPaymentWords("en").tendered, value: "1,000" },
      { key: "paid", label: posPaymentWords("en").paid, value: "500" },
      { key: "change", label: posPaymentWords("en").change, value: "500" },
    ],
  });
  assert.equal(posPaymentSummary({ tendered: 400, paid: 400, change: 0, remaining: 600, status: "partial" }, "ar")?.rows.at(-1)?.value, "600");
  assert.equal(posPaymentSummary({ tendered: 0, paid: 0, change: 0, remaining: 100, status: "on_account" }, "en")?.rows.length, 3);
  assert.equal(posPaymentSummary({ tendered: -1, paid: 0, change: 0, remaining: 0, status: "paid" }, "en"), null);
  assert.equal(posPaymentSummary({ tendered: 1, paid: 0, change: 0, remaining: 1, status: "unknown" }, "en"), null);
  assert.equal(posPaymentSummary(null, "en"), null);
});

test("this module stays pure and does not draw or change the POS screen", () => {
  const file = source("../src/pos-payment.ts");
  assert.doesNotMatch(file, /from ["'][^./]/, "no package imports");
  assert.doesNotMatch(file, /\b(?:Date|fetch|XMLHttpRequest|localStorage|Math\.random|console\.)\b/);
  assert.doesNotMatch(file, /\.transaction\(|\.insert\(|\.update\(|\.delete\(/);
  assert.match(file, /from "\.\/cash-drawer\.ts"/);
  const screen = source("../../../apps/mobile/src/PosScreen.tsx");
  assert.match(screen, /posPaymentInputFromDrafts\(paymentDrafts\)/);
  assert.match(screen, /posPaymentSummary\(saved\.payment, language\)/);
  assert.match(screen, /listCustomers\(storage/);
  assert.match(screen, /customerId: selectedCustomer\?\.id \?\? null/);
  assert.match(screen, /payments: prepared\.payments/);
  assert.match(screen, /function useAccountPayment\(\)/);
});
