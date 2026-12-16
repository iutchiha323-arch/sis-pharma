// Task 5.2.2. PURE HTML layout of one sales invoice. No storage, PDF, sharing or screen.
import { formatCashAmount } from "./cash-drawer.ts";
import { palettes } from "./colors.ts";
import type { AppLanguage } from "./rtl.ts";

/** Same shape as SaleInvoiceData of @sis/core (a test passes the real one). */
export interface SaleInvoiceInput {
  sale: {
    invoiceNo: string;
    businessDate: string;
    customerName: string | null;
    sellerName: string | null;
    subtotal: number;
    discount: number;
    tax: number;
    total: number;
    status: string;
    lines: readonly {
      lineNo: number; productName: string | null; unitName: string | null; unitQuantity: number;
      unitPrice: number; discount: number; tax: number; lineTotal: number;
    }[];
    payments: readonly { direction: string; method: "cash" | "card" | "bank_transfer" | "wallet" | "other"; amount: number; status: string }[];
  };
  pharmacy: { name: string; address: string | null; phone: string | null; currencyCode: string };
  template: {
    style: "classic" | "modern" | "compact";
    paperSize: "a4" | "receipt_80";
    showAddress: boolean;
    showPhone: boolean;
    footerText: string | null;
  };
}

const AR = {
  title: "فاتورة بيع", invoiceNo: "رقم الفاتورة", date: "التاريخ", customer: "العميل", seller: "البائع",
  address: "العنوان", phone: "الهاتف", item: "الصنف", unit: "الوحدة", quantity: "الكمية", unitPrice: "سعر الوحدة",
  lineDiscount: "خصم الأصناف", invoiceDiscount: "خصم الفاتورة", tax: "الضريبة", lineTotal: "إجمالي الصنف",
  subtotal: "الإجمالي قبل الخصم", total: "الإجمالي النهائي", payments: "المدفوعات", noPayments: "لا توجد دفعات مسجلة",
  cash: "نقدًا", card: "بطاقة", bank_transfer: "تحويل بنكي", wallet: "محفظة", other: "أخرى",
};

const EN: typeof AR = {
  title: "Sales invoice", invoiceNo: "Invoice number", date: "Date", customer: "Customer", seller: "Seller",
  address: "Address", phone: "Phone", item: "Item", unit: "Unit", quantity: "Quantity", unitPrice: "Unit price",
  lineDiscount: "Line discount", invoiceDiscount: "Invoice discount", tax: "Tax", lineTotal: "Line total",
  subtotal: "Subtotal before discount", total: "Final total", payments: "Payments", noPayments: "No posted payment records",
  cash: "Cash", card: "Card", bank_transfer: "Bank transfer", wallet: "Wallet", other: "Other",
};

export type SaleInvoiceWords = typeof AR;
export function saleInvoiceWords(language: AppLanguage): SaleInvoiceWords { return language === "en" ? EN : AR; }

const ESCAPES: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escapeHtml = (value: string): string => value.replace(/[&<>"']/g, (c) => ESCAPES[c]!);

/** Fails closed with a fixed code; returns the part of the discount that belongs to the whole invoice. */
function validate({ sale, pharmacy, template }: SaleInvoiceInput): number {
  if (sale.status !== "completed") throw new Error("sale_not_completed");
  if (sale.lines.length === 0) throw new Error("empty_sale");
  if (!pharmacy.name.trim() || !/^[A-Z]{3}$/.test(pharmacy.currencyCode)) throw new Error("identity_corrupt");
  if (!["classic", "modern", "compact"].includes(template.style) || !["a4", "receipt_80"].includes(template.paperSize)) {
    throw new Error("template_corrupt");
  }
  if (sale.lines.some((line) => !line.productName?.trim())) throw new Error("product_name_unavailable");
  const numbers = [
    sale.subtotal, sale.discount, sale.tax, sale.total,
    ...sale.lines.flatMap((l) => [l.lineNo, l.unitQuantity, l.unitPrice, l.discount, l.tax, l.lineTotal]),
    ...sale.payments.map((p) => p.amount),
  ];
  if (!numbers.every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error("failed");
  const invoiceDiscount = sale.discount - sale.lines.reduce((sum, line) => sum + line.discount, 0);
  if (!Number.isSafeInteger(invoiceDiscount) || invoiceDiscount < 0) throw new Error("failed");
  return invoiceDiscount;
}

function styles({ style, paperSize }: SaleInvoiceInput["template"]): string {
  const c = palettes.white; // Printed paper is always white, whatever the app theme is.
  const paper = paperSize === "a4"
    ? "@page{size:A4;margin:14mm}body{max-width:182mm;font-size:12px}"
    : "@page{margin:3mm}body{max-width:74mm;font-size:10px}";
  const look = style === "modern"
    ? `.brand{border:0;background:${c.accentSoft};border-radius:8px;padding:12px}h2{color:${c.accent}}`
    : style === "compact" ? "h1{font-size:15px}h2{font-size:13px;margin:6px 0}th,td{padding:2px 3px}" : "";
  return `${paper}*{box-sizing:border-box}body{margin:0 auto;background:${c.background};color:${c.text};font-family:Cairo,"Noto Naskh Arabic",Tahoma,Arial,sans-serif;line-height:1.5}`
    + `.brand{text-align:center;border-bottom:2px solid ${c.text};padding-bottom:8px}h1{font-size:19px;margin:0}h2{font-size:16px;text-align:center}`
    + `table{width:100%;border-collapse:collapse;margin-bottom:12px}th,td{border:1px solid ${c.border};padding:5px;text-align:start;vertical-align:top;overflow-wrap:anywhere}`
    + `th{background:${c.surfaceMuted}}.num{text-align:end;white-space:nowrap}.total td{font-weight:700;font-size:1.2em}tr{break-inside:avoid}`
    + `footer{border-top:1px solid ${c.border};padding-top:8px;text-align:center;white-space:pre-line;color:${c.textMuted}}`
    + `body{-webkit-print-color-adjust:exact;print-color-adjust:exact}${look}`;
}

export function buildSaleInvoiceHtml(input: SaleInvoiceInput, language: AppLanguage): string {
  const invoiceDiscount = validate(input);
  const words = saleInvoiceWords(language);
  const lang = language === "en" ? "en" : "ar";
  const { sale, pharmacy, template } = input;
  const receipt = template.paperSize === "receipt_80";
  const amount = (value: number): string => `<bdi dir="ltr">${formatCashAmount(value)}</bdi>`;
  const money = (value: number): string => `<bdi dir="ltr">${formatCashAmount(value)} ${pharmacy.currencyCode}</bdi>`;
  const row = (label: string, value: string, css = ""): string =>
    `<tr${css ? ` class="${css}"` : ""}><td>${label}</td><td class="num">${value}</td></tr>`;
  const info = (label: string, value: string | null): string =>
    value ? `<div><strong>${label}:</strong> <bdi>${escapeHtml(value)}</bdi></div>` : "";

  // Eight columns do not fit on 80 mm paper, so a receipt stacks each item instead.
  const items = receipt
    ? `<table><tbody>${sale.lines.map((l) => `<tr><td>${escapeHtml(l.productName!)}<div>${amount(l.unitQuantity)} ${escapeHtml(l.unitName ?? "")} × ${amount(l.unitPrice)}</div>`
      + (l.discount ? `<div>${words.lineDiscount}: ${amount(l.discount)}</div>` : "")
      + (l.tax ? `<div>${words.tax}: ${amount(l.tax)}</div>` : "")
      + `</td><td class="num">${amount(l.lineTotal)}</td></tr>`).join("")}</tbody></table>`
    : `<table><thead><tr>${["#", words.item, words.unit, words.quantity, words.unitPrice, words.lineDiscount, words.tax, words.lineTotal]
      .map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${sale.lines.map((l) =>
      `<tr><td>${l.lineNo}</td><td>${escapeHtml(l.productName!)}</td><td>${escapeHtml(l.unitName ?? "—")}</td>`
      + [l.unitQuantity, l.unitPrice, l.discount, l.tax, l.lineTotal].map((v) => `<td class="num">${amount(v)}</td>`).join("")
      + "</tr>").join("")}</tbody></table>`;

  const payments = sale.payments
    .filter((p) => p.direction === "in" && p.status === "posted")
    .map((p) => row(words[p.method] ?? words.other, money(p.amount)))
    .join("") || `<tr><td>${words.noPayments}</td></tr>`;

  return `<!DOCTYPE html>
<html lang="${lang}" dir="${lang === "ar" ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${words.title} ${escapeHtml(sale.invoiceNo)}</title><style>${styles(template)}</style></head><body class="${template.style}">
<header class="brand"><h1>${escapeHtml(pharmacy.name)}</h1>${info(words.address, template.showAddress ? pharmacy.address : null)}${info(words.phone, template.showPhone ? pharmacy.phone : null)}</header>
<h2>${words.title}</h2>
${info(words.invoiceNo, sale.invoiceNo)}${info(words.date, sale.businessDate)}${info(words.customer, sale.customerName)}${info(words.seller, sale.sellerName)}
${items}
<table><tbody>${row(words.subtotal, money(sale.subtotal))}${row(words.lineDiscount, money(sale.discount - invoiceDiscount))}${row(words.invoiceDiscount, money(invoiceDiscount))}${row(words.tax, money(sale.tax))}${row(words.total, money(sale.total), "total")}</tbody></table>
<h3>${words.payments}</h3><table><tbody>${payments}</tbody></table>
${template.footerText ? `<footer>${escapeHtml(template.footerText)}</footer>` : ""}
</body></html>`;
}
