import test from "node:test";
import assert from "node:assert/strict";
import { PURCHASE_RETURN_ERROR_CODES, purchaseReturnErrorMessage, purchaseReturnWords } from "../src/purchase-return-form.ts";
test("purchase return copy exists in Arabic and English", () => {
  assert.match(purchaseReturnWords("ar").title, /مرتجعات/);
  assert.match(purchaseReturnWords("en").title, /purchase returns/i);
  assert.match(purchaseReturnWords("ar").amountNote, /لا تُسجّل/);
});
test("every core error has a safe Arabic and English message", () => {
  for (const code of PURCHASE_RETURN_ERROR_CODES) {
    assert.ok(purchaseReturnErrorMessage(code, "ar").length > 0, code);
    assert.ok(purchaseReturnErrorMessage(code, "en").length > 0, code);
  }
  assert.equal(purchaseReturnErrorMessage("unknown", "ar"), purchaseReturnWords("ar").errors.failed);
});
