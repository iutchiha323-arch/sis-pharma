import { describe, expect, it } from "vitest";
import { planSaleRefund, planSaleReturn, SaleReturnError, type SaleReturnQuantityRequest } from "../src/sale-return.ts";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
function codeOf(work: () => unknown): string | null {
  try { work(); return null; } catch (error) { return error instanceof SaleReturnError ? error.code : "unexpected"; }
}

describe("planSaleReturn: quantities", () => {
  it("returns only the selected quantity and reports the balance", () => {
    const request: SaleReturnQuantityRequest = {
      available: [{ saleItemBatchId: A, availableQuantity: 5 }, { saleItemBatchId: B, availableQuantity: 3 }],
      lines: [{ saleItemBatchId: A, quantity: 2 }, { saleItemBatchId: B, quantity: 3 }],
    };
    expect(planSaleReturn(request)).toEqual({
      lines: [
        { saleItemBatchId: A, quantity: 2, remainingQuantity: 3 },
        { saleItemBatchId: B, quantity: 3, remainingQuantity: 0 },
      ],
      totalQuantity: 5,
    });
    expect(request.lines).toEqual([{ saleItemBatchId: A, quantity: 2 }, { saleItemBatchId: B, quantity: 3 }]);
  });

  it("refuses an empty list, invalid quantities, duplicates and unknown sources", () => {
    const available = [{ saleItemBatchId: A, availableQuantity: 2 }];
    expect(codeOf(() => planSaleReturn({ available, lines: [] }))).toBe("lines_invalid");
    for (const quantity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(codeOf(() => planSaleReturn({ available, lines: [{ saleItemBatchId: A, quantity }] }))).toBe("quantity_invalid");
    }
    expect(codeOf(() => planSaleReturn({ available, lines: [{ saleItemBatchId: A, quantity: 1 }, { saleItemBatchId: A, quantity: 1 }] }))).toBe("line_duplicate");
    expect(codeOf(() => planSaleReturn({ available, lines: [{ saleItemBatchId: B, quantity: 1 }] }))).toBe("source_not_available");
    expect(codeOf(() => planSaleReturn({ available, lines: [{ saleItemBatchId: A, quantity: 3 }] }))).toBe("quantity_exceeds_available");
  });

  it("rejects malformed or duplicate availability", () => {
    expect(codeOf(() => planSaleReturn({ available: [{ saleItemBatchId: "bad", availableQuantity: 1 }], lines: [{ saleItemBatchId: A, quantity: 1 }] }))).toBe("request_invalid");
    expect(codeOf(() => planSaleReturn({ available: [{ saleItemBatchId: A, availableQuantity: -1 }], lines: [{ saleItemBatchId: A, quantity: 1 }] }))).toBe("request_invalid");
    expect(codeOf(() => planSaleReturn({ available: [{ saleItemBatchId: A, availableQuantity: 1 }, { saleItemBatchId: A, availableQuantity: 1 }], lines: [{ saleItemBatchId: A, quantity: 1 }] }))).toBe("request_invalid");
  });
});

describe("planSaleRefund: original payment methods", () => {
  it("allocates refund only to available original methods in their stable order", () => {
    expect(planSaleRefund(150, [
      { method: "cash", availableAmount: 100 },
      { method: "card", availableAmount: 200 },
    ])).toEqual({ total: 150, lines: [{ method: "cash", amount: 100 }, { method: "card", amount: 50 }] });
  });

  it("allows a zero-value return without inventing a payment", () => {
    expect(planSaleRefund(0, [])).toEqual({ total: 0, lines: [] });
  });

  it("refuses a return above paid amount and a positive return with no paid records", () => {
    expect(codeOf(() => planSaleRefund(101, [{ method: "cash", availableAmount: 100 }]))).toBe("refund_exceeds_paid");
    expect(codeOf(() => planSaleRefund(1, []))).toBe("refund_unavailable");
  });

  it("rejects unknown, negative, duplicated or invalid payment capacities", () => {
    expect(codeOf(() => planSaleRefund(1, [{ method: "crypto" as never, availableAmount: 1 }]))).toBe("request_invalid");
    expect(codeOf(() => planSaleRefund(1, [{ method: "cash", availableAmount: -1 }]))).toBe("request_invalid");
    expect(codeOf(() => planSaleRefund(1, [{ method: "cash", availableAmount: 1 }, { method: "cash", availableAmount: 1 }]))).toBe("request_invalid");
  });
});
