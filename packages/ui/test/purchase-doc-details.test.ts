// Task 4.16.5.3. The details of a purchase request or order: approve, and cancel with a written reason, each after a confirmation.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { purchaseOrderWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = () => noComments(read("PurchaseDocDetails.tsx"));

test("every word the screen uses exists in the words, in both languages", () => {
  const used = [...code().matchAll(/\bwords\.([a-zA-Z]+)/g)].map((m) => m[1] as string);
  assert.ok(used.length >= 25);
  for (const language of ["ar", "en"] as const) {
    const words = purchaseOrderWords(language) as unknown as Record<string, unknown>;
    for (const w of used) assert.ok(w in words, `${language} ${w}`);
  }
});

test("only the four steps of the core write, only after the person confirms, and the stale-copy check is passed on", () => {
  const c = code();
  for (const fn of ["approvePurchaseRequest", "approvePurchaseOrder", "cancelPurchaseRequest", "cancelPurchaseOrder"]) assert.match(c, new RegExp(`\\b${fn}\\b`), fn);
  assert.match(c, /getPurchaseRequestView/);
  assert.match(c, /getPurchaseOrderView/);
  assert.doesNotMatch(c, /\bcreatePurchase(?:Request|Order)\b|\bupdatePurchase(?:Request|Order)\b|\bconvertRequestToOrder\b|\.insert\(|\.update\(|\.transaction\(|\.remove\(/);
  assert.match(c, /row_version/);
  // the steps are started only from the confirmation buttons
  assert.equal((c.match(/void act\("approve"\)/g) ?? []).length, 1);
  assert.equal((c.match(/void act\("cancel"\)/g) ?? []).length, 1);
  assert.match(c, /step === "approve"[\s\S]*words\.confirmApprove/);
  assert.match(c, /step === "cancel"[\s\S]*words\.confirmCancel[\s\S]*words\.cancelReasonLabel/);
});

test("the buttons follow purchaseDocActions, nothing is pressed twice, and names the person may not see stay hidden", () => {
  const c = code();
  assert.match(c, /purchaseDocActions\(kind, status, granted\)/);
  assert.match(c, /actions\.approve/);
  assert.match(c, /actions\.cancel/);
  assert.match(c, /if \(busy \|\| state\.name !== "ready"\) return;/);
  assert.match(c, /HIDDEN_CELL/);
  assert.match(c, /namesHidden/);
});

test("old answers are kept out, no exception text is shown, no console, and no Arabic of its own", () => {
  const c = code();
  assert.match(c, /let active = true/);
  assert.match(c, /return \(\) => \{ active = false; \};/);
  assert.doesNotMatch(c, /\bconsole\./);
  assert.doesNotMatch(c, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(c, /[\u0621-\u064A]/);
});

test("a tap on a row of the list opens the details, and closing them reloads the list", () => {
  const list = noComments(read("PurchaseDocsSection.tsx"));
  assert.match(list, /<PurchaseDocDetails storage=\{storage\}/);
  assert.match(list, /onPressRow=\{\(r\) => setOpen\(/);
  assert.match(list, /onBack=\{\(\) => \{ setOpen\(null\); retry\(\); \}\}/);
});
