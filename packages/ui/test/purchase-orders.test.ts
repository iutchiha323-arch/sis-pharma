// Task 4.16.5.1. The words of the purchase request and order screens, and the small helpers behind them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRequestLine, purchaseDocActions, purchaseDocStatusLabel, purchaseOrderWords } from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/purchase-orders.ts", import.meta.url), "utf8");
const migrations = readFileSync(new URL("../../db/src/migrations.generated.ts", import.meta.url), "utf8");

test("both languages have the same words, statuses and messages, none empty", () => {
  const ar = purchaseOrderWords("ar");
  const en = purchaseOrderWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["statuses", "lineErrors", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
});

test("every error the core can give has a message in both languages, in the core's order, and none without a code", () => {
  const union = /export type PurchaseOrderErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 30);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(purchaseOrderWords(language).errors[c], `${language} ${c}`);
  assert.deepEqual(Object.keys(purchaseOrderWords("ar").errors), codes);
  for (const c of Object.keys(purchaseOrderWords("ar").lineErrors)) assert.ok(codes.includes(c), c);
});

test("every status the database allows for a request or an order has a name, and an unknown one is shown as it is", () => {
  const statuses = new Set([...migrations.matchAll(/status IN \(([^)]+)\)/g)].flatMap((m) => [...(m[1] as string).matchAll(/'([a-z_]+)'/g)].map((x) => x[1] as string)));
  for (const s of ["draft", "approved", "converted", "partially_received", "received", "cancelled"]) assert.ok(statuses.has(s), s);
  for (const s of ["draft", "approved", "converted", "partially_received", "received", "cancelled"]) for (const language of ["ar", "en"] as const) {
    assert.notEqual(purchaseDocStatusLabel(s, language), s, `${language} ${s}`);
  }
  assert.equal(purchaseDocStatusLabel("something_new", "ar"), "something_new");
});

test("a request line: count from 1 (Arabic digits too), note up to 500 characters, empty note is none", () => {
  assert.deepEqual(parseRequestLine({ unitQuantity: "٣", note: "  " }), { ok: true, value: { unitQuantity: 3, note: null } });
  assert.deepEqual(parseRequestLine({ unitQuantity: "12", note: " عاجل " }), { ok: true, value: { unitQuantity: 12, note: "عاجل" } });
  for (const bad of ["", "0", "-1", "1.5", "abc"]) assert.deepEqual(parseRequestLine({ unitQuantity: bad, note: "" }), { ok: false, code: "quantity_invalid" }, bad);
  assert.equal(parseRequestLine({ unitQuantity: "1", note: "x".repeat(500) }).ok, true);
  assert.deepEqual(parseRequestLine({ unitQuantity: "1", note: "x".repeat(501) }), { ok: false, code: "note_invalid" });
});

test("buttons follow the status and the permissions, like the core", () => {
  const none = new Set<string>();
  const maker = new Set(["purchases.view", "purchases.create"]);
  const boss = new Set(["purchases.view", "purchases.create", "purchases.void"]);
  assert.deepEqual(purchaseDocActions("order", "draft", none), { edit: false, approve: false, cancel: false, convert: false });
  assert.deepEqual(purchaseDocActions("order", "draft", maker), { edit: true, approve: true, cancel: false, convert: false });
  assert.deepEqual(purchaseDocActions("order", "draft", boss), { edit: true, approve: true, cancel: true, convert: false });
  assert.deepEqual(purchaseDocActions("order", "approved", boss), { edit: false, approve: false, cancel: true, convert: false });
  assert.deepEqual(purchaseDocActions("request", "approved", boss), { edit: false, approve: false, cancel: true, convert: true });
  assert.deepEqual(purchaseDocActions("request", "approved", ["purchases.create"]), { edit: false, approve: false, cancel: false, convert: true });
  for (const status of ["converted", "cancelled", "received", "partially_received"]) {
    assert.deepEqual(purchaseDocActions("request", status, boss), { edit: false, approve: false, cancel: false, convert: false }, status);
  }
});
