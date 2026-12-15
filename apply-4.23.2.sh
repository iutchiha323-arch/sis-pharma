#!/usr/bin/env bash
# Task 4.23.2: PAYING inside createSale. A sale can now carry `payments`; they are checked with planSalePayment (4.23.1) before anything is written, and then
# the payment rows and, for cash, ONE cash movement of the drawer are written in the SAME transaction as the sale.
# New: packages/db/test/sale-payment-save.test.ts.
# Small edits (done by python3, each looks for exact text and stops if it is not there): packages/core/src/sale-save.ts (the `payments` input, the `payment` result,
# four new error codes), packages/ui/src/pos-save.ts (the same four codes with fixed Arabic and English words, so the existing tests stay true), docs/ARCHITECTURE.md (notes).
# The schema, the access policy and the POS screen are NOT changed. Without `payments` createSale behaves as before. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/sale-payment.ts "Finish and commit 4.23.1 first."
need packages/core/src/sale-save.ts "Are you in the repo root?"
need packages/ui/src/pos-save.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is needed for the small edits and was not found."; exit 1; }
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/core/src/sale-payment.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.23.1 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.23.1: rules of payment methods, split payment, change and sale on account"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/4 new test file"
cat > packages/db/test/sale-payment-save.test.ts <<'SIS_TEST_EOF'
// Task 4.23.2. Saving the payments of a sale and the cash of the drawer INSIDE createSale, on real storage (in memory), real permission checks, real triggers and the
// real audit chain. The rules themselves (change, split, remainder) are tested in sale-payment.test.ts; here: what is written, what is not, and that it is all or nothing.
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
import { applyStockMovement, verifyStockBalances } from "../../core/src/stock.ts";
import { createSale, SaleError, type NewSale } from "../../core/src/sale-save.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
let clock = 1_700_000_000_000;
const code = (expected: string, line?: number) => (e: unknown) => e instanceof SaleError && e.code === expected && (line === undefined || e.line === line);

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const userWith = async (role: string, username: string): Promise<Who> => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const product = async (name: string, sku: string, sellingPrice = 100) =>
    (await createProduct(store, owner, { name, sku, baseUnit: "box", categoryId: null, sellingPrice, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const location = (name: string) =>
    store.transaction(owner, (tx) => tx.insert("storage_locations", { name, kind: "shelf" }), { action: "test.location", entityType: "storage_location" });
  /** Puts stock on the shelf: a batch (made if new) and a purchase_receive movement. */
  const stockIn = (productId: string, batchNo: string, expiryDate: string, quantity: number, locationId: string | null = null) =>
    store.transaction(owner, async (tx) => {
      const found = (await tx.list("batches", { where: { product_id: productId, batch_no: batchNo, expiry_date: expiryDate }, limit: 1 }))[0];
      const batchId = found ? String(found["id"]) : await tx.insert("batches", { product_id: productId, batch_no: batchNo, expiry_date: expiryDate, unit_cost: 60, status: "active" });
      await applyStockMovement(tx, { productId, batchId, locationId, type: "purchase_receive", quantity }, { today: TODAY });
      return batchId;
    }, { action: "test.stock", entityType: "batch" });
  const cashier = await userWith("cashier", "cash1");
  await openShift(store, cashier, { openingAmount: 0 });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const counts = () => ({ sales: n("sales"), items: n("sale_items"), batches: n("sale_item_batches"), movements: n("inventory_movements") });
  const qty = (batchId: string, locationId: string | null = null) =>
    (db.prepare(`SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS ?`).get(batchId, locationId) as { quantity: number } | undefined)?.quantity;
  const auditRows = (action: string) => db.prepare(`SELECT metadata FROM audit_events WHERE action = ? ORDER BY seq`).all(action) as { metadata: string | null }[];
  const sell = (who: Who, input: NewSale, extra: { newInvoiceNo?: (t: string) => string } = {}) => createSale(store, who, input, { today: TODAY, ...extra });
  return { db, store, owner, cashier, userWith, product, location, stockIn, counts, qty, auditRows, sell };
}

type Row = Record<string, unknown>;
const pays = (s: Awaited<ReturnType<typeof setup>>, saleId: string) => s.db.prepare("SELECT * FROM payments WHERE sale_id = ? ORDER BY created_at, id").all(saleId) as Row[];
const cashRows = (s: Awaited<ReturnType<typeof setup>>) => s.db.prepare("SELECT * FROM cash_movements WHERE type = 'sale' ORDER BY created_at, id").all() as Row[];
const rowCounts = (s: Awaited<ReturnType<typeof setup>>) => ({ ...s.counts(), payments: Number((s.db.prepare("SELECT count(*) AS c FROM payments").get() as { c: number }).c), cash: Number((s.db.prepare("SELECT count(*) AS c FROM cash_movements").get() as { c: number }).c) });
const pay = (method: string, amount: number) => ({ method, amount });

async function stocked() {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1", 100);
  const batch = await s.stockIn(p, "A", "2028-01-01", 100);
  return { ...s, p, batch };
}

test("cash that is exact: one payment row and one cash movement of the same amount, tied together, on the shift", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("cash", 500)] });
  assert.equal(out.payment?.status, "paid");
  const rows = pays(s, out.saleId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.["direction"], "in");
  assert.equal(rows[0]?.["method"], "cash");
  assert.equal(rows[0]?.["amount"], 500);
  assert.equal(rows[0]?.["status"], "posted");
  assert.equal(rows[0]?.["shift_id"], out.shiftId);
  assert.equal(rows[0]?.["customer_id"], null);
  const cash = cashRows(s);
  assert.equal(cash.length, 1);
  assert.equal(cash[0]?.["amount"], 500);
  assert.equal(cash[0]?.["payment_id"], rows[0]?.["id"]);
  assert.equal(cash[0]?.["shift_id"], out.shiftId);
});

test("cash with change: only what stayed is recorded, in the payment and in the drawer; the result says the change", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("cash", 1000)] });
  assert.equal(out.payment?.tendered, 1000);
  assert.equal(out.payment?.change, 500);
  assert.equal(pays(s, out.saleId)[0]?.["amount"], 500);
  assert.equal(cashRows(s)[0]?.["amount"], 500);
});

test("a split payment: one row per method; only the cash row touches the drawer, and the rows add up to the total", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 10 }], payments: [pay("card", 600), pay("cash", 500)] });
  const rows = pays(s, out.saleId);
  assert.deepEqual(rows.map((r) => [r["method"], r["amount"]]), [["card", 600], ["cash", 400]]);
  assert.equal(rows.reduce((sum, r) => sum + Number(r["amount"]), 0), out.totals.total);
  const cash = cashRows(s);
  assert.equal(cash.length, 1);
  assert.equal(cash[0]?.["amount"], 400);
  assert.equal(cash[0]?.["payment_id"], rows[1]?.["id"]);
  assert.equal(out.payment?.change, 100);
});

test("a payment with no cash writes no cash movement", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 3 }], payments: [pay("wallet", 300)] });
  assert.equal(pays(s, out.saleId).length, 1);
  assert.equal(cashRows(s).length, 0);
});

test("the drawer of the shift adds up over several sales", async () => {
  const s = await stocked();
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 2 }], payments: [pay("cash", 200)] });
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 3 }], payments: [pay("cash", 400)] });
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 1 }], payments: [pay("card", 100)] });
  const sum = (s.db.prepare("SELECT sum(amount) AS t FROM cash_movements WHERE type = 'sale'").get() as { t: number }).t;
  assert.equal(sum, 500);
});

test("without payments the old behaviour stays: no payment rows, no cash, payment is null, and the audit has no payments count", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 2 }] });
  assert.equal(out.payment, null);
  const after = rowCounts(s);
  assert.equal(after.payments, before.payments);
  assert.equal(after.cash, before.cash);
  assert.equal(after.sales, before.sales + 1);
  const meta = JSON.parse(String(s.auditRows("sale.create").at(-1)?.metadata)) as Record<string, string>;
  assert.equal("payments" in meta, false);
});

test("without a customer the total must be covered: underpaid and payment_required refuse the WHOLE sale and write nothing", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  const stockBefore = s.qty(s.batch);
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("cash", 499)] }), code("underpaid"));
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [] }), code("payment_required"));
  assert.deepEqual(rowCounts(s), before);
  assert.equal(s.qty(s.batch), stockBefore);
});

test("change that cash cannot give, and malformed payments, are refused with nothing written and no cart line named", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  const lines = [{ productId: s.p, unitQuantity: 5 }];
  await assert.rejects(() => s.sell(s.cashier, { lines, payments: [pay("card", 700)] }), code("change_not_cash"));
  for (const bad of [[pay("credit", 500)], [pay("cash", 0)], [pay("cash", 1.5)], [pay("cash", 100), null as never], "cash" as never, null as never]) {
    await assert.rejects(() => s.sell(s.cashier, { lines, payments: bad }), (e: unknown) => e instanceof SaleError && e.code === "payment_invalid" && e.line === undefined);
  }
  assert.deepEqual(rowCounts(s), before);
});

test("a sale on account: with a customer the remainder is allowed; the payment row carries the customer; nothing is written for the remainder", async () => {
  const s = await stocked();
  const customer = (await createCustomer(s.store, s.owner, { name: "Ali" })).customerId;
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 10 }], customerId: customer, payments: [pay("cash", 400)] });
  assert.equal(out.payment?.status, "partial");
  assert.equal(out.payment?.remaining, 600);
  const rows = pays(s, out.saleId);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.["amount"], 400);
  assert.equal(rows[0]?.["customer_id"], customer);
  assert.equal(cashRows(s)[0]?.["amount"], 400);
  const sale = s.db.prepare("SELECT status, total FROM sales WHERE id = ?").get(out.saleId) as Row;
  assert.equal(sale["status"], "completed");
  assert.equal(sale["total"], 1000);
});

test("a sale fully on account: a customer and no payment lines write no payment and no cash, and the sale is saved", async () => {
  const s = await stocked();
  const customer = (await createCustomer(s.store, s.owner, { name: "Sara" })).customerId;
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 4 }], customerId: customer, payments: [] });
  assert.equal(out.payment?.status, "on_account");
  assert.equal(out.payment?.remaining, 400);
  assert.equal(pays(s, out.saleId).length, 0);
  assert.equal(cashRows(s).length, 0);
  assert.equal(s.qty(s.batch), 96);
});

test("a customer does not allow change from a card", async () => {
  const s = await stocked();
  const customer = (await createCustomer(s.store, s.owner, { name: "Omar" })).customerId;
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 1 }], customerId: customer, payments: [pay("card", 150)] }), code("change_not_cash"));
});

test("a payment error comes before the stock: a short sale with a bad payment says the payment, and nothing moves", async () => {
  const s = await stocked();
  const before = rowCounts(s);
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 5 }], payments: [pay("nope", 5)] }), code("payment_invalid"));
  await assert.rejects(() => s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 500 }], payments: [pay("cash", 50000)] }), code("insufficient_stock", 0));
  assert.deepEqual(rowCounts(s), before);
});

test("the audit event holds only the number of payment rows: no method, no amount, no customer", async () => {
  const s = await stocked();
  await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 10 }], payments: [pay("card", 600), pay("cash", 400)] });
  const raw = String(s.auditRows("sale.create").at(-1)?.metadata);
  const meta = JSON.parse(raw) as Record<string, string>;
  assert.equal(meta["payments"], "2");
  for (const leaked of ["card", "cash", "600", "400", "1000"]) assert.equal(raw.includes(leaked), false, `the audit must not hold ${leaked}`);
});

test("a person without sales.create (a storekeeper) cannot sell or pay, and nothing is written", async () => {
  const s = await stocked();
  const keeper = await s.userWith("storekeeper", "keep1");
  const before = rowCounts(s);
  await assert.rejects(() => s.sell(keeper, { lines: [{ productId: s.p, unitQuantity: 1 }], payments: [pay("cash", 100)] }), code("forbidden"));
  assert.deepEqual(rowCounts(s), before);
});

test("the books agree: after a real sale the stock, the payments and the drawer all follow from the same documents", async () => {
  const s = await stocked();
  const out = await s.sell(s.cashier, { lines: [{ productId: s.p, unitQuantity: 7 }], payments: [pay("cash", 1000)] });
  assert.equal(s.qty(s.batch), 93);
  const paid = (s.db.prepare("SELECT sum(amount) AS t FROM payments WHERE sale_id = ? AND status = 'posted'").get(out.saleId) as { t: number }).t;
  assert.equal(paid, out.totals.total);
  const verify = await verifyStockBalances(s.store, s.owner);
  assert.equal(verify.consistent, true);
});
SIS_TEST_EOF
echo "sale-payment-save.test.ts written"

echo "== 2/4 small edits"
cat > /tmp/sis-4232-patch.py <<'SIS_PY_EOF'
import sys


def patch(path, edits, marker):
    s = open(path, encoding="utf8").read()
    if marker in s:
        print(path + ": already patched")
        return
    for old, new in edits:
        if s.count(old) != 1:
            print("ERROR: " + path + ": expected text not found exactly once. Your file differs from the one this script was made for.")
            print("First 80 characters looked for: " + old[:80].replace("\n", " "))
            sys.exit(1)
        s = s.replace(old, new)
    open(path, "w", encoding="utf8").write(s)
    print(path + ": patched")


core = [
    ('import { applyStockMovement, StockError, todayText } from "./stock.ts";',
     'import { SALE_CHANGE_METHOD, SalePaymentError, planSalePayment, type SalePaymentErrorCode, type SalePaymentInput, type SalePaymentPlan } from "./sale-payment.ts";\nimport { applyStockMovement, StockError, todayText } from "./stock.ts";'),
    ('"insufficient_stock" | "batch_expired" | "conflict"',
     '"insufficient_stock" | "batch_expired"\n  | "payment_invalid" | "payment_required" | "underpaid" | "change_not_cash" | "conflict"'),
    ('//  - Nothing is paid or recorded in the cash here: payments, split payment and change are 4.23. Printing is stage 5.',
     """//  - PAYMENT (4.23.2): when the request holds `payments` (even an empty list), `planSalePayment` (4.23.1) checks them against the total INSIDE this transaction, before
//    anything is written (`payment_invalid`, `payment_required`, `underpaid`, `change_not_cash`; these errors never carry a `line`, which is a cart line). After the sale is
//    completed, one `payments` row (direction in, posted) is written per method with what STAYED with the pharmacy (the change is already taken out of cash), tied to the
//    sale, the shift and the customer; the cash row also writes ONE `cash_movements` row (type sale, + the cash that stayed, `payment_id` set) on the same shift, so the
//    drawer explains itself. A sale with a customer may leave a remainder (on account): nothing is written for the remainder. A request WITHOUT `payments` keeps the
//    old behaviour (no payment rows, `payment` is null in the result): the screen of 4.23.4 will always send them.
//  - Printing is stage 5."""),
    ('//  - The audit event holds numbers only: lines, movements, units. Never an invoice number, a batch number, a product, a customer or an amount.',
     '//  - The audit event holds numbers only: lines, movements, units (and the number of payment rows when payments were sent). Never an invoice number, a batch number, a product, a customer, a method or an amount.'),
    ("""  invoiceNo?: string | undefined;
}
export interface SaleOptions""",
     """  invoiceNo?: string | undefined;
  /** How the sale is paid (4.23.2): a method and an amount per line, as `planSalePayment` reads them. Left out: no payment is recorded (old behaviour). */
  payments?: readonly SalePaymentInput[] | undefined;
}
export interface SaleOptions"""),
    ("""  /** Base units taken out of stock, over all lines. */
  units: number;
}""",
     """  /** Base units taken out of stock, over all lines. */
  units: number;
  /** The payment as decided by `planSalePayment` (change, what remains, status); null when the request had no `payments`. */
  payment: SalePaymentPlan | null;
}"""),
    ("""const fail = (code: SaleErrorCode, line?: number): SaleError => new SaleError(code, line);
""",
     """const fail = (code: SaleErrorCode, line?: number): SaleError => new SaleError(code, line);

/** The three that name the situation keep their name; every structural problem of the payment list is `payment_invalid`. */
function paymentErrorCode(code: SalePaymentErrorCode): SaleErrorCode {
  return code === "payment_required" || code === "underpaid" || code === "change_not_cash" ? code : "payment_invalid";
}
"""),
    ("""        if (saleHasDiscount(totals)) tx.require(SALE_DISCOUNT_PERMISSION);
""",
     """        if (saleHasDiscount(totals)) tx.require(SALE_DISCOUNT_PERMISSION);
        // the payment is judged BEFORE anything is written; a customer is what allows a remainder (a sale on account)
        const payment: SalePaymentPlan | null = input.payments === undefined ? null : planSalePayment({ total: totals.total, payments: input.payments, hasCustomer: customerId !== null });
"""),
    ("""        await tx.update("sales", saleId, { status: "completed" });
        await tx.audit({ action: "sale.create", entityType: "sale", entityId: saleId, metadata: { lines: String(resolved.length), movements: String(movements), units: String(units) } });
        return { saleId, invoiceNo, businessDate: today, shiftId, totals, lines: saved, units };""",
     """        await tx.update("sales", saleId, { status: "completed" });
        let paymentRows = 0;
        for (const line of payment?.lines ?? []) {
          const paymentId = await tx.insert("payments", { direction: "in", method: line.method, amount: line.amount, sale_id: saleId, customer_id: customerId, shift_id: shiftId, status: "posted" });
          paymentRows += 1;
          if (line.method === SALE_CHANGE_METHOD) await tx.insert("cash_movements", { shift_id: shiftId, payment_id: paymentId, type: "sale", amount: line.amount });
        }
        const counts: Record<string, string> = { lines: String(resolved.length), movements: String(movements), units: String(units) };
        if (payment !== null) counts["payments"] = String(paymentRows);
        await tx.audit({ action: "sale.create", entityType: "sale", entityId: saleId, metadata: counts });
        return { saleId, invoiceNo, businessDate: today, shiftId, totals, lines: saved, units, payment };"""),
    ("""        else if (error instanceof SaleTotalsError) reason""",
     """        else if (error instanceof SalePaymentError) reason = fail(paymentErrorCode(error.code)); // no line: the position of a payment is not a cart line
        else if (error instanceof SaleTotalsError) reason"""),
]
patch("packages/core/src/sale-save.ts", core, 'from "./sale-payment.ts"')

ui = [
    ('"insufficient_stock", "batch_expired", "conflict", "forbidden", "failed",',
     '"insufficient_stock", "batch_expired",\n  "payment_invalid", "payment_required", "underpaid", "change_not_cash", "conflict", "forbidden", "failed",'),
    ("""    batch_expired: "لا يمكن بيع دفعة منتهية الصلاحية.",
""",
     """    batch_expired: "لا يمكن بيع دفعة منتهية الصلاحية.",
    payment_invalid: "بيانات الدفع غير صالحة. راجع المبالغ وطرق الدفع.",
    payment_required: "لم يُدفع أي مبلغ. أدخل الدفع أو اختر عميلاً للبيع الآجل.",
    underpaid: "المبلغ المدفوع أقل من الإجمالي. أكمل الدفع أو اختر عميلاً للبيع الآجل.",
    change_not_cash: "الزيادة عن الإجمالي لا تُرد إلا من النقد. صحّح المبلغ.",
"""),
    ("""    batch_expired: "An expired batch cannot be sold.",
""",
     """    batch_expired: "An expired batch cannot be sold.",
    payment_invalid: "The payment details are not valid. Check the amounts and methods.",
    payment_required: "Nothing was paid. Enter the payment, or choose a customer to sell on account.",
    underpaid: "The amount paid is less than the total. Complete the payment, or choose a customer to sell on account.",
    change_not_cash: "Only cash can give change for an overpayment. Correct the amount.",
"""),
]
patch("packages/ui/src/pos-save.ts", ui, '"payment_invalid"')
SIS_PY_EOF
python3 /tmp/sis-4232-patch.py || { echo "The edits did not apply. Nothing was run. Copy the lines above into the chat."; exit 1; }
if grep -q '4.23.2 changes `createSale`' docs/ARCHITECTURE.md; then
  echo "ARCHITECTURE.md: notes already there"
else
  [ -n "$(tail -c1 docs/ARCHITECTURE.md)" ] && echo >> docs/ARCHITECTURE.md
  cat >> docs/ARCHITECTURE.md <<'SIS_NOTES_EOF'
- 4.23.2 changes `createSale` (`packages/core/src/sale-save.ts`) so a sale can be PAID in the same transaction. New optional input `payments` (a method and an amount per line, as `planSalePayment` of 4.23.1 reads them). When it is given (even as an empty list), the payment is judged inside the transaction right after the totals and BEFORE anything is written: `payment_invalid` (any structural problem: unknown method, bad amount, more than 10 lines, not a list), `payment_required`, `underpaid`, `change_not_cash`. These four are new codes of `SaleErrorCode`; they NEVER carry a `line`, because `line` is a position in the cart and the screen adds that cart line's product name to the message. After the sale is `completed`, one `payments` row (direction in, status posted) is written per method with what STAYED with the pharmacy (the change is already taken out of cash), tied to the sale, the shift and the customer (when there is one); for the cash row ONE `cash_movements` row is also written (type sale, + the cash that stayed, `payment_id` set, on the same shift) so the drawer explains itself. Nothing is written for a remainder: a sale on account is simply a total larger than its posted payments (the receivable of 5.9 will read it so). The result has a new field `payment` (the plan: tendered, change, paid, remaining, status, lines, cashIn), or null when the request had no `payments`. The audit event adds ONLY the number of payment rows (`payments`), never a method, an amount or a customer; without `payments` the audit is as before. A request WITHOUT `payments` keeps the old behaviour (no payment rows, no cash movement), because the POS screen does not send them yet: 4.23.4 will always send them, and making `payments` required is a later decision (see 4.23.5). Small edit in `packages/ui/src/pos-save.ts`: the four new codes were added to `POS_SALE_ERROR_CODES` (same order as the core, a test compares) and given a fixed message in Arabic and English, only so the existing tests stay true; the payment dialog words are 4.23.3. Tests: `packages/db/test/sale-payment-save.test.ts` (15 tests on real storage: exact cash, change, split, no-cash payment, several sales on one shift, old behaviour without payments, every refusal writes nothing and moves no stock, a sale on account with a customer, a sale fully on account, no change from a card even with a customer, payment errors come before stock errors, the audit holds a count only, a storekeeper without `sales.create` is refused, and stock, payments and drawer agree). The two documents now agree: the cash movement of a sale needs `sales.create`, which the access policy already gave to `cash_movements` and `payments` (the policy is NOT changed). Decision taken here and written: selling on account has no new permission and no credit limit (the schema has no column for one): any person who can sell and has chosen a customer may leave a remainder. If the owner wants a limit or a right for it, it is a separate task. Not done here (on purpose): the words and decisions of the payment dialog (4.23.3), the dialog and the customer choice on the POS screen (4.23.4), receipts and documents (stage 5), refunds (4.25), settling a debt (5.9). NOT verified: any screen. The schema and the access policy are NOT changed.
SIS_NOTES_EOF
  echo "ARCHITECTURE.md: notes added"
fi

NEW_LOG=/tmp/sis-4232-new.log; DB_LOG=/tmp/sis-4232-db.log; UI_LOG=/tmp/sis-4232-ui.log; TC_CORE=/tmp/sis-4232-tsc-core.log; TC_UI=/tmp/sis-4232-tsc-ui.log
OK_NEW="NO"; OK_DB="NO"; OK_UI="NO"; OK_TC="NO"
if [ -d node_modules ]; then
  echo "== 3/4 new tests (payments saved with the sale)"
  ( cd packages/db && timeout 200 node --experimental-strip-types --no-warnings --test test/sale-payment-save.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Failing tests:"; grep -E "^not ok|error:|expected:|actual:" "$NEW_LOG" | head -n 30 || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/4 all @sis/db tests, all @sis/ui tests (about two minutes), then typecheck"
  ( timeout 290 pnpm --filter @sis/db test > "$DB_LOG" 2>&1 ) && OK_DB="YES" || { echo "db tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$DB_LOG" | grep -v "# TODO" | head -n 20 || true; echo "(details: $DB_LOG)"; }
  [ "$OK_DB" = "YES" ] && { echo "db tests OK"; grep -E "^# (tests|pass|fail)" "$DB_LOG" || true; }
  ( timeout 290 pnpm --filter @sis/ui test > "$UI_LOG" 2>&1 ) && OK_UI="YES" || { echo "ui tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$UI_LOG" | head -n 20 || true; echo "(details: $UI_LOG)"; }
  [ "$OK_UI" = "YES" ] && { echo "ui tests OK"; grep -E "^# (tests|pass|fail)" "$UI_LOG" || true; }
  TCA="NO"; TCB="NO"
  ( timeout 250 pnpm --filter @sis/core typecheck > "$TC_CORE" 2>&1 ) && TCA="YES" || { echo "typecheck core FAILED. First lines:"; head -n 20 "$TC_CORE" || true; echo "(details: $TC_CORE)"; }
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$TC_UI" 2>&1 ) && TCB="YES" || { echo "typecheck ui FAILED. First lines:"; head -n 20 "$TC_UI" || true; echo "(details: $TC_UI)"; }
  [ "$TCA" = "YES" ] && [ "$TCB" = "YES" ] && { OK_TC="YES"; echo "typecheck core and ui OK"; }
else
  OK_NEW="SKIPPED"; OK_DB="SKIPPED"; OK_UI="SKIPPED"; OK_TC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.23.2: new tests=$OK_NEW | all db tests=$OK_DB | all ui tests=$OK_UI | typecheck=$OK_TC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_DB" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_TC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.23.2: createSale records payments and the cash of the drawer in the same transaction"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
