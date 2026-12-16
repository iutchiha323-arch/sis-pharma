#!/usr/bin/env bash
# SIS PHARMA 5.2.2: sales invoice HTML layout only (no PDF, no sharing, no screen button).
set -Eeuo pipefail

die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

cd "$(git rev-parse --show-toplevel 2>/dev/null)" || die 'Run inside the repository.'
SRC=packages/ui/src/sale-invoice.ts
TEST=packages/ui/test/sale-invoice.test.ts
FLOW=packages/db/test/sale-invoice-html.test.ts
INDEX=packages/ui/src/index.ts
ARCH=docs/ARCHITECTURE.md

for f in packages/core/src/sale-invoice.ts packages/ui/src/colors.ts packages/ui/src/cash-drawer.ts "$INDEX" "$ARCH"; do
  [[ -f "$f" ]] || die "Missing: $f"
done
for f in "$SRC" "$TEST" "$FLOW"; do
  [[ ! -e "$f" ]] || die "$f already exists (old attempt?). Check: git status"
done
[[ -z "$(git status --porcelain -- "$INDEX" "$ARCH" packages/core packages/db)" ]] || die 'Uncommitted changes (old attempt?). Check: git status'
git diff --cached --quiet || die 'There are staged changes. Commit or unstage them first.'
command -v pnpm >/dev/null || die 'pnpm not found. Run: corepack enable'

DONE=0
rollback() {
  [[ "$DONE" -eq 1 ]] && return
  git reset -q -- "$SRC" "$TEST" "$FLOW" "$INDEX" "$ARCH" 2>/dev/null || true
  git checkout -q -- "$INDEX" "$ARCH" || true
  rm -f "$SRC" "$TEST" "$FLOW"
  echo 'Failed: 5.2.2 changes were rolled back. No commit was made.' >&2
}
trap rollback EXIT

cat > "$SRC" <<'TS'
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
TS

cat > "$TEST" <<'TS'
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
TS

cat > "$FLOW" <<'TS'
// Task 5.2.2. A real saved sale goes from storage (5.2.1) into the HTML layout.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { getSaleInvoiceData } from "../../core/src/sale-invoice.ts";
import { buildSaleInvoiceHtml } from "../../ui/src/sale-invoice.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
let clock = 1_800_000_000_000;

test("saved sale data builds a printable invoice", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const owner = await store.setupFirstOwner({
    pharmacy: { name: "Test Pharmacy", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const register = await store.transaction(owner, (tx) => tx.insert("cash_registers", { name: "A", status: "active" }),
    { action: "test.register", entityType: "cash_register" });
  await openShift(store, owner, { cashRegisterId: register, openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: "AMX-1", baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  await store.transaction(owner, async (tx) => {
    const batchId = await tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId, locationId: null, type: "purchase_receive", quantity: 10 }, { today: TODAY });
  }, { action: "test.stock", entityType: "batch" });
  const { saleId } = await createSale(store, owner, {
    invoiceNo: "S-1", lines: [{ productId, unitQuantity: 2 }], payments: [{ method: "cash", amount: 200 }],
  }, { today: TODAY });

  const html = buildSaleInvoiceHtml(await getSaleInvoiceData(store, owner, saleId), "ar");
  for (const text of ["Test Pharmacy", "S-1", "Amoxil 500", "200 YER"]) assert.ok(html.includes(text), text);
});
TS

printf 'export * from "./sale-invoice.ts";\n' >> "$INDEX"
cat >> "$ARCH" <<'MD'

### 5.2.2 — sales invoice HTML
- `packages/ui/src/sale-invoice.ts` provides `buildSaleInvoiceHtml(data, language)`: pure, takes the data of 5.2.1, escapes all text, supports A4 and 80 mm and the three styles, and uses the colors of `palettes.white`. Unsafe data fails closed.
- Not done here: PDF, printing, sharing and the screen button (5.2.3). No dependency or schema change.
MD

[[ -d node_modules ]] || pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
git add -- "$SRC" "$TEST" "$FLOW" "$INDEX" "$ARCH"
git commit -q -m '5.2.2 — sale invoice HTML'
DONE=1
echo 'OK: 5.2.2 committed.'
