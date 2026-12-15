// Task 4.22.3. The POS screen: the pure decisions (access, totals, a line, a typed quantity, the words) and a textual scan of the screen. Textual scan, not a proof:
// the rules of the cart and the search are tested in pos-cart.test.ts and pos-search.test.ts, and how the screen looks and behaves is checked on a device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  EMPTY_POS_CART, NAV_ITEMS, POS_MONEY_MAX, POS_QUANTITY_MAX, addToPosCart, posAccess, posCartWords, posLineView, posQuantityFromText, posReadFailure, posScanOutcome,
  posScreenWords, posSearchWords, posTotalsView, setPosLineQuantity, translate,
  type PosCart,
} from "../src/index.ts";

const app = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = noComments(app("PosScreen.tsx"));

const granted = (...codes: string[]) => ({ has: (c: string) => codes.includes(c) });
const pick = (over: Record<string, unknown> = {}) => ({ productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500, ...over }) as never;
const must = (cart: PosCart, p: unknown, q = 1): PosCart => {
  const r = addToPosCart(cart, p as never, q);
  assert.ok(r.ok);
  return r.ok ? r.cart : cart;
};

test("both languages have the same words and none is empty; English has no Arabic letters", () => {
  const ar = posScreenWords("ar");
  const en = posScreenWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const text of [...Object.values(ar), ...Object.values(en)]) assert.ok(text.trim().length > 0);
  for (const text of Object.values(en)) assert.doesNotMatch(text, /[\u0600-\u06FF]/);
  assert.equal(posScreenWords("ar"), ar);
  assert.equal(posScreenWords("fr" as never), ar, "an unknown language falls back to Arabic");
});

test("who may use the screen: selling needs sales.create, searching needs products.view", () => {
  assert.equal(posAccess(granted()), "none");
  assert.equal(posAccess(granted("products.view")), "none", "products alone is not a right to sell");
  assert.equal(posAccess(granted("sales.create")), "no_products");
  assert.equal(posAccess(granted("sales.create", "products.view")), "ok");
});

test("a failed read is forbidden only when the core says so, never the text of the error", () => {
  assert.equal(posReadFailure("forbidden"), "forbidden");
  for (const other of [undefined, "failed", "", "database_locked"]) assert.equal(posReadFailure(other), "failed");
});

test("a line is shown with its price, its total and its quantity; a figure that is too big has no total", () => {
  const cart = must(EMPTY_POS_CART, pick({ unitPrice: 1200 }), 3);
  const line = cart[0];
  assert.ok(line);
  assert.deepEqual(posLineView(line), { key: "p1|", title: "Amoxil", unitName: "box", priceText: "1,200", totalText: "3,600", quantityText: "3" });
  const huge = must(EMPTY_POS_CART, pick({ unitPrice: POS_MONEY_MAX }), 2);
  assert.equal(posLineView(huge[0] as never).totalText, "");
});

test("the totals: number of lines and the sum before discount and tax; too big is said, not shown as a wrong number", () => {
  assert.deepEqual(posTotalsView(EMPTY_POS_CART), { lines: 0, subtotalText: "0", tooBig: false });
  let cart = must(EMPTY_POS_CART, pick({ unitPrice: 500 }), 2);
  cart = must(cart, pick({ productId: "p2", name: "Panadol", unitPrice: 250 }), 4);
  assert.deepEqual(posTotalsView(cart), { lines: 2, subtotalText: "2,000", tooBig: false });
  const big = must(must(EMPTY_POS_CART, pick({ unitPrice: POS_MONEY_MAX / 2 }), 1), pick({ productId: "p3", name: "X", unitPrice: POS_MONEY_MAX / 2 }), 1);
  assert.equal(posTotalsView(big).tooBig, false, "exactly the limit is still valid");
  const over = must(big, pick({ productId: "p4", name: "Y", unitPrice: 1 }), 1);
  assert.deepEqual(posTotalsView(over), { lines: 3, subtotalText: "", tooBig: true });
});

test("a typed quantity is used only when it is a whole number from 1 up (digits of any script are read)", () => {
  assert.equal(posQuantityFromText("5"), 5);
  assert.equal(posQuantityFromText(" ٣ "), 3);
  assert.equal(posQuantityFromText("۱۲"), 12);
  assert.equal(posQuantityFromText("1,000"), 1000);
  for (const bad of ["", " ", "0", "00", "-1", "1.5", "1e3", "abc", "٠", "12 34x", "9".repeat(17)]) assert.equal(posQuantityFromText(bad), null, bad);
});

test("what the field keeps agrees with what the cart accepts: a quantity of the field is accepted by the cart, except when it is above the limit", () => {
  const cart = must(EMPTY_POS_CART, pick());
  for (const typed of ["1", "7", "999999", "1000000"]) {
    const q = posQuantityFromText(typed);
    assert.notEqual(q, null);
    assert.equal(setPosLineQuantity(cart, "p1|", String(q)).ok, true, typed);
  }
  const over = posQuantityFromText(String(POS_QUANTITY_MAX + 1));
  assert.equal(over, POS_QUANTITY_MAX + 1);
  const refused = setPosLineQuantity(cart, "p1|", String(over));
  assert.deepEqual(refused.ok ? null : refused.code, "quantity_too_large");
  assert.equal(setPosLineQuantity(cart, "p1|", "0").ok, false);
});

test("the same code scanned twice is one line with quantity 2", () => {
  const match = { productId: "p1", productName: "Amoxil", productStatus: "active", unit: { id: "u1", name: "strip" }, sellingPrice: 60 };
  const outcome = posScanOutcome(match, "box");
  assert.equal(outcome.kind, "pick");
  const first = outcome.kind === "pick" ? must(EMPTY_POS_CART, outcome.pick) : EMPTY_POS_CART;
  const second = outcome.kind === "pick" ? must(first, outcome.pick) : first;
  assert.equal(second.length, 1);
  assert.equal(second[0]?.quantity, 2);
  assert.deepEqual(posTotalsView(second), { lines: 1, subtotalText: "120", tooBig: false });
});

test("the sale section is in the navigation, in both languages, and the signed-in screen shows the POS screen there", () => {
  assert.ok(NAV_ITEMS.some((i) => i.id === "sales"));
  assert.equal(NAV_ITEMS[0]?.id, "home");
  assert.equal(translate("ar", "nav.sales"), NAV_ITEMS.find((i) => i.id === "sales")?.label);
  assert.equal(translate("en", "nav.sales"), "Sales");
  const s = app("SignedInScreen.tsx");
  assert.match(s, /import \{ SalesWorkspace \} from "\.\/SalesWorkspace";/);
  assert.match(s, /section === "sales"/);
  assert.match(s, /<SalesWorkspace storage=\{storage\} \/>/);
  const workspace = app("SalesWorkspace.tsx");
  assert.match(workspace, /import \{ PosScreen \} from "\.\/PosScreen";/);
  assert.match(workspace, /<PosScreen storage=\{storage\} \/>/);
});

test("every word the screen uses exists in the words, in both languages", () => {
  const groups: [string, (language: "ar" | "en") => Record<string, unknown>][] = [
    ["words", (l) => posScreenWords(l) as unknown as Record<string, unknown>],
    ["searchWords", (l) => posSearchWords(l) as unknown as Record<string, unknown>],
    ["cartWords", (l) => posCartWords(l) as unknown as Record<string, unknown>],
  ];
  let total = 0;
  for (const [name, table] of groups) {
    const used = [...code.matchAll(new RegExp(`\\b${name}\\.([a-zA-Z]+)`, "g"))].map((m) => m[1] as string);
    total += used.length;
    for (const language of ["ar", "en"] as const) for (const w of used) assert.ok(w in table(language), `${language} ${name}.${w}`);
  }
  assert.ok(total >= 20);
});

test("the screen asks for its permissions and goes through the core for every read", () => {
  assert.match(code, /storage\.permissionsOf\(/);
  assert.match(code, /posAccess\(granted\)/);
  assert.match(code, /if \(gate\.name === "hidden"\) return null;/);
  for (const fn of ["searchProducts", "findProductByBarcode", "getProductPackaging"]) assert.match(code, new RegExp(`\\b${fn}\\(`), fn);
  assert.doesNotMatch(code, /\.insert\(|\.update\(|\.transaction\(|\.remove\(|\.delete\(/);
});

test("a barcode is looked up only when it is submitted; typing never puts a product in the cart", () => {
  assert.equal((code.match(/findProductByBarcode\(/g) ?? []).length, 1, "one call, inside submit");
  const submit = code.slice(code.indexOf("async function submit()"), code.indexOf("function changeQuantity"));
  assert.match(submit, /findProductByBarcode\(storage, scope, input\.code\)/);
  assert.match(code, /onSubmitEditing=\{\(\) => \{ void submit\(\); \}\}/);
  assert.match(submit, /if \(input\.kind !== "code"\) return;/);
  assert.ok(code.indexOf("const canSearch") > 0 && code.indexOf("const rows = useMemo") > code.indexOf("const canSearch"));
  const typing = code.slice(code.indexOf("const canSearch"), code.indexOf("const rows = useMemo"));
  assert.doesNotMatch(typing, /findProductByBarcode|addPick|addToPosCart/);
  assert.match(typing, /POS_SEARCH_DELAY_MS/);
  assert.match(typing, /POS_SEARCH_LIMIT/);
});

test("older, slower answers are kept out, a press cannot run twice, and the newest cart is the one changed", () => {
  assert.ok((code.match(/let active = true/g) ?? []).length >= 2);
  assert.ok((code.match(/return \(\) => \{ active = false;/g) ?? []).length >= 2);
  assert.match(code, /if \(busyRef\.current\) return;/);
  assert.match(code, /const cartRef = useRef<PosCart>\(EMPTY_POS_CART\)/);
  assert.match(code, /addToPosCart\(cartRef\.current, pick\)/);
  assert.match(code, /setPosLineQuantity\(cartRef\.current, key, typed\)/);
  assert.match(code, /removePosLine\(cartRef\.current, key\)/);
});

test("nothing typed is shown in an error or logged, and the screen holds no Arabic and no colors of its own", () => {
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(code, /String\(error\)|JSON\.stringify\(error\)/);
  assert.doesNotMatch(code, /[\u0621-\u064A]/, "no Arabic of its own");
  assert.doesNotMatch(code, /<ScrollView\b|Alert\.alert|ToastAndroid/);
  assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b|\brgba?\(/);
});

test("the screen uses the central components and the price is never typed", () => {
  for (const name of ["Button", "Card", "TextField", "NoticeCard", "CardText"]) assert.match(code, new RegExp(`\\b${name}\\b`));
  assert.match(code, /kind="integer"/, "the quantity");
  assert.equal((code.match(/<TextField\b/g) ?? []).length, 2, "the search and the quantity only: there is no price field");
  assert.doesNotMatch(code, /unitPrice\s*[:=]\s*(?:Number|parse)/);
});
