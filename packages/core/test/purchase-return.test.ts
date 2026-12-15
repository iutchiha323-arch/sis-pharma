import { describe, expect, it } from "vitest";
import { planPurchaseReturn, PurchaseReturnError, type PurchaseReturnQuantityRequest } from "../src/purchase-return.ts";
const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
function codeOf(work: () => unknown): string | null {
  try { work(); return null; } catch (error) { return error instanceof PurchaseReturnError ? error.code : "unexpected"; }
}
describe("planPurchaseReturn: supplier return quantities", () => {
  it("accepts only selected base quantities and reports the remaining amount", () => {
    const request: PurchaseReturnQuantityRequest = {
      available: [{ purchaseItemId: A, availableQuantity: 5 }, { purchaseItemId: B, availableQuantity: 3 }],
      lines: [{ purchaseItemId: A, quantity: 2 }, { purchaseItemId: B, quantity: 3 }],
    };
    expect(planPurchaseReturn(request)).toEqual({
      lines: [
        { purchaseItemId: A, quantity: 2, remainingQuantity: 3 },
        { purchaseItemId: B, quantity: 3, remainingQuantity: 0 },
      ],
      totalQuantity: 5,
    });
    expect(request.lines).toEqual([{ purchaseItemId: A, quantity: 2 }, { purchaseItemId: B, quantity: 3 }]);
  });
  it("rejects empty, invalid, duplicate, unknown and excessive quantities", () => {
    const available = [{ purchaseItemId: A, availableQuantity: 2 }];
    expect(codeOf(() => planPurchaseReturn({ available, lines: [] }))).toBe("lines_invalid");
    for (const quantity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(codeOf(() => planPurchaseReturn({ available, lines: [{ purchaseItemId: A, quantity }] }))).toBe("quantity_invalid");
    }
    expect(codeOf(() => planPurchaseReturn({ available, lines: [{ purchaseItemId: A, quantity: 1 }, { purchaseItemId: A, quantity: 1 }] }))).toBe("line_duplicate");
    expect(codeOf(() => planPurchaseReturn({ available, lines: [{ purchaseItemId: B, quantity: 1 }] }))).toBe("source_not_available");
    expect(codeOf(() => planPurchaseReturn({ available, lines: [{ purchaseItemId: A, quantity: 3 }] }))).toBe("quantity_exceeds_available");
  });
  it("rejects malformed or duplicate availability", () => {
    expect(codeOf(() => planPurchaseReturn({ available: [{ purchaseItemId: "bad", availableQuantity: 1 }], lines: [{ purchaseItemId: A, quantity: 1 }] }))).toBe("request_invalid");
    expect(codeOf(() => planPurchaseReturn({ available: [{ purchaseItemId: A, availableQuantity: -1 }], lines: [{ purchaseItemId: A, quantity: 1 }] }))).toBe("request_invalid");
    expect(codeOf(() => planPurchaseReturn({ available: [{ purchaseItemId: A, availableQuantity: 1 }, { purchaseItemId: A, availableQuantity: 2 }], lines: [{ purchaseItemId: A, quantity: 1 }] }))).toBe("request_invalid");
  });
});
