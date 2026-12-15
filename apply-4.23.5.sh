#!/usr/bin/env bash
# SIS PHARMA — task 4.23.5: closing payment-flow checks and notes only.
# Creates tests and documentation; does not change application business logic, schema, access policy or docs/SPEC.md.
set -Eeuo pipefail
export CI=1

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
LOG_DIR="${TMPDIR:-/tmp}/sis-pharma-4.23.5-${STAMP}"
mkdir -p "$LOG_DIR"
MAIN_LOG="$LOG_DIR/run.log"
exec > >(tee -a "$MAIN_LOG") 2>&1

finish() {
  local status=$?
  if [[ $status -ne 0 ]]; then
    echo
    echo "[4.23.5] STOPPED (exit $status). Inspect Git status and logs before retrying."
    echo "Logs: $LOG_DIR"
    if [[ -f "$MAIN_LOG" ]]; then tail -n 45 "$MAIN_LOG" || true; fi
  fi
}
trap finish EXIT

fail() { echo "[4.23.5] ERROR: $*" >&2; exit 1; }

for tool in git node pnpm python3 timeout flock sha256sum; do
  command -v "$tool" >/dev/null 2>&1 || fail "Required command not found: $tool"
done

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || fail "Run this script inside the SIS PHARMA Git repository."
cd "$ROOT"
# The installer may be saved under any name (for example apply-4.23.5.sh or apply-4_23_5.sh) and may sit in the repo root. Find its path
# relative to the repo so it is ignored by the clean-tree checks below, whatever its name is.
SELF_ABS="$(readlink -f "${BASH_SOURCE[0]}")"
SELF_REL=""
case "$SELF_ABS" in "$ROOT"/*) SELF_REL="${SELF_ABS#"$ROOT"/}" ;; esac
status_without_self() { git status --porcelain --untracked-files=all | awk -v self="$SELF_REL" 'substr($0,4) != self { print }'; }
[[ -f package.json && -f docs/SPEC.md && -f docs/ARCHITECTURE.md ]] || fail "The current Git repository does not look like the SIS PHARMA root."
[[ "$(node -p 'Number(process.versions.node.split(".")[0])')" -ge 22 ]] || fail "Node.js 22 or newer is required."

GIT_DIR="$(git rev-parse --absolute-git-dir)"
exec 9>"$GIT_DIR/sis-pharma-4.23.5.lock"
flock -n 9 || fail "Another 4.23.5 script is already running."

# Permit the installer itself to be untracked when it was uploaded into the repository root (any file name).
DIRTY="$(status_without_self)"
[[ -z "$DIRTY" ]] || fail "The repository has other uncommitted changes. Commit or stash them before running this task."

for path in \
  packages/db/test/pos-payment-flow.test.ts \
  packages/ui/test/pos-payment-checks.test.ts \
  docs/POS-PAYMENTS-CHECKLIST.md; do
  [[ ! -e "$path" ]] || fail "$path already exists. This task may already have been applied; inspect Git history instead of overwriting it."
done

grep -q 'Task 4.23.4.2' apps/mobile/src/PosScreen.tsx || fail "PosScreen does not show the expected 4.23.4.2 integration."
grep -q 'posPaymentInputFromDrafts(paymentDrafts)' apps/mobile/src/PosScreen.tsx || fail "The payment draft integration is missing."
grep -q 'payments: prepared.payments' apps/mobile/src/PosScreen.tsx || fail "The POS screen does not send payment lines to createSale."
grep -q '4.23.4.2 integrates the committed' docs/ARCHITECTURE.md || fail "Architecture notes do not identify the expected 4.23.4.2 baseline."
grep -q 'POS screen (device check)' README.md || fail "The README POS section was not found."

SPEC_BEFORE="$(sha256sum docs/SPEC.md | awk '{print $1}')"
echo "[4.23.5] Repository: $ROOT"
echo "[4.23.5] Logs: $LOG_DIR"
echo "[4.23.5] Scope: integrated tests and manual notes; no production logic or SPEC changes."

cat > 'packages/db/test/pos-payment-flow.test.ts' <<'SIS_4235_DB_TEST'
// Task 4.23.5. The complete POS payment route on REAL storage: dialog drafts -> @sis/ui input -> createSale -> stored payments/cash -> returned summary.
// This repeats the decisions of PosScreen without rendering React. It proves the UI helpers, core rules, database rows, stock and drawer agree;
// it does NOT prove how the dialog looks or behaves on a real Android, web or Windows screen (see docs/POS-PAYMENTS-CHECKLIST.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { createCustomer, listCustomers } from "../../core/src/customers.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement, verifyStockBalances } from "../../core/src/stock.ts";
import { createSale, SaleError } from "../../core/src/sale-save.ts";
import { EMPTY_POS_CART, addToPosCart, cartToSaleInput, type PosCart, type PosPick } from "../../ui/src/pos-cart.ts";
import { posPaymentInputFromDrafts, posPaymentSummary } from "../../ui/src/pos-payment.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
type Row = Record<string, unknown>;
let clock = 1_700_000_000_000;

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
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const { userId: cashierId } = await createUser(deps, owner, { username: "cash1", displayName: "Cashier", password: "correct-horse-9", role: "cashier" });
  const cashier: Who = { pharmacyId, userId: cashierId };
  await openShift(store, cashier, { openingAmount: 0 });
  const productId = (await createProduct(store, owner, {
    name: "Amoxil 500", sku: `AMX-${clock}`, baseUnit: "box", categoryId: null,
    sellingPrice: 100, purchasePrice: 60, minStock: 0, maxStock: null,
  })).productId;
  const batchId = await store.transaction(owner, async (tx) => {
    const id = await tx.insert("batches", { product_id: productId, batch_no: `B-${clock}`, expiry_date: "2028-01-01", unit_cost: 60, status: "active" });
    await applyStockMovement(tx, { productId, batchId: id, locationId: null, type: "purchase_receive", quantity: 100 }, { today: TODAY });
    return id;
  }, { action: "test.stock", entityType: "batch" });
  const cartForTen = (): PosCart => {
    const pick: PosPick = { productId, name: "Amoxil 500", unitId: null, unitName: "box", unitPrice: 100 };
    const added = addToPosCart(EMPTY_POS_CART, pick, 10);
    assert.ok(added.ok);
    return added.ok ? added.cart : EMPTY_POS_CART;
  };
  const customerFor = async (name: string) => {
    const made = await createCustomer(store, owner, { name });
    const page = await listCustomers(store, cashier, { query: name, status: "active", limit: 20 });
    const selected = page.items.find((customer) => customer.id === made.customerId);
    assert.ok(selected, "the active customer selected in the dialog is returned by the permission-checked list");
    return selected;
  };
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const counts = () => ({
    sales: count("sales"), items: count("sale_items"), payments: count("payments"),
    cash: count("cash_movements"), stockMovements: count("inventory_movements"),
  });
  const quantity = () => Number((db.prepare("SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS NULL").get(batchId) as { quantity: number }).quantity);
  const paymentRows = (saleId: string) => db.prepare("SELECT method, amount, customer_id, shift_id, status FROM payments WHERE sale_id = ? ORDER BY method").all(saleId) as Row[];
  const saleCashRows = () => db.prepare("SELECT amount, payment_id, shift_id FROM cash_movements WHERE type = 'sale'").all() as Row[];
  return { db, store, owner, cashier, productId, batchId, cartForTen, customerFor, counts, quantity, paymentRows, saleCashRows };
}

test("the split dialog flow: card plus cash with change saves exactly what stayed and the drawer matches", async () => {
  const s = await setup();
  const cart = s.cartForTen(); // core total: 1,000
  const prepared = posPaymentInputFromDrafts([
    { method: "card", amountText: "600" },
    { method: "cash", amountText: "500" },
  ]);
  assert.ok(prepared.ok);
  if (!prepared.ok) return;
  const out = await createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: null, payments: prepared.payments }, { today: TODAY });
  assert.equal(out.payment?.status, "paid");
  assert.deepEqual([out.payment?.tendered, out.payment?.paid, out.payment?.change, out.payment?.remaining], [1100, 1000, 100, 0]);
  assert.deepEqual(s.paymentRows(out.saleId).map((r) => [r["method"], r["amount"]]), [["card", 600], ["cash", 400]]);
  const paymentCash = s.paymentRows(out.saleId).find((r) => r["method"] === "cash");
  const drawer = s.saleCashRows();
  assert.equal(drawer.length, 1);
  assert.equal(drawer[0]?.["amount"], 400);
  assert.equal(drawer[0]?.["payment_id"], (s.db.prepare("SELECT id FROM payments WHERE sale_id = ? AND method = 'cash'").get(out.saleId) as { id: string }).id);
  assert.equal(drawer[0]?.["shift_id"], paymentCash?.["shift_id"]);
  assert.equal(s.quantity(), 90);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
  const summary = posPaymentSummary(out.payment, "en");
  assert.equal(summary?.statusLabel, "Paid in full");
  assert.deepEqual(summary?.rows.map((r) => [r.key, r.value]), [["tendered", "1,100"], ["paid", "1,000"], ["change", "100"]]);
  assert.deepEqual(s.counts(), { sales: 1, items: 1, payments: 2, cash: 1, stockMovements: 2 });
});

test("partial payment: the dialog's active customer is found and the core carries that customer on the payment", async () => {
  const s = await setup();
  const customer = await s.customerFor("Ali Customer");
  const cart = s.cartForTen();
  const prepared = posPaymentInputFromDrafts([{ method: "wallet", amountText: "400" }]);
  assert.ok(prepared.ok);
  if (!prepared.ok) return;
  const out = await createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: customer.id, payments: prepared.payments }, { today: TODAY });
  assert.equal(out.payment?.status, "partial");
  assert.equal(out.payment?.remaining, 600);
  const rows = s.paymentRows(out.saleId);
  assert.deepEqual(rows.map((r) => [r["method"], r["amount"], r["customer_id"]]), [["wallet", 400, customer.id]]);
  assert.equal(s.saleCashRows().length, 0, "wallet does not create cash drawer movement");
  const summary = posPaymentSummary(out.payment, "ar");
  assert.equal(summary?.statusLabel, "مدفوع جزئياً");
  assert.deepEqual(summary?.rows.map((r) => r.key), ["tendered", "paid", "remaining"]);
});

test("full on-account sale: an empty dialog draft requires the selected customer and is reflected by the core result", async () => {
  const s = await setup();
  const customer = await s.customerFor("Sara Customer");
  const cart = s.cartForTen();
  const prepared = posPaymentInputFromDrafts([]);
  assert.deepEqual(prepared, { ok: true, payments: [] });
  if (!prepared.ok) return;
  const out = await createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: customer.id, payments: prepared.payments }, { today: TODAY });
  assert.equal(out.payment?.status, "on_account");
  assert.equal(out.payment?.paid, 0);
  assert.equal(out.payment?.remaining, 1000);
  assert.equal(s.paymentRows(out.saleId).length, 0);
  assert.equal(s.saleCashRows().length, 0);
  assert.equal(s.quantity(), 90, "the completed on-account sale still deducts stock");
  assert.equal(posPaymentSummary(out.payment, "en")?.statusLabel, "On account");
});

test("invalid draft or underpayment without a customer writes nothing and leaves the immutable cart available", async () => {
  const s = await setup();
  const cart = s.cartForTen();
  const before = s.counts();
  const stockBefore = s.quantity();
  const invalid = posPaymentInputFromDrafts([{ method: "cash", amountText: "1.5" }]);
  assert.deepEqual(invalid, { ok: false, code: "not_whole", line: 0 });
  assert.equal(cart.length, 1);
  assert.equal(cart[0]?.quantity, 10);
  const underpaid = posPaymentInputFromDrafts([{ method: "cash", amountText: "400" }]);
  assert.ok(underpaid.ok);
  if (!underpaid.ok) return;
  await assert.rejects(
    () => createSale(s.store, s.cashier, { ...cartToSaleInput(cart), customerId: null, payments: underpaid.payments }, { today: TODAY }),
    (error: unknown) => error instanceof SaleError && error.code === "underpaid",
  );
  assert.deepEqual(s.counts(), before);
  assert.equal(s.quantity(), stockBefore);
  assert.equal(cart.length, 1, "the caller still owns the same cart after a rejected save");
  assert.equal(posPaymentSummary(null, "en"), null);
});
SIS_4235_DB_TEST

cat > 'packages/ui/test/pos-payment-checks.test.ts' <<'SIS_4235_UI_TEST'
// Task 4.23.5. Closing source contracts for POS payment flow (4.23.1 to 4.23.4.2).
// These textual checks protect wiring and ownership boundaries; the real-storage route is in packages/db/test/pos-payment-flow.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { POS_PAYMENT_METHODS, POS_PAYMENT_LINES_MAX, posPaymentWords } from "../src/index.ts";

const root = (p: string) => new URL(`../../../${p}`, import.meta.url);
const read = (p: string) => readFileSync(root(p), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const screen = noComments(read("apps/mobile/src/PosScreen.tsx"));
const dialog = noComments(read("apps/mobile/src/PosPaymentDialog.tsx"));

test("there is one app entry point for saving sales, and it always sends customerId and payment lines", () => {
  const dir = new URL("../../../apps/mobile/src/", import.meta.url);
  const callers = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => /\bcreateSale\(/.test(noComments(readFileSync(new URL(f, dir), "utf8"))));
  assert.deepEqual(callers, ["PosScreen.tsx"]);
  assert.match(screen, /const prepared = posPaymentInputFromDrafts\(paymentDrafts\)/);
  assert.match(screen, /createSale\(storage, scope, \{[\s\S]*?customerId: selectedCustomer\?\.id \?\? null,[\s\S]*?payments: prepared\.payments/);
});

test("the cashier chooses an active customer through the core list method; the dialog itself never reads storage", () => {
  assert.match(screen, /listCustomers\(storage, scope, \{ query: customerQuery, status: "active", limit: 20 \}\)/);
  assert.match(screen, /setPaymentDrafts\(\[\]\)/, "full on-account sale is an explicit action");
  assert.match(dialog, /readonly customers: readonly Customer\[\]/);
  assert.doesNotMatch(dialog, /listCustomers|createSale|planSalePayment|@sis\/db|import \{[^}]*\} from "@sis\/core"/);
});

test("the screen does not recalculate payment, change or remaining; it formats only the plan returned by the core", () => {
  assert.match(screen, /posPaymentSummary\(saved\.payment, language\)/);
  assert.doesNotMatch(screen, /(?:const|let)\s+(?:change|remaining|paid|tendered)\s*=/);
  const confirm = screen.slice(screen.indexOf("async function confirmPayment()"), screen.indexOf("const totals = posTotalsView"));
  assert.ok(confirm.indexOf("await createSale(") >= 0);
  assert.ok(confirm.indexOf("commit(EMPTY_POS_CART)") > confirm.indexOf("await createSale("), "cart is cleared only after core success");
  const caught = confirm.slice(confirm.indexOf("} catch (error)"));
  assert.doesNotMatch(caught, /commit\(EMPTY_POS_CART\)/, "a refused save does not clear the cart");
  assert.match(caught, /setPaymentProblem/);
});

test("the shared payment contract remains five methods and at most ten draft lines", () => {
  assert.deepEqual(POS_PAYMENT_METHODS, ["cash", "card", "bank_transfer", "wallet", "other"]);
  assert.equal(POS_PAYMENT_LINES_MAX, 10);
  assert.match(dialog, /POS_PAYMENT_METHODS\.map/);
  assert.match(dialog, /POS_PAYMENT_LINES_MAX/);
});

test("Arabic and English payment words have the same complete shape and no empty text", () => {
  const ar = posPaymentWords("ar");
  const en = posPaymentWords("en");
  const flatten = (value: unknown, path = ""): [string, string][] => {
    if (typeof value === "string") return [[path, value]];
    if (value !== null && typeof value === "object") return Object.entries(value).flatMap(([key, child]) => flatten(child, `${path}.${key}`));
    return [];
  };
  const arabic = flatten(ar);
  const english = flatten(en);
  assert.deepEqual(english.map(([key]) => key), arabic.map(([key]) => key));
  for (const [path, value] of [...arabic, ...english]) assert.ok(value.trim().length > 0, path);
  for (const [, value] of english) assert.doesNotMatch(value, /[\u0600-\u06FF]/);
});

test("the payment flow checklist and architecture decision are linked and explicitly mark device testing as pending", () => {
  const readme = read("README.md");
  const checklist = read("docs/POS-PAYMENTS-CHECKLIST.md");
  const architecture = read("docs/ARCHITECTURE.md");
  assert.match(readme, /POS-PAYMENTS-CHECKLIST\.md/);
  assert.match(checklist, /^STATUS: NOT RUN/m);
  assert.match(checklist, /Android/);
  assert.match(checklist, /Web/);
  assert.match(checklist, /Windows/);
  assert.match(architecture, /4\.23\.5 — payment flow checks and notes/);
  assert.match(architecture, /payments.*remains optional|remains optional.*payments/i);
});
SIS_4235_UI_TEST

cat > 'docs/POS-PAYMENTS-CHECKLIST.md' <<'SIS_4235_CHECKLIST'
# POS payment flow check list (task 4.23.5)

STATUS: NOT RUN. The payment rules, persistence, dialog input conversion and source-level wiring have automated tests. The integrated payment route is exercised on real SQLite storage by `packages/db/test/pos-payment-flow.test.ts`. These tests do NOT render React Native and do NOT prove how the dialog looks, scrolls or behaves on a real device or browser. Run this list on each supported target and replace STATUS only after recording the device/build and the result.

## Before testing
1. Install a test build that includes 4.23.4.2. Record the app version, commit and target (Android, Web or Windows).
2. Sign in as the owner and open a shift with opening amount 0.
3. Create an active product with a price of 100 and at least 30 units in unexpired stock.
4. Create two active customers, for example "Ali Customer" and "Sara Customer".
5. Create or use a cashier account with the normal cashier role. Confirm that the cashier can view customers and create sales.
6. Record the starting stock, payment rows and cash drawer balance so the results can be checked after each sale.

## A. Open, cancel and edit the payment dialog
- Add one product to the cart. Press the existing save-sale action. The payment dialog opens; the sale is not saved yet.
- Confirm that the five methods appear: cash, card, bank transfer, electronic wallet and other.
- Add payment lines, change their methods and amounts, and remove a line. The final line cannot be removed; a maximum of 10 lines is enforced.
- Enter a blank amount, zero, a negative number, a fraction and a value above the supported limit. Each is refused with a fixed message; no typed value or raw exception is shown.
- Enter western digits, Arabic-Indic digits and Persian digits. Whole positive amounts should be accepted.
- Cancel the dialog. The cart remains unchanged and no sale, payment or cash movement is recorded.

## B. One method and change
- Make a sale with total 500 and pay exactly 500 in cash. Confirm success, the paid status and a payment row of 500.
- Make another sale with total 500 and tender 700 in cash. Confirm that the result reports change 200, but only 500 is recorded in the payment and the cash drawer.
- Try to tender 700 by card only. The core must reject the sale because change cannot be returned from a non-cash method. The dialog and cart remain available and stock does not change.

## C. Split payments
- Make a sale with total 1,000. Enter card 600 and cash 500.
- Confirm that the core reports tendered 1,100, paid 1,000 and change 100.
- Confirm that the stored payment rows are card 600 and cash 400. Confirm that exactly one sale cash movement of 400 is recorded and that it is linked to the cash payment row.
- Repeat with two non-cash methods. Confirm that no sale cash movement is written.
- Confirm that the order and labels shown in the result match the saved sale, not a separately calculated figure from the screen.

## D. Sale on account and customer choice
- Search for and select an active customer. Pay 400 toward a sale of 1,000. Confirm status "paid partially", remaining 600, and that the posted payment is linked to the selected customer.
- Select a customer and use the explicit full-on-account action. Confirm that the sale is saved with status "on account", the full total remains, and no payment or cash movement is recorded for the unpaid amount.
- Clear the selected customer and try to save a partial or fully unpaid sale. The core must reject it; no sale, payment, stock movement or cash movement is saved.
- Search for an inactive customer (if the customer screen allows one to be created and disabled). It must not be selectable for the dialog.

## E. Failure, repeated presses and persistence
- Cause a payment validation failure and confirm the cart and payment dialog remain available so the amounts can be corrected.
- Press confirm repeatedly while a save is in progress. Only one sale should be created.
- After a successful save, confirm the cart clears, the dialog closes and the returned payment summary is shown. Start a new sale and confirm the previous summary is no longer presented as the current sale.
- Re-open the sales section and inspect the sales, payment and cash movement records. Confirm that the payment amounts plus any remaining customer balance reconcile to the sale total, and that only cash received increases the drawer.
- Verify the stock decrease matches the completed sale. A failed payment must never reduce stock.

## F. Language, direction, themes and form usability
- Arabic: the dialog and all messages are Arabic and right-to-left. English: all payment words are English and left-to-right.
- Check Day, Night, Black and White appearance modes. Text, input borders, selected methods, disabled buttons, errors and notices must remain readable.
- Open the software keyboard and confirm the last payment line, customer picker, add/remove controls, confirm and cancel remain reachable by scrolling. Rotate the device and repeat on a tablet when available.
- Confirm repeated taps do not create duplicate payment lines or duplicate sales. Touch targets must be usable without pressing adjacent controls.

## G. Web and Windows
- Web: repeat sections A to F in a supported browser. Tab through customer search, customer results, payment methods, amount fields and dialog actions. Record browser and version.
- Windows: when the Windows build exists, repeat sections A to F. Confirm keyboard focus and scrolling work with keyboard and mouse.
- Write down any platform-specific difference. Do not mark a target PASS if it was not actually run.

## Known boundaries
- Automated tests prove the pure payment rules, real-storage transaction and screen source contracts; they do not prove physical-device rendering or input behaviour.
- `createSale` intentionally retains its legacy optional `payments` input for compatibility. The in-app POS screen is tested to always send `payments`, including an empty array for an explicit full-on-account sale. A direct legacy caller that omits `payments` still creates a sale without payment rows; removing that compatibility path requires a separate migration of every non-POS caller.
- Customer credit limits, permission specifically for selling on account and debt settlement are not introduced here. Debt settlement belongs to stage 5.9; refunds belong to 4.25.
SIS_4235_CHECKLIST

cat >> README.md <<'SIS_4235_README'

## POS payment flow check (task 4.23.5)
The full payment route is tested on real storage. Device, browser and Windows checks: docs/POS-PAYMENTS-CHECKLIST.md
SIS_4235_README

cat >> docs/ARCHITECTURE.md <<'SIS_4235_ARCHITECTURE'

### 4.23.5 — payment flow checks and notes
- Adds `packages/db/test/pos-payment-flow.test.ts`, which repeats the POS payment route with the real `@sis/ui` cart and draft helpers, the real `createSale` core operation, a real in-memory SQLite database, real permissions, real stock movements, real payment rows and real cash drawer rows. It verifies split card/cash with cash change, partial payment linked to an active customer, a full on-account sale, and invalid/underpaid attempts that write nothing and leave the immutable cart available. It verifies that the summary is formatted from the `SaleResult.payment` returned by the core.
- Adds `packages/ui/test/pos-payment-checks.test.ts` to protect the screen boundaries: only `PosScreen` calls `createSale`; it sends the selected customer and the prepared payment lines together; the customer picker uses the permission-checked active-customer list; the dialog has no storage or sale logic; the screen does not recalculate payment, change or remaining; the cart is cleared only after core success; the Arabic and English payment words have the same complete shape.
- Adds `docs/POS-PAYMENTS-CHECKLIST.md` for manual Android, Web and Windows checks and links it from `README.md`. STATUS remains `NOT RUN` until a person runs it on the target and records the device/build and outcome. Automated tests do not claim that a real screen was rendered or verified.
- Decision on the deferred compatibility question from 4.23.2: `NewSale.payments` remains optional at the core boundary for now. This preserves existing direct callers while the app POS route is migrated. The in-app caller scan and tests prove that `PosScreen` always sends `payments`, including `[]` for the explicit full-on-account action. Known limitation: a direct legacy caller that omits the property can still save a sale without payment rows. Removing that path requires a separate caller migration and is not hidden by these tests.
- No production business logic, database schema, access policy or `docs/SPEC.md` is changed in 4.23.5. Credit limits, a separate on-account permission and debt settlement remain outside this task; debt settlement is 5.9 and refunds are 4.25.
SIS_4235_ARCHITECTURE

run_step() {
  local label="$1"
  shift
  local logfile="$LOG_DIR/${label//[^a-zA-Z0-9_-]/_}.log"
  echo
  echo "[4.23.5] RUN: $label"
  if timeout --signal=INT --kill-after=15s 900s "$@" >"$logfile" 2>&1; then
    tail -n 32 "$logfile" || true
    echo "[4.23.5] PASS: $label"
  else
    local status=$?
    echo "[4.23.5] FAIL: $label (exit $status)"
    tail -n 100 "$logfile" || true
    return "$status"
  fi
}

run_step "focused-payment-regression" node --experimental-strip-types --test \
  packages/db/test/pos-payment-flow.test.ts \
  packages/db/test/sale-payment.test.ts \
  packages/db/test/sale-payment-save.test.ts \
  packages/db/test/pos-flow.test.ts

run_step "all-ui-tests" node --experimental-strip-types --test packages/ui/test/*.test.ts

run_step "workspace-typecheck" pnpm typecheck

SPEC_AFTER="$(sha256sum docs/SPEC.md | awk '{print $1}')"
[[ "$SPEC_BEFORE" == "$SPEC_AFTER" ]] || fail "docs/SPEC.md changed; refusing to commit."

git diff --check || fail "git diff --check found whitespace errors."
EXPECTED="$(printf '%s\n' \
  README.md \
  docs/ARCHITECTURE.md \
  docs/POS-PAYMENTS-CHECKLIST.md \
  packages/db/test/pos-payment-flow.test.ts \
  packages/ui/test/pos-payment-checks.test.ts | sort)"
ACTUAL="$(status_without_self | cut -c4- | sort)"
[[ "$EXPECTED" == "$ACTUAL" ]] || {
  echo "Expected changed files:"; printf '%s\n' "$EXPECTED"
  echo "Actual changed files:"; printf '%s\n' "$ACTUAL"
  fail "Unexpected file changes detected; refusing to commit."
}

git add README.md docs/ARCHITECTURE.md docs/POS-PAYMENTS-CHECKLIST.md \
  packages/db/test/pos-payment-flow.test.ts packages/ui/test/pos-payment-checks.test.ts
git diff --cached --check || fail "Staged changes contain whitespace errors."
CACHED="$(git diff --cached --name-only | sort)"
[[ "$EXPECTED" == "$CACHED" ]] || fail "Staged file list differs from the 4.23.5 scope."
git var GIT_AUTHOR_IDENT >/dev/null 2>&1 || fail "Git author identity is not configured. Configure user.name and user.email, then rerun."
git var GIT_COMMITTER_IDENT >/dev/null 2>&1 || fail "Git committer identity is not configured. Configure user.name and user.email, then rerun."

git commit -m "test(pos): complete payment flow checks (4.23.5)"

DIRTY_AFTER="$(status_without_self)"
[[ -z "$DIRTY_AFTER" ]] || fail "Commit was created, but the repository has unexpected remaining changes."
echo
echo "[4.23.5] SUCCESS"
echo "[4.23.5] Commit: $(git rev-parse --short HEAD)"
echo "[4.23.5] Logs: $LOG_DIR"
echo "[4.23.5] Manual device/browser verification is still NOT RUN; see docs/POS-PAYMENTS-CHECKLIST.md."
