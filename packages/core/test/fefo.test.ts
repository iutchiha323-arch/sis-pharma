import { describe, expect, it } from "vitest";
import { allocateFefo, InsufficientStockError, type Batch } from "../src/fefo.js";

const today = "2026-12-08";

describe("allocateFefo", () => {
  it("يسحب من الدفعة الأقرب انتهاءً أولاً", () => {
    const batches: Batch[] = [
      { id: "B", quantity: 10, expiryDate: "2027-06-01" },
      { id: "A", quantity: 10, expiryDate: "2027-01-01" },
    ];
    expect(allocateFefo(batches, 4, today)).toEqual([{ batchId: "A", quantity: 4 }]);
  });

  it("يوزع على أكثر من دفعة عند الحاجة", () => {
    const batches: Batch[] = [
      { id: "A", quantity: 3, expiryDate: "2027-01-01" },
      { id: "B", quantity: 10, expiryDate: "2027-06-01" },
    ];
    expect(allocateFefo(batches, 5, today)).toEqual([
      { batchId: "A", quantity: 3 },
      { batchId: "B", quantity: 2 },
    ]);
  });

  it("لا يبيع دفعة منتهية أبداً", () => {
    const batches: Batch[] = [
      { id: "OLD", quantity: 100, expiryDate: "2026-12-07" },
      { id: "OK", quantity: 2, expiryDate: "2027-01-01" },
    ];
    expect(() => allocateFefo(batches, 3, today)).toThrow(InsufficientStockError);
    expect(allocateFefo(batches, 2, today)).toEqual([{ batchId: "OK", quantity: 2 }]);
  });

  it("دفعة تنتهي اليوم ما زالت صالحة", () => {
    const batches: Batch[] = [{ id: "A", quantity: 1, expiryDate: today }];
    expect(allocateFefo(batches, 1, today)).toEqual([{ batchId: "A", quantity: 1 }]);
  });

  it("يرفض الكميات غير الصالحة", () => {
    expect(() => allocateFefo([], 0, today)).toThrow(RangeError);
    expect(() => allocateFefo([], 1.5, today)).toThrow(RangeError);
  });

  it("لا يعدّل المدخلات", () => {
    const batches: Batch[] = [
      { id: "B", quantity: 5, expiryDate: "2027-06-01" },
      { id: "A", quantity: 5, expiryDate: "2027-01-01" },
    ];
    const copy = structuredClone(batches);
    allocateFefo(batches, 3, today);
    expect(batches).toEqual(copy);
  });
});
