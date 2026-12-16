#!/usr/bin/env bash
# SIS PHARMA 5.2.1: authorized read-only data for the sales invoice (no PDF, no screen yet).
set -Eeuo pipefail

die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

cd "$(git rev-parse --show-toplevel 2>/dev/null)" || die 'Run inside the repository.'
CORE=packages/core/src/sale-invoice.ts
TEST=packages/db/test/sale-invoice.test.ts
INDEX=packages/core/src/index.ts
ARCH=docs/ARCHITECTURE.md

for f in packages/core/src/sales-detail.ts packages/core/src/pharmacy-documents.ts "$INDEX" "$ARCH"; do
  [[ -f "$f" ]] || die "Missing: $f"
done
[[ ! -e "$CORE" && ! -e "$TEST" ]] || die '5.2.1 files already exist (old attempt?). Remove them or check git status.'
[[ -z "$(git status --porcelain -- "$INDEX" "$ARCH")" ]] || die "Commit or stash your changes in $INDEX / $ARCH first."
git diff --cached --quiet || die 'There are staged changes. Commit or unstage them first.'
command -v pnpm >/dev/null || die 'pnpm not found. Run: corepack enable'

DONE=0
rollback() {
  [[ "$DONE" -eq 1 ]] && return
  git reset -q -- "$CORE" "$TEST" "$INDEX" "$ARCH" 2>/dev/null || true
  git checkout -q -- "$INDEX" "$ARCH" || true
  rm -f "$CORE" "$TEST"
  echo 'Failed: 5.2.1 changes were rolled back. No commit was made.' >&2
}
trap rollback EXIT

cat > "$CORE" <<'TS'
// Task 5.2.1. Read-only data for printing one completed sale invoice. No PDF, no write.
import { getSaleDetail, SaleDetailError, type SaleDetail, type SaleDetailStore } from "./sales-detail.ts";
import {
  DOCUMENT_TEMPLATE_KEY,
  defaultDocumentTemplates,
  normalizeDocumentTemplates,
  type DocumentTemplate,
} from "./pharmacy-documents.ts";

type Scope = { pharmacyId: string; userId: string };

export type SaleInvoiceErrorCode =
  | "invalid_id" | "forbidden" | "not_found" | "sale_not_completed" | "empty_sale"
  | "product_name_unavailable" | "identity_corrupt" | "template_corrupt" | "failed";

export class SaleInvoiceError extends Error {
  readonly code: SaleInvoiceErrorCode;
  constructor(code: SaleInvoiceErrorCode) {
    super(`sale invoice error: ${code}`);
    this.name = "SaleInvoiceError";
    this.code = code;
  }
}
const fail = (code: SaleInvoiceErrorCode): SaleInvoiceError => new SaleInvoiceError(code);

export interface SaleInvoiceData {
  sale: SaleDetail;
  pharmacy: { name: string; address: string | null; phone: string | null; currencyCode: string };
  template: DocumentTemplate;
}

const optional = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

function storedTemplate(value: unknown): DocumentTemplate {
  if (typeof value !== "string") throw fail("template_corrupt");
  try {
    return normalizeDocumentTemplates(JSON.parse(value) as unknown).templates.sale_invoice;
  } catch {
    throw fail("template_corrupt");
  }
}

/**
 * Requires documents.print plus the sale-detail permissions (seller row scope applies).
 * settings.view is NOT required, so a cashier can print without opening Settings.
 */
export async function getSaleInvoiceData(store: SaleDetailStore, scope: Scope, saleId: string): Promise<SaleInvoiceData> {
  let reason: SaleInvoiceError | undefined;
  try {
    // Permission and settings first: a caller who may not print learns nothing about the sale.
    const context = await store.read(scope, async (reader) => {
      try {
        if (!reader.can("documents.print")) throw fail("forbidden");
        const row = await reader.get("pharmacies", scope.pharmacyId);
        if (!row) throw fail("not_found");
        const name = optional(row["name"]);
        const currencyCode = optional(row["currency_code"]);
        if (name === null || currencyCode === null || !/^[A-Z]{3}$/.test(currencyCode)) throw fail("identity_corrupt");
        const rows = await reader.list("settings", { where: { key: DOCUMENT_TEMPLATE_KEY }, limit: 2 });
        if (rows.length > 1) throw fail("template_corrupt");
        const template = rows.length === 0 ? defaultDocumentTemplates().templates.sale_invoice : storedTemplate(rows[0]?.["value"]);
        return { pharmacy: { name, address: optional(row["address"]), phone: optional(row["phone"]), currencyCode }, template };
      } catch (error) {
        if (error instanceof SaleInvoiceError) reason = error;
        throw error;
      }
    });
    const sale = await getSaleDetail(store, scope, saleId);
    if (sale.status !== "completed") throw fail("sale_not_completed");
    if (sale.lines.length === 0) throw fail("empty_sale");
    if (sale.lines.some((line) => !line.productName?.trim())) throw fail("product_name_unavailable");
    return { sale, ...context };
  } catch (error) {
    if (reason) throw reason;
    if (error instanceof SaleInvoiceError) throw error;
    if (error instanceof SaleDetailError) throw fail(error.code);
    throw fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}
TS

cat > "$TEST" <<'TS'
// Task 5.2.1. Real SQLite: invoice data, permissions and seller row scope.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { DOCUMENT_TEMPLATE_KEY, defaultDocumentTemplates } from "../../core/src/pharmacy-documents.ts";
import { getSaleInvoiceData, SaleInvoiceError } from "../../core/src/sale-invoice.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
let clock = 1_800_000_000_000;
const code = (expected: string) => (error: unknown) => error instanceof SaleInvoiceError && error.code === expected;

async function setup() {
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
  const dependencies = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const makeUser = async (username: string, role: string) => ({
    pharmacyId: owner.pharmacyId,
    userId: (await createUser(dependencies, owner, { username, displayName: username, password: "correct-horse-9", role })).userId,
  });
  const cashier = await makeUser("cash-a", "cashier");
  const other = await makeUser("cash-b", "cashier");
  const keeper = await makeUser("keeper", "storekeeper");
  const register = await store.transaction(owner, (tx) => tx.insert("cash_registers", { name: "A", status: "active" }),
    { action: "test.register", entityType: "cash_register" });
  await openShift(store, cashier, { cashRegisterId: register, openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: "AMX-1", baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  await store.transaction(owner, async (tx) => {
    const batchId = await tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId, locationId: null, type: "purchase_receive", quantity: 10 }, { today: TODAY });
  }, { action: "test.stock", entityType: "batch" });
  const { saleId } = await createSale(store, cashier, {
    invoiceNo: "S-1", lines: [{ productId, unitQuantity: 2 }], payments: [{ method: "cash", amount: 200 }],
  }, { today: TODAY });
  return { store, owner, cashier, other, keeper, saleId };
}

test("a cashier reads her own invoice with default template", async () => {
  const s = await setup();
  const data = await getSaleInvoiceData(s.store, s.cashier, s.saleId);
  assert.equal(data.sale.invoiceNo, "S-1");
  assert.equal(data.sale.total, 200);
  assert.deepEqual(data.pharmacy, { name: "Test Pharmacy", address: null, phone: null, currencyCode: "YER" });
  assert.deepEqual(data.template, defaultDocumentTemplates().templates.sale_invoice);
});

test("refuses other sellers, roles without permission and bad ids", async () => {
  const s = await setup();
  await assert.rejects(getSaleInvoiceData(s.store, s.other, s.saleId), code("not_found"));
  await assert.rejects(getSaleInvoiceData(s.store, s.keeper, s.saleId), code("forbidden"));
  await assert.rejects(getSaleInvoiceData(s.store, s.owner, "x"), code("invalid_id"));
});

test("corrupt stored template fails closed", async () => {
  const s = await setup();
  await s.store.transaction(s.owner, (tx) => tx.insert("settings", { key: DOCUMENT_TEMPLATE_KEY, value: "{bad" }),
    { action: "test.settings", entityType: "setting" });
  await assert.rejects(getSaleInvoiceData(s.store, s.owner, s.saleId), code("template_corrupt"));
});
TS

printf 'export * from "./sale-invoice.ts";\n' >> "$INDEX"
cat >> "$ARCH" <<'MD'

### 5.2.1 — sales invoice data
- `packages/core/src/sale-invoice.ts` provides `getSaleInvoiceData`: read-only, requires `documents.print` and the sale-detail permissions, returns the sale, pharmacy identity and the `sale_invoice` template. Not completed or unreadable data fails closed.
- Not done here: HTML layout (5.2.2), PDF, sharing and the screen button (5.2.3). No dependency or schema change.
MD

[[ -d node_modules ]] || pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
git add -- "$CORE" "$TEST" "$INDEX" "$ARCH"
git commit -q -m '5.2.1 — sale invoice data'
DONE=1
echo 'OK: 5.2.1 committed.'
