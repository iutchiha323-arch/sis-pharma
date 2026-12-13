// Task 4.9. The customers screen: words in both languages, text to values, errors to fields, and how the screen is wired.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EMPTY_CUSTOMER_FORM, parseCustomerForm, customerErrorField, customerFormFrom, customerWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("both languages have the same words and the same error codes", () => {
  const ar = customerWords("ar");
  const en = customerWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors), Object.keys(ar.errors));
  assert.deepEqual(Object.keys(en.statuses), Object.keys(ar.statuses));
  for (const text of [...Object.values(ar.errors), ...Object.values(en.errors)]) assert.ok(text.length > 0);
});

test("every error the core can give has a message", () => {
  const core = readFileSync(new URL("../../core/src/customers.ts", import.meta.url), "utf8");
  const union = /export type CustomerErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 9);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(customerWords(language).errors[c], `${language} ${c}`);
});

test("the form becomes values: empty optional fields clear (null), the name is passed on as typed", () => {
  assert.deepEqual(parseCustomerForm({ name: " Alpha ", phone: "  ", address: "", notes: "x" }), { name: " Alpha ", phone: null, address: null, notes: "x" });
  assert.deepEqual(parseCustomerForm(EMPTY_CUSTOMER_FORM), { name: "", phone: null, address: null, notes: null });
  assert.deepEqual(customerFormFrom({ name: "A", phone: null, address: "road", notes: null }), { name: "A", phone: "", address: "road", notes: "" });
});

test("each error is shown under its own field", () => {
  assert.equal(customerErrorField("name_invalid"), "name");
  assert.equal(customerErrorField("phone_invalid"), "phone");
  assert.equal(customerErrorField("address_invalid"), "address");
  assert.equal(customerErrorField("notes_invalid"), "notes");
  for (const c of ["forbidden", "conflict", "not_found", "failed", "status_invalid"]) assert.equal(customerErrorField(c), undefined, c);
});

test("the screen asks for permission, blocks a double save, sends the version, and holds no Arabic of its own", () => {
  const screen = read("CustomersSection.tsx");
  assert.match(screen, /has\("customers\.manage"\)/);
  assert.match(screen, /has\("customers\.view"\)/);
  assert.match(screen, /if \(busy \|\| form === null\) return;/);
  assert.match(screen, /expectedVersion: target\.version/);
  assert.doesNotMatch(screen, /\bconsole\./);
  assert.doesNotMatch(noComments(screen), /[\u0621-\u064A]/);
  assert.match(read("SignedInScreen.tsx"), /<CustomersSection storage=\{storage\} \/>/);
});
