// Task 4.23.4.1. Source-level contract of the payment dialog editor (textual scan, not a proof).
// The payment figures and words are tested in pos-payment.test.ts; saving and the customer are 4.23.4.2.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { POS_PAYMENT_METHODS, posPaymentWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const source = read("PosPaymentDialog.tsx");
const code = noComments(source);

test("the dialog is a controlled component and delegates every change to its parent", () => {
  assert.match(code, /export interface PosPaymentDialogProps/);
  assert.match(code, /readonly drafts: readonly PosPaymentDraftLine\[\]/);
  assert.match(code, /readonly onChange: \(index: number, patch: Partial<PosPaymentDraftLine>\) => void/);
  assert.match(code, /readonly onConfirm: \(\) => void/);
  assert.match(code, /readonly onCancel: \(\) => void/);
  assert.doesNotMatch(code, /useState|useEffect|useReducer/);
});

test("every word the component uses exists in both languages", () => {
  const used = [...new Set([...code.matchAll(/\bwords\.([a-zA-Z]+)/g)].map((m) => m[1] as string))];
  assert.ok(used.length >= 8);
  for (const language of ["ar", "en"] as const) {
    for (const w of used) assert.ok(w in posPaymentWords(language), `${language} ${w}`);
  }
});

test("renders every shared method with the shared labels", () => {
  assert.equal(POS_PAYMENT_METHODS.length, 5);
  assert.match(code, /POS_PAYMENT_METHODS\.map/);
  assert.match(code, /posPaymentMethodLabel\(method, language\)/);
  assert.match(code, /posPaymentWords\(language\)/);
});

test("split payment is bounded and the last line cannot be removed", () => {
  assert.match(code, /drafts\.length >= POS_PAYMENT_LINES_MAX/);
  assert.match(code, /drafts\.length <= 1/);
});

test("the amount keeps the typed text and is not recalculated here", () => {
  assert.match(code, /keyboardType="number-pad"/);
  assert.match(code, /onChange\(index, \{ amountText \}\)/);
  assert.doesNotMatch(code, /kind="(integer|decimal)"/);
  assert.doesNotMatch(code, /parsePosPaymentAmount|posPaymentInputFromDrafts|createSale|planSalePayment|@sis\/core|@sis\/db/);
});

test("nothing can be pressed or confirmed twice while busy", () => {
  assert.match(code, /busy=\{busy\}/);
  assert.match(code, /confirmDisabled=\{busy \|\| drafts\.length > POS_PAYMENT_LINES_MAX\}/);
  assert.match(code, /onConfirm=\{onConfirm\}/);
  assert.match(code, /onCancel=\{onCancel\}/);
  assert.equal((code.match(/disabled=\{busy/g) ?? []).length >= 4, true);
});

test("no Arabic text, color, radius or size is written by hand", () => {
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
  assert.doesNotMatch(code, /gap:\s*\d|borderRadius|minHeight|minWidth/);
});
