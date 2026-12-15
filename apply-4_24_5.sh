#!/usr/bin/env bash
# SIS PHARMA — task 4.24.5: final sales-history flow checks and manual platform checklist.
# Adds tests and documentation only. No production logic, schema, access policy or docs/SPEC.md changes.
set -Eeuo pipefail
export CI=1

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_DIR="${TMPDIR:-/tmp}/sis-pharma-4.24.5-${STAMP}"
mkdir -p "$LOG_DIR"
MAIN_LOG="$LOG_DIR/run.log"
exec > >(tee -a "$MAIN_LOG") 2>&1

CREATED_FILES=(
  "packages/db/test/sales-history-flow.test.ts"
  "packages/ui/test/sales-history-checks.test.ts"
  "docs/SALES-HISTORY-CHECKLIST.md"
)
COMMITTED=0
FILES_CREATED=0

finish() {
  local status=$?
  if [[ $status -ne 0 ]]; then
    echo
    echo "[4.24.5] STOPPED (exit $status)."
    if [[ "$COMMITTED" -eq 0 && "$FILES_CREATED" -eq 1 ]]; then
      echo "Rolling back only the files changed by this 4.24.5 run..."
      git reset -q HEAD -- README.md docs/ARCHITECTURE.md "${CREATED_FILES[@]}" 2>/dev/null || true
      git restore --source=HEAD -- README.md docs/ARCHITECTURE.md 2>/dev/null || true
      rm -f "${CREATED_FILES[@]}"
    fi
    echo "Inspect logs: $LOG_DIR"
    tail -n 55 "$MAIN_LOG" || true
  fi
}
trap finish EXIT

fail() { echo "[4.24.5] ERROR: $*" >&2; exit 1; }

for tool in git node pnpm timeout flock sha256sum tee; do
  command -v "$tool" >/dev/null 2>&1 || fail "Required command not found: $tool"
done

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || fail "Run this script inside the SIS PHARMA Git repository."
cd "$ROOT"
SELF_ABS="$(readlink -f "${BASH_SOURCE[0]}")"
SELF_REL=""
case "$SELF_ABS" in "$ROOT"/*) SELF_REL="${SELF_ABS#"$ROOT"/}" ;; esac
status_without_self() {
  git status --porcelain --untracked-files=all | awk -v self="$SELF_REL" 'substr($0,4) != self { print }'
}

[[ -f package.json && -f pnpm-lock.yaml && -f docs/SPEC.md && -f docs/ARCHITECTURE.md ]] || fail "This does not look like the SIS PHARMA repository root."
NODE_MAJOR="$(node -p 'Number(process.versions.node.split(".")[0])')"
[[ "$NODE_MAJOR" -ge 22 ]] || fail "Node.js 22 or newer is required (found $(node --version))."

GIT_DIR="$(git rev-parse --absolute-git-dir)"
exec 9>"$GIT_DIR/sis-pharma-4.24.5.lock"
flock -n 9 || fail "Another 4.24.5 script is already running."

DIRTY="$(status_without_self)"
[[ -z "$DIRTY" ]] || {
  echo "$DIRTY"
  fail "The repository has other uncommitted changes. Commit or stash them before running this task."
}

for path in "${CREATED_FILES[@]}"; do
  [[ ! -e "$path" ]] || fail "$path already exists. This task may already be applied; inspect Git history instead of overwriting it."
done

grep -Fq '### 4.24.4.3 — individual invoice detail view (READ-ONLY UI)' docs/ARCHITECTURE.md || fail "Architecture notes do not contain the completed 4.24.4.3 baseline."
grep -Fq 'getSaleDetail(storage, scope, selected.id)' apps/mobile/src/SalesHistoryScreen.tsx || fail "The mobile screen does not load the selected invoice through getSaleDetail."
grep -Fq 'listSales(storage, scope' apps/mobile/src/SalesHistoryScreen.tsx || fail "The mobile screen does not load the history through listSales."
grep -Fq 'export * from "./sales-detail.ts";' packages/core/src/index.ts || fail "The sales-detail read model is not exported by @sis/core."
grep -Fq 'export * from "./sales-history.ts";' packages/core/src/index.ts || fail "The sales-history read model is not exported by @sis/core."
grep -Fq 'export * from "./sales-history.ts";' packages/ui/src/index.ts || fail "Sales-history display helpers are not exported by @sis/ui."
grep -Fq 'POS screen (device check)' README.md || fail "README baseline was not found."

SPEC_BEFORE="$(sha256sum docs/SPEC.md | awk '{print $1}')"
echo "[4.24.5] Repository: $ROOT"
echo "[4.24.5] Logs: $LOG_DIR"
echo "[4.24.5] Scope: integrated read-only tests and Android/Web/Windows manual checklist."
echo "[4.24.5] No application source, database schema, access policy or SPEC changes."

FILES_CREATED=1
cat > 'packages/db/test/sales-history-flow.test.ts' <<'SIS_4245_DB_TEST'
// Task 4.24.5. Full sales-history -> selected invoice detail -> display helpers on REAL SQLite storage.
// This is an integration of the already completed 4.24.1–4.24.4 read path. It does not render React Native.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { addProductUnit } from "../../core/src/product-units.ts";
import { createCustomer } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { listSales } from "../../core/src/sales-history.ts";
import { getSaleDetail, SaleDetailError } from "../../core/src/sales-detail.ts";
import {
  saleDetailPaymentRows,
  salesHistoryPaymentStatusLabel,
  salesHistorySummaryRows,
  salesHistoryWords,
} from "../../ui/src/sales-history.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleDetailError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, {
    now: () => ++clock,
    audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) },
  });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const deps = {
    store,
    engine: { hash: async () => new Uint8Array(32).fill(7) },
    randomBytes: (length: number) => new Uint8Array(length).fill(3),
  };
  const makeUser = async (username: string, displayName: string, role: string): Promise<Who> => {
    const made = await createUser(deps, owner, { username, displayName, password: "correct-horse-9", role });
    return { pharmacyId, userId: made.userId };
  };
  const cashierA = await makeUser("cash-flow-a", "Cashier A", "cashier");
  const cashierB = await makeUser("cash-flow-b", "Cashier B", "cashier");
  const keeper = await makeUser("keeper-flow", "Keeper", "storekeeper");
  const accountant = await makeUser("acct-flow", "Accountant", "accountant");
  const registers = await store.transaction(owner, async (tx) => ({
    a: await tx.insert("cash_registers", { name: "Register A", status: "active" }),
    b: await tx.insert("cash_registers", { name: "Register B", status: "active" }),
  }), { action: "test.registers", entityType: "cash_register" });
  await openShift(store, cashierA, { cashRegisterId: registers.a, openingAmount: 0 });
  await openShift(store, cashierB, { cashRegisterId: registers.b, openingAmount: 0 });

  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: `AMX-HISTORY-${clock}`, baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const cartonId = (await addProductUnit(store, owner, productId, { name: "carton", factor: 10, sellingPrice: 1000 })).unitId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", {
      product_id: productId, batch_no: "B-SALES-HISTORY", expiry_date: "2028-01-01", unit_cost: 60, status: "active",
    });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 60 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Ali Customer" })).customerId;

  const paidSale = await createSale(store, cashierA, {
    invoiceNo: "S-HISTORY-A-PAID", customerId,
    lines: [
      { productId, unitId: cartonId, unitQuantity: 2 },
      { productId, unitQuantity: 1 },
    ],
    payments: [{ method: "cash", amount: 1000 }, { method: "card", amount: 1100 }],
  }, { today: TODAY });
  // A customer sale with explicit [] has no payment rows. History must say no_records, not infer an on-account state.
  const noPaymentSale = await createSale(store, cashierA, {
    invoiceNo: "S-HISTORY-A-NO-PAY", customerId, lines: [{ productId, unitQuantity: 1 }], payments: [],
  }, { today: TODAY });
  const otherSellerSale = await createSale(store, cashierB, {
    invoiceNo: "S-HISTORY-B-PAID", lines: [{ productId, unitQuantity: 1 }], payments: [{ method: "cash", amount: 100 }],
  }, { today: TODAY });

  const count = (table: string): number => Number((db.prepare(`SELECT count(*) AS count FROM ${table}`).get() as { count: number }).count);
  const snapshot = () => ({
    sales: count("sales"),
    saleItems: count("sale_items"),
    payments: count("payments"),
    inventoryMovements: count("inventory_movements"),
    cashMovements: count("cash_movements"),
  });
  return {
    db, store, owner, cashierA, cashierB, keeper, accountant, customerId, productId, cartonId,
    paidSale, noPaymentSale, otherSellerSale, snapshot,
  };
}

function valueOf(rows: ReturnType<typeof salesHistorySummaryRows>, key: string): string | undefined {
  return rows.find((row) => row.key === key)?.value;
}

test("cashier opens a listed invoice and the displayed summary, lines and payments match stored read models", async () => {
  const s = await setup();
  const history = await listSales(s.store, s.cashierA);
  assert.equal(history.total, 2, "sales.view should expose only the signed-in seller's rows");
  const selected = history.items.find((row) => row.invoiceNo === "S-HISTORY-A-PAID");
  assert.ok(selected);
  assert.equal(selected.customerName, "Ali Customer");
  assert.equal(selected.sellerName, "Cashier A");
  assert.equal(selected.total, 2100);
  assert.equal(selected.paidAmount, 2100);
  assert.equal(selected.remainingAmount, 0);
  assert.equal(selected.paymentStatus, "paid");

  const before = s.snapshot();
  const detail = await getSaleDetail(s.store, s.cashierA, selected.id);
  assert.equal(detail.invoiceNo, selected.invoiceNo);
  assert.deepEqual([detail.subtotal, detail.discount, detail.tax, detail.total], [2100, 0, 0, 2100]);
  assert.deepEqual(detail.lines.map((line) => [line.unitName, line.baseUnit, line.unitQuantity, line.unitFactor, line.quantity, line.unitPrice, line.lineTotal]), [
    ["carton", "box", 2, 10, 20, 1000, 2000],
    ["box", "box", 1, 1, 1, 100, 100],
  ]);
  assert.deepEqual(detail.payments.map((payment) => [payment.method, payment.direction, payment.amount, payment.status]), [
    ["cash", "in", 1000, "posted"],
    ["card", "in", 1100, "posted"],
  ]);

  const displayed = salesHistorySummaryRows({
    invoiceNo: detail.invoiceNo,
    businessDate: detail.businessDate,
    customerName: detail.customerName,
    sellerName: detail.sellerName ?? "",
    subtotal: detail.subtotal,
    discount: detail.discount,
    tax: detail.tax,
    total: detail.total,
    status: detail.status,
    lineCount: detail.lines.length,
    paidAmount: selected.paidAmount,
    remainingAmount: selected.remainingAmount,
    paymentStatus: selected.paymentStatus,
    version: detail.version,
  }, "en");
  assert.equal(valueOf(displayed, "total"), "2,100");
  assert.equal(valueOf(displayed, "paidAmount"), "2,100");
  assert.equal(valueOf(displayed, "remainingAmount"), "0");
  assert.equal(valueOf(displayed, "lineCount"), "2");
  assert.equal(saleDetailPaymentRows(detail.payments[0]!, "en").find((row) => row.key === "amount")?.value, "1,000");
  assert.deepEqual(s.snapshot(), before, "history and detail reads must not write sales, payments, stock or cash movements");
});

test("a sale with no linked payment rows stays no_records in history and has an empty payment detail", async () => {
  const s = await setup();
  const history = await listSales(s.store, s.cashierA, { query: "S-HISTORY-A-NO-PAY" });
  const sale = history.items[0];
  assert.ok(sale);
  assert.equal(sale.paymentStatus, "no_records");
  assert.equal(sale.paidAmount, 0);
  assert.equal(sale.remainingAmount, 100);
  assert.equal(salesHistoryPaymentStatusLabel("no_records", "ar"), salesHistoryWords("ar").paymentStatuses.no_records);
  assert.doesNotMatch(salesHistoryPaymentStatusLabel("no_records", "ar"), /على الحساب/);
  const detail = await getSaleDetail(s.store, s.cashierA, sale.id);
  assert.equal(detail.payments.length, 0);
  assert.equal(s.snapshot().sales, 3);
});

test("seller scope, all-sales access and denied roles stay enforced across the list-to-detail route", async () => {
  const s = await setup();
  const own = await listSales(s.store, s.cashierB);
  assert.deepEqual(own.items.map((row) => row.invoiceNo), ["S-HISTORY-B-PAID"]);
  await assert.rejects(getSaleDetail(s.store, s.cashierA, s.otherSellerSale.saleId), errorCode("not_found"));
  await assert.rejects(listSales(s.store, s.keeper), (error: unknown) => (error as { code?: unknown })?.code === "forbidden");
  const all = await listSales(s.store, s.owner, { query: "S-HISTORY" });
  assert.equal(all.total, 3);
  const first = await listSales(s.store, s.owner, { query: "S-HISTORY", limit: 1, offset: 0 });
  const second = await listSales(s.store, s.owner, { query: "S-HISTORY", limit: 1, offset: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(second.items.length, 1);
  assert.notEqual(first.items[0]?.id, second.items[0]?.id);
});

test("an accountant (sales.view_all, no users.view) sees every invoice but other sellers' names stay hidden in list, search and detail", async () => {
  const s = await setup();
  const history = await listSales(s.store, s.accountant, { query: "S-HISTORY" });
  assert.equal(history.total, 3);
  assert.ok(history.items.every((row) => row.sellerName === null), "seller names follow the users read policy");
  assert.equal(history.items.find((row) => row.invoiceNo === "S-HISTORY-A-PAID")?.customerName, "Ali Customer");
  const bySellerName = await listSales(s.store, s.accountant, { query: "Cashier A" });
  assert.equal(bySellerName.total, 0, "a hidden seller name must not be searchable");
  const detail = await getSaleDetail(s.store, s.accountant, s.paidSale.saleId);
  assert.equal(detail.sellerName, null);
  assert.equal(detail.lines.length, 2);
  assert.equal(detail.payments.length, 2);
});
SIS_4245_DB_TEST

cat > 'packages/ui/test/sales-history-checks.test.ts' <<'SIS_4245_UI_TEST'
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
SIS_4245_UI_TEST

cat > 'docs/SALES-HISTORY-CHECKLIST.md' <<'SIS_4245_CHECKLIST'
# Sales history and invoice detail check list (task 4.24.5)

STATUS: NOT RUN. The sales-history query, invoice-detail query, bilingual display helpers and source-level screen wiring have automated tests. `packages/db/test/sales-history-flow.test.ts` also exercises the list-to-detail route against real in-memory SQLite storage and real access enforcement. These tests do NOT render React Native and do NOT prove how the screen looks, scrolls or behaves on a real device or browser. Run this list on every available target and record the exact build and result before changing STATUS.

## Before testing
1. Install a test build that includes 4.24.4.3. Record the app version, commit and target (Android, Web or Windows).
2. Prepare at least two cashier accounts (role `cashier`, `sales.view` only), each with its own open shift; an `accountant` account (has `sales.view_all` but NOT `users.view`); a `manager` or owner account (has both); and a `storekeeper` account (no sales permission). If the build lets the owner create a restricted role (`roles.manage`), also prepare an account with `sales.view` but without `customers.view` and without `products.view`; every default role that can view sales has both of those permissions.
3. Create an active product with a base-unit price and a second selling unit (for example, a carton with a conversion factor of 10). Receive enough unexpired stock.
4. Create an active customer. Make sales as both cashiers: one with multiple lines/units and split cash/card payments, one with a single payment, and one customer sale with no linked payment rows if the current POS flow supports that case.
5. Record the invoice numbers, stored totals, payment rows, stock balances and cash-drawer balances. These are the reference values; do not calculate replacements in the screen.

## A. Sales-history list, search and paging
- Sign in as Cashier A. Open the sales section and choose the sales-history tab. Only Cashier A's invoices appear.
- Search by a complete invoice number and by part of an invoice number. Then search by the customer name when the account has `customers.view`.
- Change each sale-status filter, refresh the list, and confirm the result set matches the stored records. A filter with no match shows the fixed empty-result message.
- Use “Show more” on a history with more than 50 invoices. Confirm the next page adds rows without repeating the previous page. Refresh or change a filter and confirm paging returns to the first page.
- Sign in as the `accountant` (`sales.view_all`): all sellers' invoices should be visible. Sign in as the storekeeper: the sales-history screen must not reveal invoice rows.

## B. Seller, customer and catalogue privacy
- As Cashier A, attempt to open an invoice belonging to Cashier B through the normal list; it must not appear. The core must continue to refuse a direct read of the other seller's invoice.
- Without `customers.view` (restricted role only; no default role lacks it): customer names and the customer column must not appear, and searching by a hidden customer name must not reveal a match. If no restricted role can be created in the build, record this item as NOT TESTABLE, not PASS.
- Without `users.view` (use the `accountant`, who can see all sales): other sellers' names must not be disclosed in the list or the detail, and searching by a seller's name must find nothing. This is also covered by the automated test `an accountant (sales.view_all, no users.view) ...`. Filtering by seller ID may still be available to the authorized all-sales reader.
- Without `products.view` (restricted role only): the invoice detail uses the fixed unavailable value for hidden product, unit and base-unit names. It must never substitute 0 or an empty value for a hidden name. If no restricted role can be created, record this item as NOT TESTABLE, not PASS.

## C. Open and inspect an invoice
- Select an invoice row. Confirm that the detail header matches its invoice number, business date, customer/seller visibility, saved status and totals.
- Compare subtotal, discount, tax and final total with the saved invoice. The screen must display the stored values; it must not recalculate totals from the displayed lines.
- Check every line: product label, sold unit, base unit, entered quantity, conversion factor, base-unit quantity, unit price, line discount, line tax and stored line total.
- Check every saved payment row: method, incoming/outgoing direction, retained amount, posted/void state, recorded time and shift ID. A cash amount should match the retained amount stored by the payment engine, not the cash originally tendered before change.
- For an invoice with no persisted payment rows, the screen says that no linked payment records exist. It must not infer or label the invoice as fully on account.
- Press Back. The same search text, status filter and page position should remain available. Open another invoice and use Retry after a temporary read failure.

## D. Read-only behaviour and persistence
- Compare sales, sale-item, payment, stock-movement and cash-movement records before and after opening, refreshing and closing invoice details. Reads must not add, edit, void, refund or delete records.
- Confirm that invoice detail offers no sale edit, void, refund or delete action. This screen is a read-only history view.
- Switch between POS and history, then return to POS. The in-memory cart should still be present because the POS screen remains mounted.
- Close and reopen the sales section. Confirm that history is read again from storage and that the saved invoices remain available.

## E. Arabic, English, appearance and usability
- Arabic: labels and messages are Arabic, the layout is right-to-left, and invoice amounts/identifiers remain readable without reordered digits.
- English: all screen words are English and the layout is left-to-right. No Arabic labels remain in the history or detail view.
- Check Day, Night, Black and White modes. Table/list rows, filters, selected rows, unavailable values, empty states and error cards must remain readable.
- Open the software keyboard while using search. Confirm the search field, filters, list and paging action remain reachable by scrolling. Rotate the phone and repeat on a tablet when available.
- Check long invoice numbers, long customer/product names, invoices with many lines and many payment rows. Buttons and row targets must be usable by touch without activating a neighbour.

## F. Web and Windows
- Web: repeat sections A–E in a supported browser. Record browser name/version. Use Tab and Shift+Tab to reach the search field, filters, invoice rows, detail Back and Retry actions. Confirm Enter/Space activate focused controls where applicable.
- Windows: when a Windows build exists, repeat sections A–E with keyboard and mouse. Confirm focus, scrolling and invoice selection work without a touch screen.
- Record every platform-specific difference. Do not mark a target PASS if it was not actually run and recorded; a build existing is not a test result.

## Known boundaries
- Automated tests cover the read models, permissions, display helpers, screen source contracts and real SQLite list-to-detail reads. They do not prove physical-device rendering, visual layout, keyboard avoidance, browser behaviour or Windows interaction.
- `paymentStatus = no_records` means there are no linked persisted payment rows. It does not distinguish a deliberate full-on-account sale from a legacy sale saved without payment input. The screen must not invent that distinction.
- `remainingAmount` in the history query is only the invoice total minus posted incoming payment rows, floored at zero. It is not the customer-debt ledger or a debt-settlement balance; debt settlement remains a separate task.
- Product and unit names in invoice details are current catalogue labels in the current schema, not historical name snapshots.
- This task adds no invoice mutation, refund, debt settlement, database migration, permission change or `docs/SPEC.md` change.
SIS_4245_CHECKLIST

cat >> 'README.md' <<'SIS_4245_README'

## Sales history and invoice detail check (task 4.24.5)
The read-only history/detail route has automated source and real-storage checks. Android, Web and Windows interaction still requires a person to run and record the checklist: `docs/SALES-HISTORY-CHECKLIST.md`.
SIS_4245_README

cat >> 'docs/ARCHITECTURE.md' <<'SIS_4245_ARCHITECTURE'

### 4.24.5 — sales-history final checks and notes
- Adds `packages/db/test/sales-history-flow.test.ts`, which follows a listed invoice into `getSaleDetail` using real in-memory SQLite and real permissions. It checks the stored header, multiple sold units, split payment rows, seller-only visibility, denied access, the accountant case (all sales visible, other sellers' names hidden), paging, and the `no_records` boundary. It also checks that display helpers show the read-model values and that reads do not change sales, lines, payments, stock movements or cash movements.
- Adds `packages/ui/test/sales-history-checks.test.ts` for the read-only mobile route, the kept-mounted POS workspace, safe handling of `no_records`, and the manual checklist link/status.
- Adds `docs/SALES-HISTORY-CHECKLIST.md` for manual Android, Web and Windows verification and links it from `README.md`. STATUS remains `NOT RUN` until a person records the target, build/commit and actual result. Automated tests do not claim that a real screen was rendered or verified.
- No production source, database schema, access policy, sale write path, refund/debt flow or `docs/SPEC.md` is changed. Known read-model limits remain: `no_records` is not proof of an on-account sale, `remainingAmount` is not the debt ledger, and product/unit labels are current catalogue values rather than historical snapshots.
SIS_4245_ARCHITECTURE

run_step() {
  local label="$1"
  shift
  local logfile="$LOG_DIR/${label//[^a-zA-Z0-9_-]/_}.log"
  echo
  echo "[4.24.5] RUN: $label"
  if timeout --signal=INT --kill-after=15s 900s "$@" >"$logfile" 2>&1; then
    tail -n 35 "$logfile" || true
    echo "[4.24.5] PASS: $label"
  else
    local status=$?
    echo "[4.24.5] FAIL: $label (exit $status)"
    tail -n 110 "$logfile" || true
    return "$status"
  fi
}

run_step "integrated-sales-history-flow" node --experimental-strip-types --test \
  packages/db/test/sales-history-flow.test.ts \
  packages/db/test/sales-history.test.ts \
  packages/db/test/sales-detail.test.ts

run_step "sales-history-ui-contracts" node --experimental-strip-types --test \
  packages/ui/test/sales-history-checks.test.ts \
  packages/ui/test/sales-history-screen.test.ts \
  packages/ui/test/sales-history.test.ts

run_step "full-workspace-tests" pnpm test
run_step "full-workspace-typecheck" pnpm typecheck

SPEC_AFTER="$(sha256sum docs/SPEC.md | awk '{print $1}')"
[[ "$SPEC_BEFORE" == "$SPEC_AFTER" ]] || fail "docs/SPEC.md changed; refusing to commit."
git diff --check || fail "git diff --check found whitespace errors."

EXPECTED="$(printf '%s\n' \
  README.md \
  docs/ARCHITECTURE.md \
  docs/SALES-HISTORY-CHECKLIST.md \
  packages/db/test/sales-history-flow.test.ts \
  packages/ui/test/sales-history-checks.test.ts | sort)"
ACTUAL="$(status_without_self | cut -c4- | sort)"
[[ "$EXPECTED" == "$ACTUAL" ]] || {
  echo "Expected changed files:"; printf '%s\n' "$EXPECTED"
  echo "Actual changed files:"; printf '%s\n' "$ACTUAL"
  fail "Unexpected file changes detected; refusing to commit."
}

git add README.md docs/ARCHITECTURE.md docs/SALES-HISTORY-CHECKLIST.md \
  packages/db/test/sales-history-flow.test.ts packages/ui/test/sales-history-checks.test.ts
git diff --cached --check || fail "Staged changes contain whitespace errors."
CACHED="$(git diff --cached --name-only | sort)"
[[ "$EXPECTED" == "$CACHED" ]] || fail "Staged file list differs from the 4.24.5 scope."
git var GIT_AUTHOR_IDENT >/dev/null 2>&1 || fail "Git author identity is not configured. Configure user.name and user.email, then rerun."
git var GIT_COMMITTER_IDENT >/dev/null 2>&1 || fail "Git committer identity is not configured. Configure user.name and user.email, then rerun."

git commit -m "test(sales): complete sales history checks (4.24.5)"
COMMITTED=1

DIRTY_AFTER="$(status_without_self)"
[[ -z "$DIRTY_AFTER" ]] || fail "Commit was created, but the repository has unexpected remaining changes."
echo
echo "[4.24.5] SUCCESS"
echo "[4.24.5] Commit: $(git rev-parse --short HEAD)"
echo "[4.24.5] Logs: $LOG_DIR"
echo "[4.24.5] Manual Android/Web/Windows verification remains NOT RUN; see docs/SALES-HISTORY-CHECKLIST.md."
