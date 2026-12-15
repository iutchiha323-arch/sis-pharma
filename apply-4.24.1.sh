#!/usr/bin/env bash
# SIS PHARMA — task 4.24.1 only: read-only sales-history query.
# Atomic file staging, foreground-only commands, time-limited checks, no schema or SPEC changes.
set -Eeuo pipefail
umask 077

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "ERROR: شغّل السكربت من داخل مستودع Git الخاص بـ SIS PHARMA."
  exit 1
}
cd "$ROOT"
SCRIPT_PATH="$(realpath "${BASH_SOURCE[0]}")"
# The script may be saved under ANY name (apply-4.24.1.sh, apply-4_24_1.sh, ...) and may sit in the repo root: it is ignored by the clean-tree checks.
SELF_REL=""
case "$SCRIPT_PATH" in "$ROOT"/*) SELF_REL="${SCRIPT_PATH#"$ROOT"/}" ;; esac
LOG="/tmp/sis-pharma-4.24.1-$(date +%Y%m%d-%H%M%S).log"
STAGE="$(mktemp -d /tmp/sis-pharma-4.24.1.XXXXXX)"
PENDING_TMP=""
SPEC_HASH="$(sha256sum docs/SPEC.md | awk '{print $1}')"

finish() {
  code=$?
  if [[ $code -eq 0 ]]; then
    echo "SUCCESS: اكتملت 4.24.1 وحُفظت التغييرات بـ commit."
  else
    echo "STOPPED: لم تكتمل 4.24.1. راجع السجل: $LOG"
  fi
  echo "سجل التنفيذ: $LOG"
  [[ -z "$PENDING_TMP" ]] || rm -f -- "$PENDING_TMP"
  rm -rf "$STAGE"
  exit "$code"
}
trap finish EXIT

run() {
  echo
  printf '+ '
  printf '%q ' "$@"
  echo
  timeout --signal=INT --kill-after=15s 180s "$@" 2>&1 | tee -a "$LOG"
}

for required in package.json pnpm-lock.yaml docs/SPEC.md docs/ARCHITECTURE.md packages/core/src/index.ts packages/db/test; do
  [[ -e "$required" ]] || { echo "ERROR: الملف أو المسار المطلوب غير موجود: $required"; exit 1; }
done
[[ -f apps/mobile/src/PosPaymentDialog.tsx ]] || { echo "ERROR: نسخة المشروع لا تتضمن نافذة دفع 4.23.4.1."; exit 1; }
[[ -f docs/POS-PAYMENTS-CHECKLIST.md ]] || { echo "ERROR: لم يتم العثور على قائمة فحص 4.23.5."; exit 1; }
grep -q '4\.23\.5' docs/ARCHITECTURE.md || { echo "ERROR: ARCHITECTURE لا يثبت اكتمال 4.23.5."; exit 1; }
node -e 'const p=require("./package.json"); if(p.name!=="sis-pharma" || !String(p.packageManager||"").startsWith("pnpm@")) process.exit(1)' || {
  echo "ERROR: جذر المستودع أو مدير الحزم لا يطابق SIS PHARMA / pnpm."
  exit 1
}
command -v node >/dev/null || { echo "ERROR: Node.js غير موجود."; exit 1; }
node -e 'if(Number(process.versions.node.split(".")[0])<22) process.exit(1)' || {
  echo "ERROR: يلزم Node.js 22 أو أحدث لاختبارات SQLite المدمجة."
  exit 1
}
command -v timeout >/dev/null || { echo "ERROR: أمر timeout غير متاح؛ أوقفنا التنفيذ لحماية الطرفية."; exit 1; }
if command -v pnpm >/dev/null 2>&1; then
  PNPM_MODE="direct"
elif command -v corepack >/dev/null 2>&1; then
  PNPM_MODE="corepack"
else
  echo "ERROR: pnpm/Corepack غير متاح. لم يتم تعديل الملفات."
  exit 1
fi

# Permit only this task's own files (or these exact files from a previous interrupted run) to be dirty.
git status --porcelain --untracked-files=all > "$STAGE/git-status.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    packages/core/src/sales-history.ts|packages/core/src/index.ts|packages/db/test/sales-history.test.ts|docs/ARCHITECTURE.md) ;;
    "$SELF_REL") ;;
    *) echo "ERROR: توجد تعديلات أخرى خارج 4.24.1: $path"; echo "احفظها في commit أو أزلها قبل تشغيل السكربت."; exit 1 ;;
  esac
done < "$STAGE/git-status.txt"

cat > "$STAGE/sales-history.ts" <<'__SIS_SALES_HISTORY_TS__'
// Task 4.24.1. Read-only sales history query (سجل المبيعات).
// This task only reads existing sales, lines, users, customers and posted payments. It does not create, edit, void or refund a sale.
// Row-level visibility is enforced again by @sis/db: sales.view sees the caller's sales; sales.view_all sees all sellers.
// Seller names come from the users table, which @sis/db shows to a person only for their own row unless they hold users.view.
import { checkExpiryDate } from "./batches.ts";
import { foldForSearch } from "./products.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
type Condition = string | number | null | { op: "in"; value: readonly string[] };
interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
interface Reader {
  list(table: string, options?: ListOptions): Promise<Row[]>;
  can(permission: string): boolean;
}
export interface SalesHistoryStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export const SALES_HISTORY_PAGE_MAX = 200;
export type SaleHistoryStatus = "draft" | "completed" | "void";
export type SaleHistoryStatusFilter = SaleHistoryStatus | "all";
export type SaleHistoryPaymentStatus = "paid" | "partial" | "no_records";

export type SaleHistoryErrorCode = "filter_invalid" | "forbidden" | "failed";
export class SaleHistoryError extends Error {
  readonly code: SaleHistoryErrorCode;
  constructor(code: SaleHistoryErrorCode) {
    super(`sale history error: ${code}`);
    this.name = "SaleHistoryError";
    this.code = code;
  }
}
const fail = (code: SaleHistoryErrorCode): SaleHistoryError => new SaleHistoryError(code);
const text = (value: string | number | null | undefined): string => String(value ?? "");
const whole = (value: string | number | null | undefined): number => Number(value ?? 0);
const nullable = (value: string | number | null | undefined): string | null => value === null || value === undefined ? null : String(value);
const PAGE = 1000;

async function everything(reader: Reader, table: string, where?: Record<string, Condition>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { ...(where ? { where } : {}), limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

function readFailure(error: unknown): SaleHistoryError {
  if (error instanceof SaleHistoryError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}

async function readOnly<T>(store: SalesHistoryStore, scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T> {
  let reason: SaleHistoryError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try { return await work(reader); }
      catch (error) { if (error instanceof SaleHistoryError) reason = error; throw error; }
    });
  } catch (error) {
    if (reason) throw reason;
    throw readFailure(error);
  }
}

export interface SaleHistorySummary {
  id: string;
  invoiceNo: string;
  /** YYYY-MM-DD */
  businessDate: string;
  customerId: string | null;
  /** Null when the signed-in person does not have customers.view. */
  customerName: string | null;
  sellerId: string;
  /** Null when the signed-in person cannot read that user's row (the users policy shows other people only with users.view). */
  sellerName: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  status: SaleHistoryStatus;
  lineCount: number;
  /** Sum of posted incoming payments recorded for this sale. Refunds are a separate future task (4.25). */
  paidAmount: number;
  /** total - paidAmount, floored at zero; this is not a debt ledger or credit-limit decision. */
  remainingAmount: number;
  /** No payment rows is deliberately not labelled as on-account: legacy callers could omit payments. */
  paymentStatus: SaleHistoryPaymentStatus;
  /** Version of the sale row at the time it was read. */
  version: number;
}
export interface SaleHistoryPage {
  items: SaleHistorySummary[];
  total: number;
}
export interface ListSalesOptions {
  query?: string;
  customerId?: string;
  sellerId?: string;
  status?: SaleHistoryStatusFilter;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

/**
 * Reads a paged sales history, newest first. Search matches invoice number, customer name (when permitted) and seller name (when readable).
 * Date bounds are inclusive. `sales.view` is restricted to the current seller by the storage policy; `sales.view_all` sees every seller.
 * The result contains no sale lines or mutation actions; those belong to a later 4.24 task.
 */
export async function listSales(
  store: SalesHistoryStore, scope: Scope, options: ListSalesOptions = {},
): Promise<SaleHistoryPage> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > SALES_HISTORY_PAGE_MAX || !Number.isSafeInteger(offset) || offset < 0) throw fail("filter_invalid");
  const status = options.status ?? "all";
  if (status !== "all" && status !== "draft" && status !== "completed" && status !== "void") throw fail("filter_invalid");
  for (const id of [options.customerId, options.sellerId]) {
    if (id !== undefined && (typeof id !== "string" || id.trim() === "")) throw fail("filter_invalid");
  }
  if (options.query !== undefined && (typeof options.query !== "string" || [...options.query].length > 120)) throw fail("filter_invalid");
  const fromCheck = options.from === undefined ? undefined : checkExpiryDate(options.from);
  const toCheck = options.to === undefined ? undefined : checkExpiryDate(options.to);
  if (fromCheck !== undefined && !fromCheck.ok || toCheck !== undefined && !toCheck.ok) throw fail("filter_invalid");
  const from = fromCheck?.ok ? fromCheck.date : undefined;
  const to = toCheck?.ok ? toCheck.date : undefined;
  if (from !== undefined && to !== undefined && from > to) throw fail("filter_invalid");
  const folded = foldForSearch(options.query ?? "");
  const words = folded === "" ? [] : folded.split(" ");

  try {
    return await readOnly(store, scope, async (reader) => {
      if (!reader.can("sales.view") && !reader.can("sales.view_all")) throw fail("forbidden");
      const where: Record<string, Condition> = {};
      if (status !== "all") where["status"] = status;
      if (options.customerId !== undefined) where["customer_id"] = options.customerId;
      if (options.sellerId !== undefined) where["seller_id"] = options.sellerId;
      // @sis/db applies the per-seller SQL scope to this table for sales.view users.
      const sales = (await everything(reader, "sales", where)).filter((sale) => {
        const day = text(sale["business_date"]);
        return (from === undefined || day >= from) && (to === undefined || day <= to);
      });

      const customerIds = [...new Set(sales.map((sale) => nullable(sale["customer_id"])).filter((id): id is string => id !== null))];
      const sellerIds = [...new Set(sales.map((sale) => text(sale["seller_id"])).filter(Boolean))];
      const customersAllowed = reader.can("customers.view");
      const [customers, users] = await Promise.all([
        customersAllowed && customerIds.length > 0 ? everything(reader, "customers", { id: { op: "in", value: customerIds } }) : Promise.resolve([]),
        sellerIds.length > 0 ? everything(reader, "users", { id: { op: "in", value: sellerIds } }) : Promise.resolve([]),
      ]);
      const customerNames = new Map(customers.map((row) => [text(row["id"]), text(row["name"])]));
      const sellerNames = new Map(users.map((row) => [text(row["id"]), text(row["display_name"])]));
      const matching = sales.filter((sale) => {
        if (words.length === 0) return true;
        const customerName = customersAllowed ? customerNames.get(text(sale["customer_id"])) ?? "" : "";
        const sellerName = sellerNames.get(text(sale["seller_id"])) ?? "";
        const haystack = foldForSearch(`${text(sale["invoice_no"])} ${customerName} ${sellerName}`);
        return words.every((word) => haystack.includes(word));
      });
      matching.sort((a, b) =>
        text(b["business_date"]).localeCompare(text(a["business_date"])) ||
        whole(b["created_at"]) - whole(a["created_at"]) ||
        text(a["invoice_no"]).localeCompare(text(b["invoice_no"])) ||
        text(a["id"]).localeCompare(text(b["id"])),
      );
      const page = matching.slice(offset, offset + limit);
      const ids = page.map((sale) => text(sale["id"]));
      const [lines, payments] = ids.length > 0 ? await Promise.all([
        everything(reader, "sale_items", { sale_id: { op: "in", value: ids } }),
        everything(reader, "payments", { sale_id: { op: "in", value: ids } }),
      ]) : [[], []];
      const lineCounts = new Map<string, number>();
      for (const line of lines) {
        const id = text(line["sale_id"]);
        lineCounts.set(id, (lineCounts.get(id) ?? 0) + 1);
      }
      const paidBySale = new Map<string, number>();
      const postedCount = new Map<string, number>();
      for (const payment of payments) {
        if (payment["direction"] !== "in" || payment["status"] !== "posted") continue;
        const id = text(payment["sale_id"]);
        paidBySale.set(id, (paidBySale.get(id) ?? 0) + whole(payment["amount"]));
        postedCount.set(id, (postedCount.get(id) ?? 0) + 1);
      }
      return {
        total: matching.length,
        items: page.map((sale): SaleHistorySummary => {
          const id = text(sale["id"]);
          const total = whole(sale["total"]);
          const paidAmount = paidBySale.get(id) ?? 0;
          const hasPaymentRows = (postedCount.get(id) ?? 0) > 0;
          const paymentStatus: SaleHistoryPaymentStatus = total === 0 || hasPaymentRows && paidAmount >= total
            ? "paid" : hasPaymentRows ? "partial" : "no_records";
          return {
            id, invoiceNo: text(sale["invoice_no"]), businessDate: text(sale["business_date"]),
            customerId: nullable(sale["customer_id"]),
            customerName: customersAllowed && sale["customer_id"] !== null ? customerNames.get(text(sale["customer_id"])) ?? null : null,
            sellerId: text(sale["seller_id"]), sellerName: sellerNames.get(text(sale["seller_id"])) ?? null,
            subtotal: whole(sale["subtotal"]), discount: whole(sale["discount"]), tax: whole(sale["tax"]), total,
            status: sale["status"] === "void" ? "void" : sale["status"] === "draft" ? "draft" : "completed",
            lineCount: lineCounts.get(id) ?? 0, paidAmount, remainingAmount: Math.max(0, total - paidAmount), paymentStatus,
            version: whole(sale["row_version"]),
          };
        }),
      };
    });
  } catch (error) {
    throw readFailure(error);
  }
}
__SIS_SALES_HISTORY_TS__

cat > "$STAGE/sales-history.test.ts" <<'__SIS_SALES_HISTORY_TEST__'
// Task 4.24.1. The sales-history read model on real SQLite storage with real row-level permissions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createCustomer } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { listSales, SaleHistoryError } from "../../core/src/sales-history.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleHistoryError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" },
    owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const dependencies = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (length: number) => new Uint8Array(length).fill(3) };
  const makeUser = async (username: string, displayName: string, role = "cashier"): Promise<Who> => {
    const made = await createUser(dependencies, owner, { username, displayName, password: "correct-horse-9", role });
    return { pharmacyId, userId: made.userId };
  };
  const cashierA = await makeUser("cash-a", "Cashier A");
  const cashierB = await makeUser("cash-b", "Cashier B");
  const accountant = await makeUser("accountant", "Accountant", "accountant");
  const registers = await store.transaction(owner, async (tx) => ({
    a: await tx.insert("cash_registers", { name: "Register A", status: "active" }),
    b: await tx.insert("cash_registers", { name: "Register B", status: "active" }),
  }), { action: "test.registers", entityType: "cash_register" });
  await openShift(store, cashierA, { cashRegisterId: registers.a, openingAmount: 0 });
  await openShift(store, cashierB, { cashRegisterId: registers.b, openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: `AMX-${clock}`, baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: "B-HISTORY", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 50 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Ali Customer" })).customerId;
  const makeSale = async (seller: Who, invoiceNo: string, unitQuantity: number) => createSale(store, seller, {
    invoiceNo, customerId, lines: [{ productId, unitQuantity }], payments: [{ method: "cash", amount: 100 * unitQuantity }],
  }, { today: TODAY });
  const first = await makeSale(cashierA, "S-A-001", 1);
  const second = await makeSale(cashierB, "S-B-002", 2);
  return { db, store, owner, cashierA, cashierB, accountant, customerId, productId, first, second };
}

test("lists recent sales with totals, seller/customer names, line counts and persisted payment summary", async () => {
  const s = await setup();
  const result = await listSales(s.store, s.owner);
  assert.equal(result.total, 2);
  assert.deepEqual(result.items.map((row) => row.invoiceNo), ["S-B-002", "S-A-001"]);
  const newest = result.items[0]!;
  assert.equal(newest.customerId, s.customerId);
  assert.equal(newest.customerName, "Ali Customer");
  assert.equal(newest.sellerName, "Cashier B");
  assert.equal(newest.total, 200);
  assert.equal(newest.paidAmount, 200);
  assert.equal(newest.remainingAmount, 0);
  assert.equal(newest.paymentStatus, "paid");
  assert.equal(newest.lineCount, 1);
  assert.ok(Number.isSafeInteger(newest.version) && newest.version >= 1);
});

test("sales.view is limited to the caller's own sales; sales.view_all can see all sellers", async () => {
  const s = await setup();
  const a = await listSales(s.store, s.cashierA);
  const b = await listSales(s.store, s.cashierB);
  const accounting = await listSales(s.store, s.accountant);
  assert.deepEqual(a.items.map((row) => row.invoiceNo), ["S-A-001"]);
  assert.deepEqual(b.items.map((row) => row.invoiceNo), ["S-B-002"]);
  assert.equal(accounting.total, 2);
});

test("seller names follow the users read policy: own name visible, other sellers null without users.view", async () => {
  const s = await setup();
  assert.equal((await listSales(s.store, s.cashierA)).items[0]?.sellerName, "Cashier A");
  const accounting = await listSales(s.store, s.accountant);
  assert.ok(accounting.items.every((row) => row.sellerName === null));
  assert.equal((await listSales(s.store, s.accountant, { query: "Cashier B" })).total, 0);
  assert.equal((await listSales(s.store, s.accountant, { sellerId: s.cashierB.userId })).total, 1);
  assert.equal((await listSales(s.store, s.owner, { query: "Cashier B" })).total, 1);
});

test("filters by invoice/customer/seller/date/status and paginates without duplicates", async () => {
  const s = await setup();
  assert.equal((await listSales(s.store, s.owner, { query: "S-A-001" })).total, 1);
  assert.equal((await listSales(s.store, s.owner, { query: "Ali Customer" })).total, 2);
  assert.equal((await listSales(s.store, s.owner, { sellerId: s.cashierA.userId })).total, 1);
  assert.equal((await listSales(s.store, s.owner, { customerId: s.customerId })).total, 2);
  assert.equal((await listSales(s.store, s.owner, { from: TODAY, to: TODAY, status: "completed" })).total, 2);
  const first = await listSales(s.store, s.owner, { limit: 1, offset: 0 });
  const next = await listSales(s.store, s.owner, { limit: 1, offset: 1 });
  assert.equal(first.items.length, 1);
  assert.equal(next.items.length, 1);
  assert.notEqual(first.items[0]?.id, next.items[0]?.id);
  assert.equal(first.total, next.total);
});

test("invalid filters and missing sales permission fail with stable codes", async () => {
  const s = await setup();
  await assert.rejects(listSales(s.store, s.owner, { limit: 0 }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { limit: 201 }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { offset: -1 }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { from: "2026-02-30" }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { from: "2026-06-16", to: TODAY }), errorCode("filter_invalid"));
  await assert.rejects(listSales(s.store, s.owner, { status: "cancelled" as never }), errorCode("filter_invalid"));
  const keeper = await (async () => {
    const made = await createUser({ store: s.store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) }, s.owner,
      { username: "keeper", displayName: "Keeper", password: "correct-horse-9", role: "storekeeper" });
    return { pharmacyId: s.owner.pharmacyId, userId: made.userId };
  })();
  await assert.rejects(listSales(s.store, keeper), errorCode("forbidden"));
});

test("does not mislabel a legacy sale with no payment rows as an on-account sale", async () => {
  const s = await setup();
  await createSale(s.store, s.cashierA, {
    invoiceNo: "S-LEGACY-NO-PAY", customerId: s.customerId, lines: [{ productId: s.productId, unitQuantity: 1 }],
  }, { today: TODAY });
  const sale = (await listSales(s.store, s.owner, { query: "S-LEGACY-NO-PAY" })).items[0];
  assert.ok(sale);
  assert.equal(sale.paymentStatus, "no_records");
  assert.equal(sale.paidAmount, 0);
  assert.equal(sale.remainingAmount, 100);
});

test("reading the history never changes sales, payments or stock", async () => {
  const s = await setup();
  const count = (table: string) => Number((s.db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const before = [count("sales"), count("payments"), count("inventory_movements"), count("cash_movements")];
  await listSales(s.store, s.owner, { query: "Ali", limit: 1 });
  const after = [count("sales"), count("payments"), count("inventory_movements"), count("cash_movements")];
  assert.deepEqual(after, before);
});
__SIS_SALES_HISTORY_TEST__

cat > "$STAGE/architecture-section.md" <<'__SIS_4241_ARCHITECTURE__'
### 4.24.1 — sales history query (CORE READ MODEL ONLY)
- Adds `packages/core/src/sales-history.ts` (`listSales`, exported from `@sis/core`) as a read-only, paged sales-log query. Filters: invoice/customer/seller text, customer id, seller id, sale status, and inclusive business-date range. Results are ordered newest first and include invoice totals, seller/customer labels, line count, persisted incoming-payment sum, remaining difference, and the sale row version. Page size is 1–200 (default 50).
- Access: requires `sales.view` or `sales.view_all`. The storage access policy remains authoritative: `sales.view` sees only the current seller's rows; `sales.view_all` sees every seller. Customer names are returned and searchable only when the caller also has `customers.view`; otherwise `customerName` is null. Seller display names come from the users table, which the storage policy shows only to the user themself unless they hold `users.view`; otherwise `sellerName` is null and a seller-name search finds nothing (filter by `sellerId` instead).
- Payment-history limitation: a sale with no posted payment rows is labelled `no_records`, NOT `on_account`. The current schema intentionally writes no payment row for a fully on-account sale, and the compatibility path of `createSale` can also omit `payments`; those cases cannot be distinguished from stored data alone. `remainingAmount` is only `max(total - posted incoming payments, 0)`, not the debt ledger or settlement state; debt settlement remains 5.9 and refunds remain 4.25.
- Tests: `packages/db/test/sales-history.test.ts` uses real in-memory SQLite and real access enforcement for recent ordering, names/totals/payment sums, seller-only versus all-sales visibility, filters, paging, invalid filters, denied roles, legacy sales without payment rows, and read-only behaviour. This task adds no migration, no screen, no sale detail, no mutation and does not change `docs/SPEC.md`.
- Not done here: individual sale detail and item/payment breakdown (4.24.2), UI words (4.24.3), the mobile sales-history screen (4.24.4), and final checks/device checklist (4.24.5). No device or browser rendering is claimed.
__SIS_4241_ARCHITECTURE__

# Build expected files from HEAD, not from arbitrary local edits. This also makes an interrupted run safely repeatable.
git show HEAD:packages/core/src/index.ts > "$STAGE/core-index-base.ts"
cp "$STAGE/core-index-base.ts" "$STAGE/core-index.ts"
if ! grep -Fqx 'export * from "./sales-history.ts";' "$STAGE/core-index.ts"; then
  printf '\nexport * from "./sales-history.ts";\n' >> "$STAGE/core-index.ts"
fi
git show HEAD:docs/ARCHITECTURE.md > "$STAGE/architecture-base.md"
cp "$STAGE/architecture-base.md" "$STAGE/architecture.md"
if ! grep -q '^### 4.24.1 — sales history query (CORE READ MODEL ONLY)$' "$STAGE/architecture.md"; then
  cat "$STAGE/architecture-section.md" >> "$STAGE/architecture.md"
fi

# Existing files are accepted only when byte-for-byte identical (safe recovery after an interrupted run).
install_exact() {
  src="$1"; dest="$2"
  if [[ -e "$dest" ]]; then
    cmp -s "$src" "$dest" || { echo "ERROR: تعارض في الملف $dest؛ لم نستبدل محتواه."; exit 1; }
  else
    PENDING_TMP="$(mktemp "${dest}.sis-4241.XXXXXX")"
    cp "$src" "$PENDING_TMP"
    mv "$PENDING_TMP" "$dest"
    PENDING_TMP=""
  fi
}
install_exact "$STAGE/sales-history.ts" packages/core/src/sales-history.ts
install_exact "$STAGE/sales-history.test.ts" packages/db/test/sales-history.test.ts
install_merge() {
  base="$1"; expected="$2"; dest="$3"
  if [[ -e "$dest" ]]; then
    if cmp -s "$expected" "$dest"; then return 0; fi
    cmp -s "$base" "$dest" || { echo "ERROR: تعارض في الملف $dest؛ لم نستبدل محتواه."; exit 1; }
  fi
  PENDING_TMP="$(mktemp "${dest}.sis-4241.XXXXXX")"
  cp "$expected" "$PENDING_TMP"
  mv "$PENDING_TMP" "$dest"
  PENDING_TMP=""
}
install_merge "$STAGE/core-index-base.ts" "$STAGE/core-index.ts" packages/core/src/index.ts
install_merge "$STAGE/architecture-base.md" "$STAGE/architecture.md" docs/ARCHITECTURE.md

# Hard boundary: SPEC is immutable in this task.
[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || {
  echo "ERROR: اكتُشف تغيير في docs/SPEC.md؛ أوقفنا التنفيذ."
  exit 1
}
git diff --check

# Run only focused checks for this task, in the foreground, with a hard timeout.
run node --experimental-strip-types --test packages/db/test/sales-history.test.ts
if [[ "$PNPM_MODE" == "direct" ]]; then
  run pnpm --filter @sis/core typecheck
  run pnpm --filter @sis/db typecheck
else
  run corepack pnpm --filter @sis/core typecheck
  run corepack pnpm --filter @sis/db typecheck
fi

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || {
  echo "ERROR: تغير docs/SPEC.md أثناء الفحوصات؛ لن ننفذ commit."
  exit 1
}

# Ensure no unrelated changes appeared while tests were running.
git status --porcelain --untracked-files=all > "$STAGE/git-status-after.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    packages/core/src/sales-history.ts|packages/core/src/index.ts|packages/db/test/sales-history.test.ts|docs/ARCHITECTURE.md) ;;
    "$SELF_REL") ;;
    *) echo "ERROR: ظهر تعديل خارج نطاق المهمة أثناء التنفيذ: $path"; exit 1 ;;
  esac
done < "$STAGE/git-status-after.txt"

git add packages/core/src/sales-history.ts packages/core/src/index.ts packages/db/test/sales-history.test.ts docs/ARCHITECTURE.md
git diff --cached --check
if git diff --cached --quiet; then
  echo "المهمة 4.24.1 موجودة بالفعل في HEAD؛ لم يُنشأ commit مكرر."
else
  git commit -m "feat(sales): add read-only sales history query (4.24.1)"
fi
git status --porcelain --untracked-files=all | awk -v self="$SELF_REL" 'substr($0,4) != self { print }' > "$STAGE/git-final.txt"
[[ ! -s "$STAGE/git-final.txt" ]] || {
  echo "ERROR: تم إنشاء commit لكن بقيت تغييرات غير محفوظة؛ راجع git status."
  exit 1
}
