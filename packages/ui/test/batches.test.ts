// Task 4.11. The batches and expiry screen: words in both languages, the days-left phrase, and how the screen is wired (read only).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { batchWords, expiryDaysText } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const core = readFileSync(new URL("../../core/src/batches.ts", import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("both languages have the same words, filters, states and error codes", () => {
  const ar = batchWords("ar");
  const en = batchWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const part of ["filters", "states", "errors"] as const) assert.deepEqual(Object.keys(en[part]), Object.keys(ar[part]), part);
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
  assert.deepEqual(Object.keys(ar.filters), ["all", "expired", "soon", "valid"]);
  assert.deepEqual(Object.keys(ar.states), ["expired", "soon", "valid"]);
});

test("every error the core can give has a message", () => {
  const union = /export type BatchErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(batchWords(language).errors[c], `${language} ${c}`);
  assert.deepEqual(Object.keys(batchWords("ar").errors).sort(), [...codes].sort(), "no message without a code");
});

test("how many days are left, in words: today, ahead, ago, singular, and nothing for a bad number", () => {
  assert.equal(expiryDaysText(0, "en"), "Expires today");
  assert.equal(expiryDaysText(1, "en"), "1 day left");
  assert.equal(expiryDaysText(16, "en"), "16 days left");
  assert.equal(expiryDaysText(-1, "en"), "Expired 1 day ago");
  assert.equal(expiryDaysText(-165, "en"), "Expired 165 days ago");
  assert.equal(expiryDaysText(0, "ar"), "تنتهي اليوم");
  assert.equal(expiryDaysText(16, "ar"), "متبقٍّ 16 يوم");
  assert.equal(expiryDaysText(-3, "ar"), "انتهت منذ 3 يوم");
  assert.equal(expiryDaysText(1, "ar"), "متبقٍّ يوم واحد");
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1.5, "3" as never, null as never]) assert.equal(expiryDaysText(bad, "en"), "", String(bad));
});

test("the screen only reads: it asks for the permission, writes nothing, never asks for a cost, and holds no Arabic of its own", () => {
  const screen = read("BatchesSection.tsx");
  const code = noComments(screen);
  assert.match(code, /has\("inventory\.view"\)/);
  assert.match(code, /if \(!allowed\) return null;/);
  assert.match(code, /listExpiryOverview\(/);
  assert.doesNotMatch(code, /\bapplyStockMovement\b|\bcreateBatch\b|\bupdateBatch\b|\bfindOrCreateBatch\b|\.insert\(|\.update\(|\.transaction\(|\.remove\(/);
  assert.doesNotMatch(code, /purchasePrice|purchase_price|unit_cost|unitCost|\bcost/i);
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.match(read("SignedInScreen.tsx"), /<BatchesSection storage=\{storage\} \/>/);
});

test("the screen keeps older, slower answers out", () => {
  const code = noComments(read("BatchesSection.tsx"));
  assert.ok((code.match(/let active = true/g) ?? []).length >= 2);
  assert.match(code, /return \(\) => \{ active = false; clearTimeout\(timer\); \};/);
});
