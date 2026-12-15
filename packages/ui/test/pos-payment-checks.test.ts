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
