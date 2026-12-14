// Task 4.18.4. The words of the cash drawer screen in both languages, and how a typed amount is read and shown.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  balanceAfterMovement, cashDrawerWords, cashErrorField, cashErrorMessage, cashFigures, cashTypeLabel, formatCashAmount, MONEY_TEXT_MAX,
  parseMoneyText, uuidV4FromBytes,
} from "../src/index.ts";

const coreFile = (name: string) => readFileSync(new URL(`../../core/src/${name}`, import.meta.url), "utf8");
const codesOf = (source: string, type: string): string[] => {
  const union = new RegExp(`export type ${type} =([^;]+);`).exec(source)?.[1] ?? "";
  return [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
};

test("both languages have the same words, types and messages, none empty", () => {
  const ar = cashDrawerWords("ar");
  const en = cashDrawerWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["types", "amountErrors", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
});

test("every error code of opening a shift and of a movement has a message in both languages", () => {
  const codes = [...new Set([
    ...codesOf(coreFile("shift-open.ts"), "ShiftOpenErrorCode"),
    ...codesOf(coreFile("cash-movement.ts"), "CashMovementErrorCode"),
  ])];
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(cashDrawerWords(language).errors[c], `${language} ${c}`);
  for (const c of Object.keys(cashDrawerWords("ar").errors)) assert.ok(codes.includes(c), `no message without a code: ${c}`);
  assert.equal(cashErrorMessage("mystery", "en"), cashDrawerWords("en").errors["failed"], "an unknown code gets the general message");
  assert.equal(cashErrorMessage(undefined, "ar"), cashDrawerWords("ar").errors["failed"]);
});

test("every movement type of the core has a name in both languages; an unknown type is shown as it is", () => {
  const list = /export const CASH_MOVEMENT_TYPES = \[([^\]]+)\]/.exec(coreFile("cash-shift.ts"))?.[1] ?? "";
  const types = [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.equal(types.length, 7);
  assert.deepEqual(Object.keys(cashDrawerWords("ar").types), types);
  for (const t of types) for (const language of ["ar", "en"] as const) assert.equal(cashTypeLabel(t, language), cashDrawerWords(language).types[t]);
  assert.equal(cashTypeLabel("mystery", "en"), "mystery");
});

test("the ceiling of a typed amount and the reason limit equal those of the core", () => {
  assert.match(coreFile("cash-shift.ts"), new RegExp(`CASH_MONEY_MAX = ${MONEY_TEXT_MAX.toLocaleString("en-US").replace(/,/g, "_")};`));
  assert.match(readFileSync(new URL("../../../apps/mobile/src/CashDrawerSection.tsx", import.meta.url), "utf8"), /REASON_MAX = 200/);
  assert.match(coreFile("cash-shift.ts"), /CASH_REASON_MAX = 200/);
});

test("which field an error belongs under", () => {
  assert.equal(cashErrorField("amount_invalid"), "amount");
  assert.equal(cashErrorField("amount_too_large"), "amount");
  assert.equal(cashErrorField("insufficient_cash"), "amount");
  assert.equal(cashErrorField("reason_required"), "reason");
  assert.equal(cashErrorField("forbidden"), null);
  assert.equal(cashErrorField(undefined), null);
});

test("a typed amount: digits of any script, separators and a plus sign are read; everything else is refused, never rounded", () => {
  const ok = (text: string, value: number, allowZero = false) => assert.deepEqual(parseMoneyText(text, { allowZero }), { ok: true, value }, text);
  const no = (text: unknown, code: string, allowZero = false) => assert.deepEqual(parseMoneyText(text, { allowZero }), { ok: false, code }, String(text));
  ok("5", 5);
  ok(" 1,250 ", 1250);
  ok("١٬٢٥٠", 1250);
  ok("۴۵", 45);
  ok("+7", 7);
  ok("0", 0, true);
  ok("٠", 0, true);
  no("0", "zero");
  no("", "empty");
  no("   ", "empty");
  no(undefined, "empty");
  no(12, "empty");
  no("2.5", "not_whole");
  no("٢٫٥", "not_whole");
  no("12a", "not_whole");
  no("-5", "negative");
  no("−5", "negative");
  no("-0", "negative", true);
  no(String(MONEY_TEXT_MAX + 1), "too_large");
  no("99999999999999999999", "too_large");
  ok(String(MONEY_TEXT_MAX), MONEY_TEXT_MAX);
});

test("an amount is shown with thousands separators and never guessed", () => {
  assert.equal(formatCashAmount(0), "0");
  assert.equal(formatCashAmount(999), "999");
  assert.equal(formatCashAmount(1000), "1,000");
  assert.equal(formatCashAmount(1234567), "1,234,567");
  assert.equal(formatCashAmount(-1500), "-1,500");
  assert.equal(formatCashAmount(MONEY_TEXT_MAX), "1,000,000,000,000");
  assert.equal(formatCashAmount(2.5), "2.5");
  assert.equal(formatCashAmount(Number.NaN), "");
  assert.equal(formatCashAmount("7" as unknown as number), "");
});

test("the figures of the balance card come from the summary, withdrawals as a positive amount", () => {
  const totals = { sale: 500, refund: -50, purchase: -20, expense: -30, deposit: 200, withdrawal: -150, correction: 10 };
  assert.deepEqual(cashFigures({ opening: 1000, totals, balance: 1460 }), { opening: 1000, deposits: 200, withdrawals: 150, sales: 500, other: -90, balance: 1460 });
  assert.deepEqual(cashFigures({ opening: 0, totals: {}, balance: 0 }), { opening: 0, deposits: 0, withdrawals: 0, sales: 0, other: 0, balance: 0 });
});

test("the balance after a movement: a deposit adds, a withdrawal takes away, an unsafe number is null", () => {
  assert.equal(balanceAfterMovement("deposit", 100, 50), 150);
  assert.equal(balanceAfterMovement("withdrawal", 100, 40), 60);
  assert.equal(balanceAfterMovement("withdrawal", 100, 100), 0);
  assert.equal(balanceAfterMovement("deposit", Number.MAX_SAFE_INTEGER, 5), null);
  assert.equal(balanceAfterMovement("deposit", 1.5, 1), null);
});

test("a request id is a version 4 UUID that the core accepts, and 16 bytes are required", () => {
  const id = uuidV4FromBytes(new Uint8Array(16).fill(255));
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(uuidV4FromBytes(new Uint8Array(16)), "00000000-0000-4000-8000-000000000000");
  assert.notEqual(uuidV4FromBytes(Uint8Array.from({ length: 16 }, (_, i) => i)), uuidV4FromBytes(Uint8Array.from({ length: 16 }, (_, i) => i + 1)));
  const rule = /const REQUEST_ID = (\/.+\/iu);/.exec(coreFile("cash-movement.ts"))?.[1] ?? "";
  assert.ok(rule.length > 0, "the core rule was found");
  const core = new RegExp(rule.slice(1, rule.lastIndexOf("/")), "iu");
  assert.ok(core.test(id));
  assert.throws(() => uuidV4FromBytes(new Uint8Array(15)), RangeError);
});
