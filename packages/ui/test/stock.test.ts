// Task 4.10. The stock screen: words in both languages, the names of movement types, and how the screen is wired (read only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { movementTimeText, movementTypeLabel, stockWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const core = readFileSync(new URL("../../core/src/stock.ts", import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("both languages have the same words, levels, statuses, movement types and error codes", () => {
  const ar = stockWords("ar");
  const en = stockWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["levels", "statuses", "movementTypes", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.deepEqual(Object.keys(ar.levels), ["all", "out", "low", "ok", "over"]);
});

test("every error the core can give has a message", () => {
  const union = /export type StockErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(stockWords(language).errors[c], `${language} ${c}`);
});

test("every movement type of the core has a name in both languages, and the database accepts exactly these types", () => {
  const list = /export const MOVEMENT_TYPES = \[([^\]]+)\]/.exec(core)?.[1] ?? "";
  const types = [...list.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.equal(types.length, 7);
  for (const t of types) for (const language of ["ar", "en"] as const) {
    assert.ok(stockWords(language).movementTypes[t], `${language} ${t}`);
    assert.equal(movementTypeLabel(t, language), stockWords(language).movementTypes[t]);
  }
  assert.deepEqual(Object.keys(stockWords("ar").movementTypes), types);
  const schema = readFileSync(new URL("../../db/schema/0001_initial.sql", import.meta.url), "utf8");
  const inSchema = /inventory_movements \([\s\S]*?type TEXT NOT NULL CHECK \(type IN \(([^)]+)\)\)/.exec(schema)?.[1] ?? "";
  assert.deepEqual([...inSchema.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]), types);
});

test("a movement type that is not known is shown as it is, never hidden", () => {
  assert.equal(movementTypeLabel("something_new", "ar"), "something_new");
  assert.equal(movementTypeLabel("sale", "en"), "Sale");
});

test("the time of a movement: device clock, digits 0-9, nothing for a bad value", () => {
  assert.equal(movementTimeText(new Date(2026, 5, 15, 9, 7).getTime()), "2026-06-15 09:07");
  assert.equal(movementTimeText(new Date(2026, 0, 1, 0, 0).getTime()), "2026-01-01 00:00");
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 8.64e15 + 1, "x" as never, null as never]) assert.equal(movementTimeText(bad), "", String(bad));
});

test("the screen only reads: it asks for the permission, writes nothing, and holds no Arabic of its own", () => {
  const screen = read("StockSection.tsx");
  const code = noComments(screen);
  assert.match(code, /has\("inventory\.view"\)/);
  assert.match(code, /if \(!allowed\) return null;/);
  assert.doesNotMatch(code, /\bapplyStockMovement\b|\.insert\(|\.update\(|\.transaction\(|\.remove\(/);
  assert.doesNotMatch(code, /\b(?:createProduct|updateProduct|setupFirstOwner)\b/);
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.match(read("SignedInScreen.tsx"), /<StockSection storage=\{storage\} \/>/);
});

test("the screen keeps older, slower answers out and never shows one movement twice", () => {
  const code = noComments(read("StockSection.tsx"));
  assert.ok((code.match(/let active = true/g) ?? []).length >= 3);
  assert.match(code, /return \(\) => \{ active = false; clearTimeout\(timer\); \};/);
  assert.match(code, /if \(loadingMore \|\| movements\.name !== "ready"\) return;/);
  assert.match(code, /new Set\(movements\.items\.map\(\(m\) => m\.id\)\)/);
  assert.match(code, /offset: movements\.items\.length/);
});

test("the screen never asks for a purchase price or a cost", () => {
  const code = noComments(read("StockSection.tsx"));
  assert.doesNotMatch(code, /purchasePrice|purchase_price|unit_cost|unitCost|\bcost/i); // "purchase_receive" is a movement type, not a price
});
