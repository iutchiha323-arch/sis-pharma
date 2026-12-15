// Task 4.22.4. The save button of the POS screen: the message of every error of `createSale`, the figures after saving, and a textual scan of the screen
// (it saves only through `createSale`, sends no price, cannot save twice, keeps the cart on failure and clears it on success). Textual scan, not a proof:
// the sale itself is tested in the core (sale-save.test.ts) and how the screen behaves is checked on a device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EMPTY_POS_CART, POS_SALE_ERROR_CODES, addToPosCart, cartToSaleInput, posCartReady, posSaveFailureMessage, posSaveMessage, posSaveWords, posSavedRows,
  posScreenWords, type PosCart,
} from "../src/index.ts";

const app = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = noComments(app("PosScreen.tsx"));
const core = readFileSync(new URL("../../core/src/sale-save.ts", import.meta.url), "utf8");

const cartOf = (...names: string[]): PosCart => names.reduce<PosCart>((cart, name, i) => {
  const r = addToPosCart(cart, { productId: `p${i}`, name, unitId: null, unitName: "box", unitPrice: 100 }, 1);
  assert.ok(r.ok);
  return r.ok ? r.cart : cart;
}, EMPTY_POS_CART);

test("the list of error codes is the one of the core, in the same order", () => {
  const union = /export type SaleErrorCode =([\s\S]*?);/.exec(core);
  assert.ok(union);
  const names = [...(union[1] as string).matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...POS_SALE_ERROR_CODES], names);
});

test("both languages have a fixed message for every code, the same words, and English has no Arabic", () => {
  const ar = posSaveWords("ar");
  const en = posSaveWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(ar.errors).sort(), [...POS_SALE_ERROR_CODES].sort());
  for (const text of [...Object.values(ar.errors), ...Object.values(en.errors)]) assert.ok(text.trim().length > 0);
  for (const [key, text] of Object.entries(en)) if (typeof text === "string") assert.doesNotMatch(text, /[\u0600-\u06FF]/, key);
  for (const text of Object.values(en.errors)) assert.doesNotMatch(text, /[\u0600-\u06FF]/);
  assert.equal(posSaveWords("fr" as never), ar);
});

test("an unknown or missing code gets the general message, and a code gets its own", () => {
  for (const language of ["ar", "en"] as const) {
    const general = posSaveWords(language).errors.failed;
    for (const other of [undefined, "", "weird", "toString", "__proto__"]) assert.equal(posSaveMessage(other, language), general, String(other));
    for (const c of POS_SALE_ERROR_CODES) assert.equal(posSaveMessage(c, language), posSaveWords(language).errors[c]);
  }
});

test("what is thrown is read only for its code and its line; the text of the error is never shown", () => {
  const cart = cartOf("Amoxil", "Panadol");
  const secret = Object.assign(new Error("password=hunter2 invoice S-1"), { code: "insufficient_stock", line: 1 });
  const text = posSaveFailureMessage(secret, cart, "en");
  assert.equal(text, `${posSaveWords("en").errors.insufficient_stock} (Panadol)`);
  assert.doesNotMatch(text, /hunter2|S-1/);
  assert.equal(posSaveFailureMessage({ code: "no_open_shift" }, cart, "en"), posSaveWords("en").errors.no_open_shift, "no line: no name");
  for (const line of [-1, 2, 99, 1.5, Number.NaN, "1", null]) {
    assert.equal(posSaveFailureMessage({ code: "insufficient_stock", line }, cart, "ar"), posSaveWords("ar").errors.insufficient_stock, String(line));
  }
  for (const bad of [undefined, null, "x", 5, {}, new Error("boom")]) assert.equal(posSaveFailureMessage(bad, cart, "ar"), posSaveWords("ar").errors.failed);
});

test("the figures after saving are the ones of the core; a discount or a tax of 0 is not listed", () => {
  const totals = { subtotal: 2000, discount: 0, tax: 0, total: 2000 };
  assert.deepEqual(posSavedRows({ invoiceNo: "S-20261215-ABC234", totals }, "en"), [
    { label: "Invoice number", value: "S-20261215-ABC234" }, { label: "Products total", value: "2,000" }, { label: "Final total", value: "2,000" },
  ]);
  const full = posSavedRows({ invoiceNo: "S-1", totals: { subtotal: 1000, discount: 100, tax: 45, total: 945 } }, "en");
  assert.deepEqual(full.map((r) => r.value), ["S-1", "1,000", "100", "45", "945"]);
  assert.equal(posSavedRows({ invoiceNo: "S-1", totals }, "ar")[0]?.label, posSaveWords("ar").invoice);
});

test("what is sent to the core holds the lines only: no price, no discount, no tax", () => {
  const input = cartToSaleInput(cartOf("A", "B"));
  assert.deepEqual(Object.keys(input), ["lines"]);
  for (const line of input.lines) assert.deepEqual(Object.keys(line).sort(), ["productId", "unitId", "unitQuantity"]);
  assert.equal(posCartReady(EMPTY_POS_CART), false);
  assert.equal(posCartReady(cartOf("A")), true);
});

test("the screen saves only through createSale, with the cart as the core wants it, and holds the result", () => {
  assert.match(code, /\bcreateSale\(storage, scope, \{\s*\.\.\.cartToSaleInput\(sent\),\s*customerId: selectedCustomer\?\.id \?\? null,\s*payments: prepared\.payments,\s*\}\)/);
  assert.equal((code.match(/\bcreateSale\(/g) ?? []).length, 1, "one call");
  assert.doesNotMatch(code, /\.insert\(|\.update\(|\.transaction\(|\.remove\(|\.delete\(/);
  assert.match(code, /if \(!posCartReady\(cartRef\.current\)\) return;/);
  assert.match(code, /disabled=\{!ready \|\| totals\.tooBig\}/);
  assert.match(code, /posSaveFailureMessage\(error, sent, language\)/);
  assert.match(code, /posSavedRows\(saved, language\)/);
  assert.match(code, /session|getCurrentSession/);
});

test("a press cannot save twice, the cart is kept on a failure and cleared only after the core said yes", () => {
  const save = code.slice(code.indexOf("async function confirmPayment()"), code.indexOf("const totals = posTotalsView"));
  assert.ok(save.length > 100);
  assert.match(save, /await exclusive\(/);
  assert.match(code, /if \(busyRef\.current\) return;/);
  const ok = save.indexOf("await createSale(");
  const clear = save.indexOf("commit(EMPTY_POS_CART)");
  const failed = save.indexOf("catch (error)");
  assert.ok(ok > 0 && clear > ok && failed > clear, "the cart is cleared only after createSale returns successfully");
  assert.doesNotMatch(save.slice(failed), /commit\(EMPTY_POS_CART\)/);
  assert.match(save, /setSaved\(result\)/);
  assert.match(save, /posPaymentInputFromDrafts\(paymentDrafts\)/);
});

test("the screen shows what the person must see, and it holds no Arabic, colors, logs or error text of its own", () => {
  const used = [...code.matchAll(/\bsaveWords\.([a-zA-Z]+)/g)].map((m) => m[1] as string);
  assert.ok(used.length >= 2);
  for (const language of ["ar", "en"] as const) for (const w of used) assert.ok(w in (posSaveWords(language) as unknown as Record<string, unknown>), `${language} ${w}`);
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(code, /String\(error\)|JSON\.stringify\(error\)/);
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.equal((code.match(/<TextField\b/g) ?? []).length, 2, "still no price field");
  assert.ok(posScreenWords("ar").note.length > 0);
});
