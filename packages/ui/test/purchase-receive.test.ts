// Task 4.15. The words of the receive-goods screen in both languages.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { purchaseReceiveWords } from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/purchase-receive.ts", import.meta.url), "utf8");

test("both languages have the same words and messages, none empty", () => {
  const ar = purchaseReceiveWords("ar");
  const en = purchaseReceiveWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.errors), Object.keys(ar.errors));
  for (const text of [...Object.values(ar), ...Object.values(en)].flatMap((v) => (typeof v === "string" ? [v] : Object.values(v)))) assert.ok(text.length > 0);
});

test("every error the core can give has a message in both languages, and no message is without a code", () => {
  const union = /export type PurchaseReceiveErrorCode =([^;]+);/.exec(core)?.[1] ?? "";
  const codes = [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
  assert.ok(codes.length >= 15);
  for (const c of codes) for (const language of ["ar", "en"] as const) assert.ok(purchaseReceiveWords(language).errors[c], `${language} ${c}`);
  assert.deepEqual(Object.keys(purchaseReceiveWords("ar").errors), codes);
});
