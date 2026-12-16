// Task 5.2.3. Source-level wiring of the invoice button (this does NOT render React Native; see docs/SALE-INVOICE-CHECKLIST.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

test("the PDF button shows only for completed invoices and users with documents.print", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /granted\.has\("documents\.print"\)/);
  assert.match(source, /hasDocumentPrint\s*&&\s*detail\.status\s*===\s*"completed"/);
  assert.match(source, /getSaleInvoiceData\s*\(/);
  assert.match(source, /buildSaleInvoiceHtml\s*\(/);
  assert.match(source, /runSaleInvoicePdf\s*\(/);
  assert.match(source, /Sharing\.shareAsync\s*\(/);
  assert.match(source, /Print\.printToFileAsync\s*\(/);
  assert.match(source, /Print\.printAsync\s*\(/);
});

test("the handler rechecks session and permission, ignores double taps and never changes sales or stock", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  const start = source.indexOf("async function createInvoicePdf");
  assert.ok(start >= 0);
  const handler = source.slice(start, source.indexOf("const hasMore", start));
  assert.match(handler, /getCurrentSession\s*\(/);
  assert.match(handler, /permissionsOf\s*\(/);
  assert.match(handler, /granted\.has\("documents\.print"\)/);
  assert.match(handler, /invoiceBusyRef\.current/);
  assert.match(handler, /saleInvoiceErrorCodeOf\s*\(/);
  assert.doesNotMatch(handler, /\b(?:createSale|updateSale|voidSale|refundSale|applyStockMovement|createSaleReturn)\s*\(/);
  assert.doesNotMatch(source, /\b(?:error|err|e)\.message\b/);
});

test("5.2.3 exports its UI API and purchase invoices and returns stay out of scope", () => {
  assert.match(read("packages/ui/src/index.ts"), /export \* from "\.\/sale-invoice-pdf\.ts";/);
  const arch = read("docs/ARCHITECTURE.md");
  const section = arch.slice(arch.indexOf("### 5.2.3"));
  assert.ok(section.startsWith("### 5.2.3"));
  assert.doesNotMatch(section, /purchase invoice generation|purchase return PDF/);
});
