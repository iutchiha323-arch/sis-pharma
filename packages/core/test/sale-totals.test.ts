import { describe, expect, it } from "vitest";
import {
  SALE_LINES_MAX, SALE_MONEY_MAX, SaleTotalsError, computeSaleTotals, percentOf, saleHasDiscount, splitProportionally,
  type SaleDiscount, type SaleLineFigures, type SaleTotalsErrorCode,
} from "../src/sale-totals.ts";

const amount = (n: number): SaleDiscount => ({ kind: "amount", amount: n });
const percent = (bp: number): SaleDiscount => ({ kind: "percent", basisPoints: bp });
function codeOf(work: () => unknown): SaleTotalsErrorCode | "no error" {
  try { work(); return "no error"; } catch (error) { return error instanceof SaleTotalsError ? error.code : "no error"; }
}

describe("computeSaleTotals: the basic figures", () => {
  it("بلا خصم ولا ضريبة: الإجمالي هو مجموع الأسطر", () => {
    const t = computeSaleTotals([{ unitQuantity: 2, unitPrice: 500 }, { unitQuantity: 1, unitPrice: 250 }]);
    expect(t.subtotal).toBe(1250);
    expect(t.discount).toBe(0);
    expect(t.tax).toBe(0);
    expect(t.total).toBe(1250);
    expect(t.lines.map((l) => l.lineTotal)).toEqual([1000, 250]);
  });

  it("الضريبة تُضاف فوق السعر", () => {
    const t = computeSaleTotals([{ unitQuantity: 3, unitPrice: 1000, taxRateBasisPoints: 1500 }]);
    expect(t.lines[0]).toEqual({ gross: 3000, discount: 0, invoiceShare: 0, taxable: 3000, tax: 450, lineTotal: 3450 });
    expect(t.tax).toBe(450);
    expect(t.total).toBe(3450);
  });

  it("سطر معفى (0) وسطر خاضع في الفاتورة نفسها", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 1000 }, { unitQuantity: 1, unitPrice: 1000, taxRateBasisPoints: 1000 }]);
    expect(t.tax).toBe(100);
    expect(t.total).toBe(2100);
  });

  it("خصم السطر نسبة مئوية: تُحسب الضريبة بعده", () => {
    const t = computeSaleTotals([{ unitQuantity: 2, unitPrice: 1000, discount: percent(1000), taxRateBasisPoints: 1000 }]);
    expect(t.lines[0]).toEqual({ gross: 2000, discount: 200, invoiceShare: 0, taxable: 1800, tax: 180, lineTotal: 1980 });
    expect(t.discount).toBe(200);
    expect(t.total).toBe(1980);
  });

  it("خصم السطر مبلغ ثابت", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 900, discount: amount(150) }]);
    expect(t.total).toBe(750);
  });

  it("سعر صفر مسموح (هدية) والإجمالي صفر", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 0, taxRateBasisPoints: 1500 }]);
    expect(t.total).toBe(0);
    expect(t.tax).toBe(0);
  });
});

describe("computeSaleTotals: خصم الفاتورة", () => {
  it("يُوزَّع على الأسطر بنسبة صافيها ومجموع الأجزاء يساوي الخصم تماماً", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 1000 }, { unitQuantity: 1, unitPrice: 2000 }], amount(100));
    expect(t.lines.map((l) => l.invoiceShare)).toEqual([33, 67]);
    expect(t.invoiceDiscount).toBe(100);
    expect(t.discount).toBe(100);
    expect(t.total).toBe(2900);
  });

  it("الضريبة تُحسب بعد خصم الفاتورة", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 1000, taxRateBasisPoints: 1000 }], amount(100));
    expect(t.lines[0]?.taxable).toBe(900);
    expect(t.tax).toBe(90);
    expect(t.total).toBe(990); // 1000 - 100 + 90
    expect(t.lines[0]?.lineTotal).toBe(1090); // the line does not hold the invoice discount
  });

  it("خصم الفاتورة نسبة مئوية من الصافي بعد خصم الأسطر", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 1000, discount: amount(200) }, { unitQuantity: 1, unitPrice: 200 }], percent(1000));
    expect(t.invoiceDiscount).toBe(100); // 10 % of 1000
    expect(t.discount).toBe(300);
    expect(t.total).toBe(900);
  });

  it("خصم يساوي الصافي كاملاً مسموح: الإجمالي صفر والضريبة صفر", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 500, taxRateBasisPoints: 1500 }], amount(500));
    expect(t.total).toBe(0);
    expect(t.tax).toBe(0);
  });

  it("لا يصيب سطراً أكثر من صافيه", () => {
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: 1 }, { unitQuantity: 1, unitPrice: 1 }, { unitQuantity: 1, unitPrice: 1 }], amount(3));
    expect(t.lines.map((l) => l.invoiceShare)).toEqual([1, 1, 1]);
    expect(t.total).toBe(0);
  });
});

describe("التقريب", () => {
  it("نصف يُقرَّب للأعلى", () => {
    expect(percentOf(5, 1000)).toBe(1); // 0.5
    expect(percentOf(4, 1000)).toBe(0); // 0.4
    expect(percentOf(15, 1000)).toBe(2); // 1.5
    expect(percentOf(0, 1500)).toBe(0);
  });

  it("ضريبة كل سطر تُقرَّب مرة واحدة على السطر وضريبة الفاتورة مجموعها", () => {
    const line: SaleLineFigures = { unitQuantity: 1, unitPrice: 5, taxRateBasisPoints: 1000 };
    const t = computeSaleTotals([line, line, line]);
    expect(t.lines.map((l) => l.tax)).toEqual([1, 1, 1]);
    expect(t.tax).toBe(3);
  });

  it("مبلغ كبير جداً لا يفقد رقماً", () => {
    expect(percentOf(SALE_MONEY_MAX, 1)).toBe(SALE_MONEY_MAX / 10_000);
    const t = computeSaleTotals([{ unitQuantity: 1, unitPrice: SALE_MONEY_MAX, discount: percent(10_000) }]);
    expect(t.total).toBe(0);
  });
});

describe("splitProportionally", () => {
  it("المجموع دائماً يساوي المطلوب", () => {
    expect(splitProportionally(2, [1, 1, 1])).toEqual([1, 1, 0]);
    expect(splitProportionally(100, [1000, 2000])).toEqual([33, 67]);
    expect(splitProportionally(0, [5, 5])).toEqual([0, 0]);
    expect(splitProportionally(0, [0, 0])).toEqual([0, 0]);
  });
  it("يرفض أكثر من مجموع الأوزان", () => {
    expect(codeOf(() => splitProportionally(11, [5, 5]))).toBe("discount_invalid");
  });
});

describe("الأخطاء", () => {
  const one: SaleLineFigures = { unitQuantity: 1, unitPrice: 1000 };
  it("لا أسطر أو أسطر كثيرة", () => {
    expect(codeOf(() => computeSaleTotals([]))).toBe("lines_invalid");
    expect(codeOf(() => computeSaleTotals(Array.from({ length: SALE_LINES_MAX + 1 }, () => one)))).toBe("lines_invalid");
  });
  it("كمية غير صالحة", () => {
    for (const q of [0, -1, 1.5, Number.NaN, 1_000_001]) expect(codeOf(() => computeSaleTotals([{ ...one, unitQuantity: q }]))).toBe("quantity_invalid");
  });
  it("سعر غير صالح أو كبير", () => {
    for (const p of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) expect(codeOf(() => computeSaleTotals([{ ...one, unitPrice: p }]))).toBe("price_invalid");
    expect(codeOf(() => computeSaleTotals([{ ...one, unitPrice: SALE_MONEY_MAX + 1 }]))).toBe("amount_too_large");
    expect(codeOf(() => computeSaleTotals([{ unitQuantity: 1_000_000, unitPrice: SALE_MONEY_MAX }]))).toBe("amount_too_large");
  });
  it("خصم السطر أكبر من السطر أو غير صالح", () => {
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: amount(1001) }]))).toBe("discount_invalid");
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: amount(-1) }]))).toBe("discount_invalid");
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: amount(1.5) }]))).toBe("discount_invalid");
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: percent(10_001) }]))).toBe("discount_invalid");
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: percent(-1) }]))).toBe("discount_invalid");
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: { kind: "other" } as unknown as SaleDiscount }]))).toBe("discount_invalid");
  });
  it("خصم الفاتورة أكبر من الصافي", () => {
    expect(codeOf(() => computeSaleTotals([{ ...one, discount: amount(400) }], amount(601)))).toBe("discount_invalid");
    expect(codeOf(() => computeSaleTotals([one], percent(10_001)))).toBe("discount_invalid");
  });
  it("نسبة الضريبة غير صالحة", () => {
    for (const r of [-1, 10_001, 1.5, Number.NaN]) expect(codeOf(() => computeSaleTotals([{ ...one, taxRateBasisPoints: r }]))).toBe("tax_invalid");
  });
  it("رسالة الخطأ لا تحمل المبلغ المكتوب", () => {
    try { computeSaleTotals([{ ...one, discount: amount(987_654) }]); } catch (error) { expect(String((error as Error).message)).not.toContain("987654"); }
  });
});

describe("saleHasDiscount", () => {
  it("يعرف وجود الخصم لفرض صلاحية sales.discount عند الحفظ", () => {
    expect(saleHasDiscount(computeSaleTotals([{ unitQuantity: 1, unitPrice: 100 }]))).toBe(false);
    expect(saleHasDiscount(computeSaleTotals([{ unitQuantity: 1, unitPrice: 100, discount: amount(1) }]))).toBe(true);
    expect(saleHasDiscount(computeSaleTotals([{ unitQuantity: 1, unitPrice: 100 }], percent(500)))).toBe(true);
  });
});

describe("القيود نفسها التي تحملها قاعدة البيانات، على حالات عشوائية ثابتة البذرة", () => {
  it("line_total وtotal ومجموع الحصص وعدم السالب", () => {
    let seed = 20_261_215;
    const next = (max: number): number => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed % (max + 1); };
    for (let round = 0; round < 300; round += 1) {
      const lines: SaleLineFigures[] = Array.from({ length: 1 + next(7) }, () => {
        const q = 1 + next(20);
        const p = next(50_000);
        const gross = q * p;
        const kind = next(2);
        return {
          unitQuantity: q, unitPrice: p, taxRateBasisPoints: next(3) === 0 ? 0 : next(2500),
          ...(kind === 0 ? {} : kind === 1 ? { discount: amount(next(gross)) } : { discount: percent(next(10_000)) }),
        };
      });
      const probe = computeSaleTotals(lines);
      const net = probe.subtotal - probe.lineDiscounts;
      const invoice = next(2) === 0 ? undefined : next(2) === 0 ? amount(next(net)) : percent(next(10_000));
      const t = computeSaleTotals(lines, invoice);
      expect(t.total).toBe(t.subtotal - t.discount + t.tax);
      expect(t.discount).toBe(t.lineDiscounts + t.invoiceDiscount);
      expect(t.lines.reduce((s, l) => s + l.invoiceShare, 0)).toBe(t.invoiceDiscount);
      expect(t.lines.reduce((s, l) => s + l.tax, 0)).toBe(t.tax);
      expect(t.lines.reduce((s, l) => s + l.lineTotal, 0) - t.invoiceDiscount).toBe(t.total);
      for (const [i, l] of t.lines.entries()) {
        const f = lines[i] as SaleLineFigures;
        expect(l.lineTotal).toBe(f.unitQuantity * f.unitPrice - l.discount + l.tax);
        expect(l.invoiceShare).toBeLessThanOrEqual(l.gross - l.discount);
        expect(l.taxable).toBeGreaterThanOrEqual(0);
        expect(l.lineTotal).toBeGreaterThanOrEqual(0);
      }
      expect(t.total).toBeGreaterThanOrEqual(0);
    }
  });
});
