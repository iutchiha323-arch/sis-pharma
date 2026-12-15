// Task 4.22.1. The logic of the sale cart: adding and merging, the typed quantity, removing, the figures, what is sent to the core, picking, and the words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  addToPosCart, cartToSaleInput, EMPTY_POS_CART, pickFromBarcode, pickFromPackaging, POS_LINES_MAX, POS_MONEY_MAX, POS_QUANTITY_MAX, posCartMessage, posCartReady,
  posCartWords, posLineGross, posLineKey, posSubtotal, removePosLine, setPosLineQuantity, type PosCart, type PosPick,
} from "../src/index.ts";
// The rules of the core (no database): the cart must keep the same limits and give the same figures.
import { computeSaleTotals, SALE_LINES_MAX, SALE_MONEY_MAX, SALE_UNIT_QUANTITY_MAX } from "../../core/src/sale-totals.ts";

const pick = (id: string, unitId: string | null = null, price = 100, name = `P${id}`): PosPick => ({ productId: id, name, unitId, unitName: unitId === null ? "box" : "strip", unitPrice: price });
const add = (cart: PosCart, p: PosPick, quantity?: number): PosCart => {
  const r = addToPosCart(cart, p, quantity);
  assert.ok(r.ok, JSON.stringify(r));
  return r.cart;
};
const code = (r: { ok: boolean; code?: string }) => (r.ok ? "ok" : r.code);

test("the limits are the ones of the core", () => {
  assert.equal(POS_LINES_MAX, SALE_LINES_MAX);
  assert.equal(POS_QUANTITY_MAX, SALE_UNIT_QUANTITY_MAX);
  assert.equal(POS_MONEY_MAX, SALE_MONEY_MAX);
});

test("both languages have the same words and every cart code has a message", () => {
  const ar = posCartWords("ar");
  const en = posCartWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors), Object.keys(ar.errors));
  assert.deepEqual(Object.keys(ar.errors), ["pick_invalid", "price_not_set", "lines_full", "quantity_invalid", "quantity_too_large", "line_not_found"]);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.equal(posCartWords("ar"), ar);
  assert.equal(posCartMessage("lines_full", "en"), en.errors.lines_full);
  assert.equal(posCartMessage("nothing", "ar"), ar.errors.pick_invalid);
  assert.equal(posCartMessage(undefined, "en"), en.errors.pick_invalid);
});

test("adding: a new product is a line; the same product and pack adds to its quantity; another pack is another line; order is the order of first adding", () => {
  let cart = add(EMPTY_POS_CART, pick("a"));
  cart = add(cart, pick("b"), 3);
  cart = add(cart, pick("a"), 2);
  cart = add(cart, pick("a", "u1", 40));
  assert.deepEqual(cart.map((l) => [l.key, l.quantity]), [[posLineKey("a", null), 3], [posLineKey("b", null), 3], [posLineKey("a", "u1"), 1]]);
  assert.notEqual(posLineKey("a", null), posLineKey("a", "u1"));
  assert.deepEqual(EMPTY_POS_CART, []);
});

test("adding never changes the cart it is given", () => {
  const before = add(EMPTY_POS_CART, pick("a"), 2);
  const snapshot = JSON.stringify(before);
  add(before, pick("a"), 5);
  add(before, pick("b"));
  assert.equal(JSON.stringify(before), snapshot);
});

test("adding refuses a bad pick, a price of 0, a bad quantity, a full cart and a quantity above the limit", () => {
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a", null, 0))), "price_not_set");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a", null, -5))), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a", null, 2.5))), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, { ...pick("a"), productId: "" })), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, { ...pick("a"), name: "  " })), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, { ...pick("a"), unitId: "" })), "pick_invalid");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, null as unknown as PosPick)), "pick_invalid");
  for (const q of [0, -1, 1.5, Number.NaN, Infinity]) assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a"), q)), "quantity_invalid", String(q));
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a"), POS_QUANTITY_MAX + 1)), "quantity_too_large");
  assert.equal(code(addToPosCart(EMPTY_POS_CART, pick("a"), POS_QUANTITY_MAX)), "ok");
  const near = add(EMPTY_POS_CART, pick("a"), POS_QUANTITY_MAX);
  assert.equal(code(addToPosCart(near, pick("a"))), "quantity_too_large");
  let full: PosCart = EMPTY_POS_CART;
  for (let i = 0; i < POS_LINES_MAX; i += 1) full = add(full, pick(`p${i}`));
  assert.equal(full.length, POS_LINES_MAX);
  assert.equal(code(addToPosCart(full, pick("another"))), "lines_full");
  assert.equal(code(addToPosCart(full, pick("p0"))), "ok"); // an existing line can still grow
});

test("a typed quantity: digits of any script are read; zero, fractions, minus signs and letters are refused", () => {
  const cart = add(EMPTY_POS_CART, pick("a"));
  const key = posLineKey("a", null);
  const set = (text: unknown) => setPosLineQuantity(cart, key, text);
  const value = (text: unknown) => { const r = set(text); return r.ok ? r.cart[0]?.quantity : r.code; };
  assert.equal(value("5"), 5);
  assert.equal(value("٧"), 7);
  assert.equal(value(" 1,250 "), 1250);
  assert.equal(value(String(POS_QUANTITY_MAX)), POS_QUANTITY_MAX);
  assert.equal(value(String(POS_QUANTITY_MAX + 1)), "quantity_too_large");
  assert.equal(value("99999999999999999999"), "quantity_too_large");
  for (const bad of ["0", "٠", "", "  ", "2.5", "-3", "12a", "abc", undefined, null, 5]) assert.equal(value(bad), "quantity_invalid", String(bad));
  assert.equal(code(setPosLineQuantity(cart, "missing", "3")), "line_not_found");
  assert.equal(cart[0]?.quantity, 1, "the cart it was given is not changed");
});

test("removing a line, and an unknown line", () => {
  let cart = add(EMPTY_POS_CART, pick("a"));
  cart = add(cart, pick("b"));
  const r = removePosLine(cart, posLineKey("a", null));
  assert.ok(r.ok);
  assert.deepEqual(r.cart.map((l) => l.productId), ["b"]);
  assert.equal(code(removePosLine(cart, "missing")), "line_not_found");
  assert.equal(cart.length, 2);
});

test("figures: a line is quantity x price; the subtotal is the sum and equals `subtotal` of 4.20; too big is null", () => {
  let cart = add(EMPTY_POS_CART, pick("a", null, 125), 3);
  cart = add(cart, pick("b", "u1", 40), 7);
  assert.equal(posLineGross(cart[0] as never), 375);
  assert.equal(posSubtotal(cart), 655);
  assert.equal(posSubtotal(EMPTY_POS_CART), 0);
  const totals = computeSaleTotals(cart.map((l) => ({ unitQuantity: l.quantity, unitPrice: l.unitPrice })));
  assert.equal(posSubtotal(cart), totals.subtotal);
  assert.equal(posLineGross({ quantity: POS_QUANTITY_MAX, unitPrice: POS_MONEY_MAX }), null);
  assert.equal(posLineGross({ quantity: 1, unitPrice: POS_MONEY_MAX }), POS_MONEY_MAX);
  const big = add(add(EMPTY_POS_CART, pick("a", null, POS_MONEY_MAX)), pick("b", null, 1));
  assert.equal(posSubtotal(big), null);
  assert.equal(posCartReady(big), false);
});

test("the cart is ready when it has a line and every figure is valid", () => {
  assert.equal(posCartReady(EMPTY_POS_CART), false);
  assert.equal(posCartReady(add(EMPTY_POS_CART, pick("a"))), true);
});

test("what is sent to the core holds the product, the pack and the quantity: NO price, discount, tax, name or customer", () => {
  let cart = add(EMPTY_POS_CART, pick("a", null, 125), 3);
  cart = add(cart, pick("b", "u1", 40), 7);
  const input = cartToSaleInput(cart);
  assert.deepEqual(input, { lines: [{ productId: "a", unitId: null, unitQuantity: 3 }, { productId: "b", unitId: "u1", unitQuantity: 7 }] });
  assert.deepEqual(Object.keys(input), ["lines"]);
  for (const line of input.lines) assert.deepEqual(Object.keys(line).sort(), ["productId", "unitId", "unitQuantity"]);
  assert.deepEqual(cartToSaleInput(EMPTY_POS_CART), { lines: [] });
});

test("picking from a product's packaging: the base unit or an active pack; an inactive product or pack, or an unknown pack, gives nothing", () => {
  const packaging = {
    productId: "p1", productName: "Amoxil", productStatus: "active", baseUnit: "box", baseSellingPrice: 500,
    units: [{ id: "u1", name: "strip", sellingPrice: 60, status: "active" }, { id: "u2", name: "old", sellingPrice: 10, status: "inactive" }],
  };
  assert.deepEqual(pickFromPackaging(packaging, null), { productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500 });
  assert.deepEqual(pickFromPackaging(packaging, "u1"), { productId: "p1", name: "Amoxil", unitId: "u1", unitName: "strip", unitPrice: 60 });
  assert.equal(pickFromPackaging(packaging, "u2"), null);
  assert.equal(pickFromPackaging(packaging, "nope"), null);
  assert.equal(pickFromPackaging({ ...packaging, productStatus: "inactive" }, null), null);
});

test("picking from a scanned code: the scanned pack at its price; the base unit takes the base unit's name; an inactive product gives nothing", () => {
  const match = { productId: "p1", productName: "Amoxil", productStatus: "active", unit: { id: "u1", name: "strip" }, sellingPrice: 60 };
  assert.deepEqual(pickFromBarcode(match, "box"), { productId: "p1", name: "Amoxil", unitId: "u1", unitName: "strip", unitPrice: 60 });
  assert.deepEqual(pickFromBarcode({ ...match, unit: null, sellingPrice: 500 }, "box"), { productId: "p1", name: "Amoxil", unitId: null, unitName: "box", unitPrice: 500 });
  assert.equal(pickFromBarcode({ ...match, productStatus: "inactive" }, "box"), null);
});
