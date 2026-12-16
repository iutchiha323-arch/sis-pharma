// Task 5.2.3. PDF/print routing and fixed words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runSaleInvoicePdf, saleInvoiceErrorCodeOf, saleInvoiceErrorMessage, saleInvoicePageSize, saleInvoicePdfWords,
  saleInvoiceSuccessMessage, type SaleInvoicePdfRuntime,
} from "../src/sale-invoice-pdf.ts";

function runtime(overrides: Partial<SaleInvoicePdfRuntime> = {}) {
  const calls: string[] = [];
  const value: SaleInvoicePdfRuntime = {
    printToFile: async ({ width, height }) => { calls.push(`file:${width}x${height}`); return { uri: "file:///cache/invoice.pdf" }; },
    isSharingAvailable: async () => { calls.push("available"); return true; },
    sharePdf: async (uri) => { calls.push(`share:${uri}`); },
    printHtml: async () => { calls.push("print"); },
    ...overrides,
  };
  return { value, calls };
}

test("A4 is fixed; a receipt is 80 mm wide and grows with its lines inside fixed bounds", () => {
  assert.deepEqual(saleInvoicePageSize("a4", 500), { width: 595, height: 842 });
  assert.deepEqual(saleInvoicePageSize("receipt_80", 0), { width: 226, height: 400 });
  assert.deepEqual(saleInvoicePageSize("receipt_80", 10), { width: 226, height: 780 });
  assert.equal(saleInvoicePageSize("receipt_80", 100000).height, 5000);
  assert.equal(saleInvoicePageSize("receipt_80", -3).height, 400);
  assert.equal(saleInvoicePageSize("receipt_80", Number.NaN).height, 400);
});

test("Android makes a PDF file and shares it; without sharing it falls back to the print dialog", async () => {
  const first = runtime();
  assert.equal(await runSaleInvoicePdf("<html/>", "android", "a4", first.value, 2), "shared");
  assert.deepEqual(first.calls, ["file:595x842", "available", "share:file:///cache/invoice.pdf"]);
  const second = runtime({ isSharingAvailable: async () => false });
  assert.equal(await runSaleInvoicePdf("<html/>", "android", "receipt_80", second.value, 2), "print_dialog");
  assert.deepEqual(second.calls, ["file:226x400", "print"]);
});

test("Web and Windows (Tauri) use only the print dialog and never make or share a local file", async () => {
  for (const platform of ["web", "windows"]) {
    const current = runtime();
    assert.equal(await runSaleInvoicePdf("<html/>", platform, "a4", current.value), "print_dialog");
    assert.deepEqual(current.calls, ["print"]);
  }
});

test("unsupported platforms, empty HTML and a bad paper size fail without any native call", async () => {
  for (const platform of ["ios", "", null]) {
    const current = runtime();
    await assert.rejects(runSaleInvoicePdf("<html/>", platform, "a4", current.value), /unsupported_platform/);
    assert.deepEqual(current.calls, []);
  }
  const current = runtime();
  await assert.rejects(runSaleInvoicePdf("  ", "android", "a4", current.value), /failed/);
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a3" as never, current.value), /failed/);
  assert.deepEqual(current.calls, []);
});

test("native failures reach the caller; an empty file location is refused", async () => {
  const failing = runtime({ printToFile: async () => { throw new Error("native failure"); } });
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a4", failing.value), /native failure/);
  const noUri = runtime({ printToFile: async () => ({ uri: "" }) });
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a4", noUri.value), /failed/);
  const failingShare = runtime({ sharePdf: async () => { throw new Error("share cancelled"); } });
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a4", failingShare.value), /share cancelled/);
});

test("error codes: own code, or a fixed message code, never native text", () => {
  assert.equal(saleInvoiceErrorCodeOf(Object.assign(new Error("x"), { code: "forbidden" })), "forbidden");
  assert.equal(saleInvoiceErrorCodeOf(new Error("empty_sale")), "empty_sale");
  assert.equal(saleInvoiceErrorCodeOf(new Error("native failure: /data/user/0/secret")), "failed");
  assert.equal(saleInvoiceErrorCodeOf(Object.assign(new Error("x"), { code: "__proto__" })), "failed");
  assert.equal(saleInvoiceErrorCodeOf(null), "failed");
  assert.equal(saleInvoiceErrorCodeOf("forbidden"), "failed");
});

test("Arabic/English words, error messages and success messages are complete and fixed", () => {
  for (const lang of ["ar", "en"] as const) {
    const words = saleInvoicePdfWords(lang);
    assert.ok(words.printInvoice.length > 0 && words.shareTitle.length > 0);
    for (const code of ["forbidden", "not_found", "invalid_id", "sale_not_completed", "empty_sale", "product_name_unavailable", "identity_corrupt", "template_corrupt", "unsupported_platform", "failed"]) {
      assert.ok(saleInvoiceErrorMessage(code, lang).length > 0, `${lang}:${code}`);
    }
    assert.equal(saleInvoiceErrorMessage("__proto__", lang), saleInvoiceErrorMessage("failed", lang));
    assert.equal(saleInvoiceErrorMessage("toString", lang), saleInvoiceErrorMessage("failed", lang));
    assert.equal(saleInvoiceErrorMessage(undefined, lang), saleInvoiceErrorMessage("failed", lang));
    assert.ok(saleInvoiceSuccessMessage("shared", lang).length > 0);
    assert.ok(saleInvoiceSuccessMessage("print_dialog", lang).length > 0);
  }
  assert.notEqual(saleInvoicePdfWords("ar").printInvoice, saleInvoicePdfWords("en").printInvoice);
});
