// Task 4.16.5.2. The list of purchase requests and orders: it only reads, asks for its permission, keeps old answers out, holds no Arabic of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { purchaseOrderWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

test("every word the screen uses exists in the words, in both languages", () => {
  const code = noComments(read("PurchaseDocsSection.tsx"));
  const used = [...code.matchAll(/\bwords\.([a-zA-Z]+)/g)].map((m) => m[1] as string);
  assert.ok(used.length >= 15);
  for (const language of ["ar", "en"] as const) {
    const words = purchaseOrderWords(language) as unknown as Record<string, unknown>;
    for (const w of used) assert.ok(w in words, `${language} ${w}`);
  }
});

test("the screen only reads: it asks for the permission, writes nothing and holds no Arabic of its own", () => {
  const code = noComments(read("PurchaseDocsSection.tsx"));
  assert.match(code, /has\("purchases\.view"\)/);
  assert.match(code, /if \(state\.name === "hidden"\) return null;/);
  assert.match(code, /listPurchaseRequests/);
  assert.match(code, /listPurchaseOrders/);
  assert.doesNotMatch(code, /\b(?:create|update|approve|cancel|convert)Purchase(?:Request|Order)\b|\.insert\(|\.update\(|\.transaction\(|\.remove\(/);
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.match(read("SignedInScreen.tsx"), /<PurchaseDocsSection storage=\{storage\} \/>/);
});

test("the screen keeps older, slower answers out, and asks the core for pages it accepts", () => {
  const code = noComments(read("PurchaseDocsSection.tsx"));
  assert.ok((code.match(/let active = true/g) ?? []).length >= 1);
  assert.match(code, /return \(\) => \{ active = false; \};/);
  assert.match(code, /PAGE_MAX = 200/);
  assert.match(code, /Math\.min\(PAGE_MAX,/);
});

test("the statuses offered as filters are the ones the database allows for each kind", () => {
  const code = noComments(read("PurchaseDocsSection.tsx"));
  assert.match(code, /request: \["draft", "approved", "converted", "cancelled"\]/);
  assert.match(code, /order: \["draft", "approved", "partially_received", "received", "cancelled"\]/);
});
