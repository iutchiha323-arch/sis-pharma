// Task 5.2.2. HTML contract of the sales invoice.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSaleInvoiceHtml, type SaleInvoiceInput } from "../src/sale-invoice.ts";

const sample = (): SaleInvoiceInput => ({
  sale: {
    invoiceNo: "S-0001", businessDate: "2026-12-16", customerName: "عميل <مهم>", sellerName: "Cashier",
    subtotal: 3000, discount: 300, tax: 100, total: 2800, status: "completed",
    lines: [
      { lineNo: 1, productName: "دواء <script>alert(1)</script>", unitName: "علبة", unitQuantity: 2, unitPrice: 1000, discount: 100, tax: 50, lineTotal: 1950 },
      { lineNo: 2, productName: "Vitamin C", unitName: null, unitQuantity: 1, unitPrice: 1000, discount: 50, tax: 50, lineTotal: 1000 },
    ],
    payments: [
      { direction: "in", method: "cash", amount: 2800, status: "posted" },
      { direction: "out", method: "wallet", amount: 20, status: "posted" },
      { direction: "in", method: "card", amount: 80, status: "void" },
    ],
  },
  pharmacy: { name: "صيدلية <النور>", address: "شارع 1", phone: "+967 700 123 456", currencyCode: "YER" },
  template: { style: "classic", paperSize: "a4", showAddress: true, showPhone: true, footerText: "شكراً <b>لكم</b>" },
});

test("Arabic is RTL, English is LTR, and every typed text is escaped", () => {
  const html = buildSaleInvoiceHtml(sample(), "ar");
  assert.match(html, /<html lang="ar" dir="rtl">/);
  for (const text of ["صيدلية &lt;النور&gt;", "عميل &lt;مهم&gt;", "&lt;script&gt;", "&lt;b&gt;لكم"]) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<script|<b>/i);
  assert.match(buildSaleInvoiceHtml(sample(), "en"), /<html lang="en" dir="ltr">/);
});

test("discounts are separated and amounts are grouped like the app", () => {
  const html = buildSaleInvoiceHtml(sample(), "en");
  assert.match(html, /Line discount<\/td><td class="num"><bdi dir="ltr">150 YER/);
  assert.match(html, /Invoice discount<\/td><td class="num"><bdi dir="ltr">150 YER/);
  assert.match(html, /2,800 YER/);
});

test("only posted incoming payments are shown", () => {
  const html = buildSaleInvoiceHtml(sample(), "en");
  assert.match(html, /Cash/);
  assert.doesNotMatch(html, /Card|Wallet/);
  const data = sample();
  data.sale.payments = [];
  assert.match(buildSaleInvoiceHtml(data, "en"), /No posted payment records/);
});

test("80 mm receipt stacks the items and hidden fields stay hidden", () => {
  const data = sample();
  data.template = { style: "modern", paperSize: "receipt_80", showAddress: false, showPhone: false, footerText: null };
  const html = buildSaleInvoiceHtml(data, "ar");
  assert.match(html, /max-width:74mm/);
  assert.doesNotMatch(html, /<thead>|<footer>|شارع 1|700 123 456/);
  assert.match(html, /Vitamin C/);
});

test("unsafe data fails closed", () => {
  const cases: [string, (d: SaleInvoiceInput) => void][] = [
    ["sale_not_completed", (d) => { d.sale.status = "draft"; }],
    ["empty_sale", (d) => { d.sale.lines = []; }],
    ["product_name_unavailable", (d) => { d.sale.lines = [{ ...d.sale.lines[0]!, productName: null }]; }],
    ["identity_corrupt", (d) => { d.pharmacy.currencyCode = "<x>"; }],
    ["failed", (d) => { d.sale.discount = 1; }],
    ["failed", (d) => { d.sale.total = 1.5; }],
  ];
  for (const [code, change] of cases) {
    const data = sample();
    change(data);
    assert.throws(() => buildSaleInvoiceHtml(data, "ar"), { message: code });
  }
});
