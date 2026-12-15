#!/usr/bin/env bash
# SIS PHARMA — task 4.24.2 only: read-only individual sale detail.
# Atomic installation, foreground-only checks, bounded execution, no schema or SPEC changes.
set -Eeuo pipefail
umask 077

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || {
  echo "ERROR: شغّل السكربت من داخل مستودع Git الخاص بـ SIS PHARMA."
  exit 1
}
cd "$ROOT"
SCRIPT_PATH="$(realpath "${BASH_SOURCE[0]}")"
# The script may be saved under ANY name (apply-4.24.2.sh, apply-4_24_2.sh, ...) and may sit in the repo root: it is ignored by the clean-tree checks.
SELF_REL=""
case "$SCRIPT_PATH" in "$ROOT"/*) SELF_REL="${SCRIPT_PATH#"$ROOT"/}" ;; esac
LOG="/tmp/sis-pharma-4.24.2-$(date +%Y%m%d-%H%M%S).log"
STAGE="$(mktemp -d /tmp/sis-pharma-4.24.2.XXXXXX)"
PENDING_TMP=""
SPEC_HASH="$(sha256sum docs/SPEC.md | awk '{print $1}')"

finish() {
  code=$?
  if [[ $code -eq 0 ]]; then
    echo "SUCCESS: اكتملت 4.24.2 وحُفظت التغييرات بـ commit."
  else
    echo "STOPPED: لم تكتمل 4.24.2. راجع السجل: $LOG"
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

for required in package.json pnpm-lock.yaml docs/SPEC.md docs/ARCHITECTURE.md packages/core/src/index.ts packages/core/src/sales-history.ts packages/db/test; do
  [[ -e "$required" ]] || { echo "ERROR: الملف أو المسار المطلوب غير موجود: $required"; exit 1; }
done
node -e 'const p=require("./package.json"); if(p.name!=="sis-pharma" || !String(p.packageManager||"").startsWith("pnpm@")) process.exit(1)' || {
  echo "ERROR: جذر المستودع أو مدير الحزم لا يطابق SIS PHARMA / pnpm."
  exit 1
}
grep -Fqx 'export * from "./sales-history.ts";' packages/core/src/index.ts || {
  echo "ERROR: لم يتم العثور على تصدير 4.24.1 في @sis/core؛ أكمل 4.24.1 أولاً."
  exit 1
}
grep -q '^### 4\.24\.1 ' docs/ARCHITECTURE.md || {
  echo "ERROR: docs/ARCHITECTURE.md لا يثبت تسجيل 4.24.1."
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

# Permit only this task's files (or these exact files from a previous interrupted run) to be dirty.
git status --porcelain --untracked-files=all > "$STAGE/git-status.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    packages/core/src/sales-detail.ts|packages/core/src/index.ts|packages/db/test/sales-detail.test.ts|docs/ARCHITECTURE.md) ;;
    "$SELF_REL") ;;
    *) echo "ERROR: توجد تعديلات أخرى خارج 4.24.2: $path"; echo "احفظها في commit أو أزلها قبل تشغيل السكربت."; exit 1 ;;
  esac
done < "$STAGE/git-status.txt"

cat > "$STAGE/sales-detail.ts" <<'__SIS_SALES_DETAIL_TS__'
// Task 4.24.2. Read-only detail of one saved sale. No edit, void, refund or stock operation.
// Sales row-level scope is enforced by @sis/db. Catalogue labels are current labels, not historical snapshots.
type Value = string | number | null;
type Row = Record<string, Value>;
type Scope = { pharmacyId: string; userId: string };
type Condition = Value | { op: "in"; value: readonly (string | number)[] };
interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: ListOptions): Promise<Row[]>;
  can(permission: string): boolean;
}
export interface SaleDetailStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export type SaleDetailStatus = "draft" | "completed" | "void";
export type SaleDetailPaymentDirection = "in" | "out";
export type SaleDetailPaymentMethod = "cash" | "card" | "bank_transfer" | "wallet" | "other";
export type SaleDetailPaymentStatus = "posted" | "void";
export type SaleDetailErrorCode = "invalid_id" | "forbidden" | "not_found" | "failed";

export class SaleDetailError extends Error {
  readonly code: SaleDetailErrorCode;
  constructor(code: SaleDetailErrorCode) {
    super(`sale detail error: ${code}`);
    this.name = "SaleDetailError";
    this.code = code;
  }
}
const fail = (code: SaleDetailErrorCode): SaleDetailError => new SaleDetailError(code);
const text = (value: Value | undefined): string => String(value ?? "");
const whole = (value: Value | undefined): number => Number(value ?? 0);
const nullable = (value: Value | undefined): string | null => value === null || value === undefined ? null : String(value);
const PAGE = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function allRows(reader: Reader, table: string, where: Record<string, Condition>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { where, orderBy: [{ column: "created_at" }, { column: "id" }], limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function rowsForIds(reader: Reader, table: string, ids: readonly string[]): Promise<Row[]> {
  const rows: Row[] = [];
  // Stay below SQLite's conservative bound for bound parameters, even for an unusually large invoice.
  for (let start = 0; start < ids.length; start += 200) {
    const group = ids.slice(start, start + 200);
    if (group.length) rows.push(...await reader.list(table, { where: { id: { op: "in", value: group } }, limit: 500 }));
  }
  return rows;
}

function mapReadError(error: unknown): SaleDetailError {
  if (error instanceof SaleDetailError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}

export interface SaleDetailLine {
  /** 1-based position in the stable stored order (created_at, then id). */
  lineNo: number;
  id: string;
  productId: string;
  /** Current catalogue label; the schema does not preserve a product-name snapshot on sale_items. */
  productName: string | null;
  /** Current base-unit label, or null when catalogue access is not granted. */
  baseUnit: string | null;
  unitId: string | null;
  /** Current pack-unit label; for the base unit this equals baseUnit. */
  unitName: string | null;
  unitQuantity: number;
  unitFactor: number;
  /** Quantity in base units, as saved on sale_items. */
  quantity: number;
  unitPrice: number;
  discount: number;
  tax: number;
  lineTotal: number;
}

export interface SaleDetailPayment {
  id: string;
  direction: SaleDetailPaymentDirection;
  method: SaleDetailPaymentMethod;
  /** Persisted amount retained by the pharmacy, not the cash tendered before change. */
  amount: number;
  status: SaleDetailPaymentStatus;
  createdAt: number;
  shiftId: string | null;
}

export interface SaleDetail {
  id: string;
  invoiceNo: string;
  /** YYYY-MM-DD */
  businessDate: string;
  customerId: string | null;
  /** Null unless the caller has customers.view or the customer row is unavailable. */
  customerName: string | null;
  sellerId: string;
  /** May be null when the user directory does not expose this seller to the caller. */
  sellerName: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  status: SaleDetailStatus;
  version: number;
  lines: SaleDetailLine[];
  /** All persisted payment rows for this sale, including void rows. */
  payments: SaleDetailPayment[];
}

/**
 * Reads a single sale's header, saved line amounts and persisted payment rows.
 * Requires sales.view or sales.view_all; @sis/db further restricts sales.view to the signed-in seller.
 * Optional names are only read when the caller has the corresponding catalogue/customer permission.
 */
export async function getSaleDetail(store: SaleDetailStore, scope: Scope, saleId: string): Promise<SaleDetail> {
  if (typeof saleId !== "string" || !UUID.test(saleId)) throw fail("invalid_id");
  let reason: SaleDetailError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try {
        if (!reader.can("sales.view") && !reader.can("sales.view_all")) throw fail("forbidden");
        const sale = await reader.get("sales", saleId);
        // A sale hidden by the seller-only row policy is indistinguishable from a missing sale.
        if (!sale) throw fail("not_found");

        const [lineRows, paymentRows] = await Promise.all([
          allRows(reader, "sale_items", { sale_id: saleId }),
          allRows(reader, "payments", { sale_id: saleId }),
        ]);

        const productsAllowed = reader.can("products.view");
        const productIds = [...new Set(lineRows.map((line) => text(line["product_id"])).filter(Boolean))];
        const unitIds = [...new Set(lineRows.map((line) => nullable(line["product_unit_id"])).filter((id): id is string => id !== null))];
        const [products, units] = productsAllowed && productIds.length > 0
          ? await Promise.all([
            rowsForIds(reader, "products", productIds),
            unitIds.length > 0 ? rowsForIds(reader, "product_units", unitIds) : Promise.resolve([]),
          ])
          : [[], []];
        const productById = new Map(products.map((row) => [text(row["id"]), row]));
        const unitById = new Map(units.map((row) => [text(row["id"]), row]));

        const customersAllowed = reader.can("customers.view");
        const customerId = nullable(sale["customer_id"]);
        const [customer, seller] = await Promise.all([
          customersAllowed && customerId !== null ? reader.get("customers", customerId) : Promise.resolve(undefined),
          reader.get("users", text(sale["seller_id"])),
        ]);

        const lines = lineRows.map((line, index): SaleDetailLine => {
          const productId = text(line["product_id"]);
          const product = productById.get(productId);
          const unitId = nullable(line["product_unit_id"]);
          const unit = unitId === null ? undefined : unitById.get(unitId);
          const baseUnit = productsAllowed && product ? text(product["base_unit"]) : null;
          return {
            lineNo: index + 1,
            id: text(line["id"]),
            productId,
            productName: productsAllowed && product ? text(product["name"]) : null,
            baseUnit,
            unitId,
            unitName: unitId === null ? baseUnit : unit ? text(unit["name"]) : null,
            unitQuantity: whole(line["unit_quantity"]),
            unitFactor: whole(line["unit_factor"]),
            quantity: whole(line["quantity"]),
            unitPrice: whole(line["unit_price"]),
            discount: whole(line["discount"]),
            tax: whole(line["tax"]),
            lineTotal: whole(line["line_total"]),
          };
        });

        const payments = paymentRows.map((payment): SaleDetailPayment => ({
          id: text(payment["id"]),
          direction: payment["direction"] === "out" ? "out" : "in",
          method: payment["method"] === "card" || payment["method"] === "bank_transfer" || payment["method"] === "wallet" || payment["method"] === "other"
            ? payment["method"] : "cash",
          amount: whole(payment["amount"]),
          status: payment["status"] === "void" ? "void" : "posted",
          createdAt: whole(payment["created_at"]),
          shiftId: nullable(payment["shift_id"]),
        }));

        return {
          id: text(sale["id"]),
          invoiceNo: text(sale["invoice_no"]),
          businessDate: text(sale["business_date"]),
          customerId,
          customerName: customersAllowed && customer ? text(customer["name"]) : null,
          sellerId: text(sale["seller_id"]),
          sellerName: seller ? text(seller["display_name"]) : null,
          subtotal: whole(sale["subtotal"]),
          discount: whole(sale["discount"]),
          tax: whole(sale["tax"]),
          total: whole(sale["total"]),
          status: sale["status"] === "void" ? "void" : sale["status"] === "draft" ? "draft" : "completed",
          version: whole(sale["row_version"]),
          lines,
          payments,
        };
      } catch (error) {
        // @sis/db normalizes errors at the storage boundary; retain our stable domain codes across that boundary.
        if (error instanceof SaleDetailError) reason = error;
        throw error;
      }
    });
  } catch (error) {
    if (reason) throw reason;
    throw mapReadError(error);
  }
}
__SIS_SALES_DETAIL_TS__

cat > "$STAGE/sales-detail.test.ts" <<'__SIS_SALES_DETAIL_TEST__'
// Task 4.24.2. Real SQLite detail reads and real table-level/row-level access enforcement.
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
import { getSaleDetail, SaleDetailError } from "../../core/src/sales-detail.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_800_000_000_000;
let frozen = false;
const errorCode = (code: string) => (error: unknown) => error instanceof SaleDetailError && error.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, params = []) => db.prepare(sql).all(...params).map((row) => ({ ...row })),
    run: async (sql, params) => ({ changes: Number(db.prepare(sql).run(...params).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => (frozen ? clock : ++clock), audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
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
  const keeper = await makeUser("keeper", "Keeper", "storekeeper");
  const accountant = await makeUser("acct", "Accountant", "accountant");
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
  const cartonId = (await addProductUnit(store, owner, productId, { name: "carton", factor: 10, sellingPrice: 1000 })).unitId;
  await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: "B-DETAIL", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 50 }, { today: TODAY });
  }, { action: "test.stock", entityType: "batch" });
  const customerId = (await createCustomer(store, owner, { name: "Ali Customer" })).customerId;
  const saleA = await createSale(store, cashierA, {
    invoiceNo: "S-DETAIL-A", customerId,
    lines: [
      { productId, unitId: cartonId, unitQuantity: 2 },
      { productId, unitQuantity: 1 },
    ],
    payments: [{ method: "cash", amount: 1000 }, { method: "card", amount: 1100 }],
  }, { today: TODAY });
  const saleB = await createSale(store, cashierB, {
    invoiceNo: "S-DETAIL-B", lines: [{ productId, unitQuantity: 1 }], payments: [{ method: "cash", amount: 100 }],
  }, { today: TODAY });
  return { db, store, owner, cashierA, cashierB, keeper, accountant, productId, cartonId, customerId, saleA, saleB, freeze: (on: boolean) => { frozen = on; } };
}

test("returns a sale header, ordered item detail, current unit labels and split payments", async () => {
  const s = await setup();
  const detail = await getSaleDetail(s.store, s.owner, s.saleA.saleId);
  assert.equal(detail.invoiceNo, "S-DETAIL-A");
  assert.equal(detail.businessDate, TODAY);
  assert.equal(detail.customerId, s.customerId);
  assert.equal(detail.customerName, "Ali Customer");
  assert.equal(detail.sellerName, "Cashier A");
  assert.deepEqual([detail.subtotal, detail.discount, detail.tax, detail.total], [2100, 0, 0, 2100]);
  assert.equal(detail.status, "completed");
  assert.equal(detail.lines.length, 2);
  assert.deepEqual(detail.lines.map((line) => [line.lineNo, line.productId, line.productName, line.baseUnit, line.unitName, line.unitQuantity, line.unitFactor, line.quantity, line.unitPrice, line.lineTotal]), [
    [1, s.productId, "Amoxil 500", "box", "carton", 2, 10, 20, 1000, 2000],
    [2, s.productId, "Amoxil 500", "box", "box", 1, 1, 1, 100, 100],
  ]);
  assert.deepEqual(detail.payments.map((payment) => [payment.direction, payment.method, payment.amount, payment.status]), [
    ["in", "cash", 1000, "posted"], ["in", "card", 1100, "posted"],
  ]);
  assert.ok(detail.payments.every((payment) => payment.createdAt > 0));
  assert.ok(Number.isSafeInteger(detail.version) && detail.version >= 1);
});

test("sales.view can read only the caller's sale; another seller's id is hidden as not_found", async () => {
  const s = await setup();
  assert.equal((await getSaleDetail(s.store, s.cashierA, s.saleA.saleId)).invoiceNo, "S-DETAIL-A");
  await assert.rejects(getSaleDetail(s.store, s.cashierA, s.saleB.saleId), errorCode("not_found"));
  assert.equal((await getSaleDetail(s.store, s.cashierB, s.saleB.saleId)).invoiceNo, "S-DETAIL-B");
  assert.equal((await getSaleDetail(s.store, s.owner, s.saleB.saleId)).invoiceNo, "S-DETAIL-B");
});

test("a user without sales permission cannot read an individual sale", async () => {
  const s = await setup();
  await assert.rejects(getSaleDetail(s.store, s.keeper, s.saleA.saleId), errorCode("forbidden"));
});

test("invalid and missing sale identifiers are refused with stable errors", async () => {
  const s = await setup();
  await assert.rejects(getSaleDetail(s.store, s.owner, "not-a-uuid"), errorCode("invalid_id"));
  await assert.rejects(getSaleDetail(s.store, s.owner, "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"), errorCode("not_found"));
});

test("reading sale detail does not change sales, lines, payments, stock or cash movements", async () => {
  const s = await setup();
  const count = (table: string) => Number((s.db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const before = ["sales", "sale_items", "payments", "inventory_movements", "cash_movements"].map(count);
  await getSaleDetail(s.store, s.owner, s.saleA.saleId);
  const after = ["sales", "sale_items", "payments", "inventory_movements", "cash_movements"].map(count);
  assert.deepEqual(after, before);
});
test("a reader with sales.view_all but without users.view still gets the sale; the seller name is simply null", async () => {
  const s = await setup();
  const detail = await getSaleDetail(s.store, s.accountant, s.saleB.saleId);
  assert.equal(detail.invoiceNo, "S-DETAIL-B");
  assert.equal(detail.sellerId, s.cashierB.userId);
  assert.equal(detail.sellerName, null);
  assert.equal(detail.lines[0]?.productName, "Amoxil 500");
});

test("rows saved in the same millisecond come back in a stable order (created_at, then id) with no gaps in line numbers", async () => {
  const s = await setup();
  s.freeze(true);
  const sale = await createSale(s.store, s.cashierA, {
    invoiceNo: "S-DETAIL-TIE",
    lines: [{ productId: s.productId, unitQuantity: 1 }, { productId: s.productId, unitQuantity: 2 }, { productId: s.productId, unitQuantity: 3 }],
    payments: [{ method: "cash", amount: 300 }, { method: "card", amount: 300 }],
  }, { today: TODAY });
  s.freeze(false);
  const first = await getSaleDetail(s.store, s.cashierA, sale.saleId);
  const second = await getSaleDetail(s.store, s.cashierA, sale.saleId);
  assert.deepEqual(first.lines.map((line) => line.lineNo), [1, 2, 3]);
  assert.deepEqual(first.lines.map((line) => line.id), [...first.lines.map((line) => line.id)].sort());
  assert.deepEqual(second.lines.map((line) => line.id), first.lines.map((line) => line.id));
  assert.deepEqual(first.payments.map((payment) => payment.id), [...first.payments.map((payment) => payment.id)].sort());
  assert.deepEqual(second.payments.map((payment) => payment.id), first.payments.map((payment) => payment.id));
});
__SIS_SALES_DETAIL_TEST__

cat > "$STAGE/architecture-section.md" <<'__SIS_4242_ARCHITECTURE__'
### 4.24.2 — individual sale detail (CORE READ MODEL ONLY)
- Adds `packages/core/src/sales-detail.ts` (`getSaleDetail`, exported from `@sis/core`) as a read-only query for one sale: invoice header and totals, saved sale lines with entered-unit and base-unit quantities, persisted unit price/discount/tax/line total, optional customer/seller labels, and every persisted payment row (method, direction, amount, posted/void status, time and shift).
- Access requires `sales.view` or `sales.view_all`. The storage row policy remains authoritative: `sales.view` can read only the signed-in seller's sale; asking for another seller's sale returns `not_found` to avoid disclosure. Product names/unit names are current catalogue labels, only included with `products.view`; customer names only with `customers.view`; seller name may be null when the authenticated user's directory policy does not expose that row.
- `payments.amount` is the persisted amount retained by the pharmacy (for cash, the change has already been deducted by the payment engine); it is not the original cash tendered. All persisted payment rows are returned, including void rows; no debt, refund or settlement decision is inferred. Sale item names are not snapshotted in the current schema, so the returned product/unit labels are explicitly current labels, not historical invoice-name snapshots.
- Tests: `packages/db/test/sales-detail.test.ts` uses real in-memory SQLite and real row/table permissions for sale header, pack/base-unit breakdown, split payments, seller-only access, denied access, invalid/missing ids, and read-only behaviour. No schema migration, write path, UI screen, refund flow or `docs/SPEC.md` change is part of 4.24.2.
- Not done here: UI words (4.24.3), the mobile sales-history screen (4.24.4), and final checks/device checklist (4.24.5).
__SIS_4242_ARCHITECTURE__

# Build shared files from HEAD, preserving the completed 4.24.1 baseline.
git show HEAD:packages/core/src/index.ts > "$STAGE/core-index-base.ts"
cp "$STAGE/core-index-base.ts" "$STAGE/core-index.ts"
if ! grep -Fqx 'export * from "./sales-detail.ts";' "$STAGE/core-index.ts"; then
  printf '\nexport * from "./sales-detail.ts";\n' >> "$STAGE/core-index.ts"
fi
git show HEAD:docs/ARCHITECTURE.md > "$STAGE/architecture-base.md"
cp "$STAGE/architecture-base.md" "$STAGE/architecture.md"
if ! grep -q '^### 4\.24\.2 — individual sale detail (CORE READ MODEL ONLY)$' "$STAGE/architecture.md"; then
  cat "$STAGE/architecture-section.md" >> "$STAGE/architecture.md"
fi

install_exact() {
  src="$1"; dest="$2"
  if [[ -e "$dest" ]]; then
    cmp -s "$src" "$dest" || { echo "ERROR: تعارض في الملف $dest؛ لم نستبدل محتواه."; exit 1; }
  else
    PENDING_TMP="$(mktemp "${dest}.sis-4242.XXXXXX")"
    cp "$src" "$PENDING_TMP"
    mv "$PENDING_TMP" "$dest"
    PENDING_TMP=""
  fi
}
install_merge() {
  base="$1"; expected="$2"; dest="$3"
  if [[ -e "$dest" ]]; then
    if cmp -s "$expected" "$dest"; then return 0; fi
    cmp -s "$base" "$dest" || { echo "ERROR: تعارض في الملف $dest؛ لم نستبدل محتواه."; exit 1; }
  fi
  PENDING_TMP="$(mktemp "${dest}.sis-4242.XXXXXX")"
  cp "$expected" "$PENDING_TMP"
  mv "$PENDING_TMP" "$dest"
  PENDING_TMP=""
}

install_exact "$STAGE/sales-detail.ts" packages/core/src/sales-detail.ts
install_exact "$STAGE/sales-detail.test.ts" packages/db/test/sales-detail.test.ts
install_merge "$STAGE/core-index-base.ts" "$STAGE/core-index.ts" packages/core/src/index.ts
install_merge "$STAGE/architecture-base.md" "$STAGE/architecture.md" docs/ARCHITECTURE.md

# Hard boundary: SPEC is immutable for this task.
[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || {
  echo "ERROR: اكتُشف تغيير في docs/SPEC.md؛ أوقفنا التنفيذ."
  exit 1
}
git diff --check

# Focused real-SQLite tests, followed by package typechecks. Every command stays in this terminal.
run node --experimental-strip-types --test packages/db/test/sales-detail.test.ts packages/db/test/sales-history.test.ts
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

git status --porcelain --untracked-files=all > "$STAGE/git-status-after.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    packages/core/src/sales-detail.ts|packages/core/src/index.ts|packages/db/test/sales-detail.test.ts|docs/ARCHITECTURE.md) ;;
    "$SELF_REL") ;;
    *) echo "ERROR: ظهر تعديل خارج نطاق المهمة أثناء الفحوصات: $path"; exit 1 ;;
  esac
done < "$STAGE/git-status-after.txt"

git add packages/core/src/sales-detail.ts packages/core/src/index.ts packages/db/test/sales-detail.test.ts docs/ARCHITECTURE.md
git diff --cached --check
if git diff --cached --quiet; then
  echo "المهمة 4.24.2 موجودة بالفعل في HEAD؛ لم يُنشأ commit مكرر."
else
  git commit -m "feat(sales): add read-only individual sale detail (4.24.2)"
fi
git status --porcelain --untracked-files=all | awk -v self="$SELF_REL" 'substr($0,4) != self { print }' > "$STAGE/git-final.txt"
[[ ! -s "$STAGE/git-final.txt" ]] || {
  echo "ERROR: بقيت تغييرات غير محفوظة بعد التنفيذ؛ راجع git status."
  exit 1
}
