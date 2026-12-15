// Task 4.24.5. Final source-contract checks for the read-only sales-history route and its manual test notes.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { salesHistoryWords, salesHistoryPaymentStatusLabel } from "../src/sales-history.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

test("the mobile history list and selected invoice use the scoped core read APIs only", () => {
  const screen = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(screen, /listSales\(storage,\s*scope/);
  assert.match(screen, /getSaleDetail\(storage,\s*scope,\s*selected\.id\)/);
  assert.match(screen, /getCurrentSession\(storage\)/);
  assert.match(screen, /salesHistoryCanView\(granted\)/);
  assert.doesNotMatch(screen, /\b(?:createSale|updateSale|deleteSale|voidSale|refundSale)\s*\(/);
  assert.doesNotMatch(screen, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(screen, /\.reduce\s*\(/, "the screen must not reconstruct invoice totals from detail lines");
});

test("switching to history does not unmount the POS cart", () => {
  const workspace = read("apps/mobile/src/SalesWorkspace.tsx");
  assert.match(workspace, /<PosScreen storage=\{storage\} \/>/);
  assert.match(workspace, /display:\s*panel\s*===\s*"pos"\s*\?\s*"flex"\s*:\s*"none"/);
  assert.match(workspace, /<SalesHistoryScreen storage=\{storage\} \/>/);
});

test("payment history with no stored rows is never labelled as on-account", () => {
  for (const language of ["ar", "en"] as const) {
    const label = salesHistoryPaymentStatusLabel("no_records", language);
    assert.equal(label, salesHistoryWords(language).paymentStatuses.no_records);
    assert.doesNotMatch(label, language === "ar" ? /على الحساب/ : /on account/i);
  }
});

test("the manual checklist is linked and never claims Android, Web or Windows was tested", () => {
  const readme = read("README.md");
  const checklist = read("docs/SALES-HISTORY-CHECKLIST.md");
  const architecture = read("docs/ARCHITECTURE.md");
  assert.match(readme, /SALES-HISTORY-CHECKLIST\.md/);
  assert.match(checklist, /^STATUS: NOT RUN/m);
  for (const target of ["Android", "Web", "Windows"]) assert.match(checklist, new RegExp(target));
  assert.match(checklist, /Do not mark a target PASS if it was not actually run and recorded/);
  assert.match(architecture, /4\.24\.5 — sales-history final checks and notes/);
});
