// Task 4.24.3. Pure bilingual words and display helpers for the sales-history list/detail.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  SALES_HISTORY_STATUS_FILTERS,
  saleDetailPaymentDirectionLabel,
  saleDetailPaymentMethodLabel,
  saleDetailPaymentRows,
  saleDetailPaymentStateLabel,
  salesHistoryPaymentStatusLabel,
  salesHistoryStatusLabel,
  salesHistorySummaryRows,
  salesHistoryWords,
} from "../src/sales-history.ts";

const ar = salesHistoryWords("ar");
const en = salesHistoryWords("en");
const flatten = (value: unknown, prefix = ""): string[] => {
  if (typeof value === "string") return [prefix];
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key));
};

const sale = (patch: Partial<Parameters<typeof salesHistorySummaryRows>[0]> = {}) => ({
  invoiceNo: "S-20261215-000001",
  businessDate: "2026-12-15",
  customerName: "عميل تجريبي",
  sellerName: "موظف تجريبي",
  subtotal: 1200,
  discount: 100,
  tax: 55,
  total: 1155,
  status: "completed",
  lineCount: 2,
  paidAmount: 1000,
  remainingAmount: 155,
  paymentStatus: "partial",
  version: 3,
  ...patch,
});

test("Arabic and English sales-history words have the same complete, non-empty shape", () => {
  assert.deepEqual(flatten(en).sort(), flatten(ar).sort());
  for (const path of flatten(ar)) {
    const value = path.split(".").reduce<unknown>((current, key) => (current as Record<string, unknown>)[key], ar);
    assert.equal(typeof value, "string", path);
    assert.ok((value as string).trim().length > 0, path);
  }
  assert.notEqual(ar.title, en.title);
});

test("status filters and labels cover only the stored sale states", () => {
  assert.deepEqual(SALES_HISTORY_STATUS_FILTERS, ["all", "draft", "completed", "void"]);
  assert.equal(salesHistoryStatusLabel("draft", "ar"), ar.statuses.draft);
  assert.equal(salesHistoryStatusLabel("completed", "en"), en.statuses.completed);
  assert.equal(salesHistoryStatusLabel("void", "ar"), ar.statuses.void);
  assert.equal(salesHistoryStatusLabel("invented", "en"), en.hiddenValue);
});

test("payment history distinguishes paid, partial and no records without inventing on-account status", () => {
  assert.equal(salesHistoryPaymentStatusLabel("paid", "ar"), ar.paymentStatuses.paid);
  assert.equal(salesHistoryPaymentStatusLabel("partial", "en"), en.paymentStatuses.partial);
  assert.equal(salesHistoryPaymentStatusLabel("no_records", "ar"), "لا توجد سجلات دفعات مرتبطة");
  assert.doesNotMatch(salesHistoryPaymentStatusLabel("no_records", "ar"), /على الحساب/);
  assert.equal(salesHistoryPaymentStatusLabel("unknown", "en"), en.hiddenValue);
});

test("all persisted payment methods, directions and states have fixed bilingual labels", () => {
  const methods = ["cash", "card", "bank_transfer", "wallet", "other"];
  for (const method of methods) {
    assert.ok(saleDetailPaymentMethodLabel(method, "ar").length > 0);
    assert.ok(saleDetailPaymentMethodLabel(method, "en").length > 0);
  }
  assert.equal(saleDetailPaymentDirectionLabel("in", "ar"), ar.incoming);
  assert.equal(saleDetailPaymentDirectionLabel("out", "en"), en.outgoing);
  assert.equal(saleDetailPaymentStateLabel("posted", "ar"), ar.posted);
  assert.equal(saleDetailPaymentStateLabel("void", "en"), en.voidPayment);
  assert.equal(saleDetailPaymentMethodLabel("future_method", "en"), en.hiddenValue);
  assert.equal(saleDetailPaymentDirectionLabel("unknown", "ar"), ar.hiddenValue);
  assert.equal(saleDetailPaymentStateLabel("unknown", "ar"), ar.hiddenValue);
});

test("summary display rows use stored figures and omit customer/seller labels when unavailable", () => {
  const rows = salesHistorySummaryRows(sale(), "en");
  const value = (key: string) => rows.find((row) => row.key === key)?.value;
  assert.equal(value("invoiceNo"), "S-20261215-000001");
  assert.equal(value("total"), "1,155");
  assert.equal(value("paidAmount"), "1,000");
  assert.equal(value("remainingAmount"), "155");
  assert.equal(value("paymentStatus"), en.paymentStatuses.partial);
  assert.equal(value("discount"), "100");
  assert.equal(value("tax"), "55");

  const hidden = salesHistorySummaryRows(sale({ customerName: null, sellerName: "" }), "ar");
  assert.equal(hidden.some((row) => row.key === "customer"), false);
  assert.equal(hidden.some((row) => row.key === "seller"), false);
});

test("completed return totals appear in the invoice summary only when present", () => {
  const withReturn = salesHistorySummaryRows(sale({ returnedAmount: 200, paidAmount: 800, remainingAmount: 155 }), "en");
  assert.equal(withReturn.find((row) => row.key === "returnedAmount")?.value, "200");
  assert.equal(withReturn.find((row) => row.key === "returnedAmount")?.label, en.returnedAmount);
  const withoutReturn = salesHistorySummaryRows(sale(), "ar");
  assert.equal(withoutReturn.some((row) => row.key === "returnedAmount"), false);
});

test("zero discount and tax are omitted; zero paid and remaining amounts stay visible", () => {
  const rows = salesHistorySummaryRows(sale({ discount: 0, tax: 0, paidAmount: 0, remainingAmount: 1155 }), "ar");
  const keys = rows.map((row) => row.key);
  assert.equal(keys.includes("discount"), false);
  assert.equal(keys.includes("tax"), false);
  assert.equal(keys.includes("paidAmount"), true);
  assert.equal(rows.find((row) => row.key === "paidAmount")?.value, "0");
});

test("payment display rows use stored payment values and fixed labels", () => {
  const rows = saleDetailPaymentRows({ method: "bank_transfer", direction: "in", amount: 750, status: "posted" }, "ar");
  assert.deepEqual(rows.map((row) => row.value), [ar.methods.bank_transfer, ar.incoming, "750", ar.posted]);
});

test("module stays pure and screen-free; core types are not shadowed by invented payment states", () => {
  const moduleText = readFileSync(new URL("../src/sales-history.ts", import.meta.url), "utf8");
  assert.doesNotMatch(moduleText, /from ["'][^./]/, "no package imports");
  assert.doesNotMatch(moduleText, /\b(?:Date|fetch|XMLHttpRequest|localStorage|Math\.random|console\.)\b/);
  assert.doesNotMatch(moduleText, /\.transaction\(|\.insert\(|\.update\(|\.delete\(/);
  assert.match(moduleText, /no_records` is NOT/);
});

// Keep status and payment codes aligned with the two completed core read models.
const historyCore = readFileSync(new URL("../../core/src/sales-history.ts", import.meta.url), "utf8");
const detailCore = readFileSync(new URL("../../core/src/sales-detail.ts", import.meta.url), "utf8");
test("display status and payment literals remain aligned with the read-model contracts", () => {
  assert.match(historyCore, /SaleHistoryStatus = "draft" \| "completed" \| "void"/);
  assert.match(historyCore, /SaleHistoryPaymentStatus = "paid" \| "partial" \| "no_records"/);
  for (const method of ["cash", "card", "bank_transfer", "wallet", "other"]) assert.match(detailCore, new RegExp(`"${method}"`));
  for (const direction of ["in", "out"]) assert.match(detailCore, new RegExp(`"${direction}"`));
  for (const status of ["posted", "void"]) assert.match(detailCore, new RegExp(`"${status}"`));
});
