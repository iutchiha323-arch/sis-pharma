// Task 4.22.5. The whole road of the POS screen on REAL storage (in memory), real permissions, real triggers and the real audit chain:
// search or scan -> pack choice -> cart -> `cartToSaleInput` -> `createSale` -> the words and figures the screen shows. The steps below repeat what
// `apps/mobile/src/PosScreen.tsx` does (the screen itself is not run here: no React); every decision and every word is the real one of @sis/ui.
// What this proves: the logic of 4.22.1 to 4.22.4 and the core of 4.20/4.21 agree with each other on real data. What it does NOT prove: how the screen looks or behaves.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createProduct } from "../../core/src/product-manage.ts";
import { addProductBarcode, addProductUnit, findProductByBarcode, getProductPackaging } from "../../core/src/product-units.ts";
import { searchProducts } from "../../core/src/products.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { applyStockMovement, verifyStockBalances } from "../../core/src/stock.ts";
import { createSale } from "../../core/src/sale-save.ts";
import { EMPTY_POS_CART, addToPosCart, cartToSaleInput, setPosLineQuantity, type PosCart, type PosPick } from "../../ui/src/pos-cart.ts";
import { posAutoPick, posPackChoices, posScanMessage, posScanOutcome, posSearchRows, readPosInput } from "../../ui/src/pos-search.ts";
import { posAccess, posTotalsView } from "../../ui/src/pos-screen.ts";
import { posSaveFailureMessage, posSaveWords, posSavedRows } from "../../ui/src/pos-save.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const TODAY = "2026-06-15";
type Who = { pharmacyId: string; userId: string };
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
  const userWith = async (role: string, username: string): Promise<Who> => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const product = async (name: string, sku: string, sellingPrice = 100) =>
    (await createProduct(store, owner, { name, sku, baseUnit: "box", categoryId: null, sellingPrice, purchasePrice: 60, minStock: 0, maxStock: null })).productId;
  const stockIn = (productId: string, batchNo: string, expiryDate: string, quantity: number) =>
    store.transaction(owner, async (tx) => {
      const batchId = await tx.insert("batches", { product_id: productId, batch_no: batchNo, expiry_date: expiryDate, unit_cost: 60, status: "active" });
      await applyStockMovement(tx, { productId, batchId, locationId: null, type: "purchase_receive", quantity }, { today: TODAY });
      return batchId;
    }, { action: "test.stock", entityType: "batch" });
  const setProduct = (productId: string, changes: Record<string, unknown>) =>
    store.transaction(owner, (tx) => tx.update("products", productId, changes), { action: "test.product", entityType: "product" });
  const cashier = await userWith("cashier", "cash1");
  await openShift(store, cashier, { openingAmount: 0 });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const counts = () => ({ sales: n("sales"), items: n("sale_items"), batches: n("sale_item_batches"), movements: n("inventory_movements") });
  const qty = (batchId: string) => (db.prepare(`SELECT quantity FROM inventory_balances WHERE batch_id = ? AND location_id IS NULL`).get(batchId) as { quantity: number } | undefined)?.quantity;
  return { db, store, owner, cashier, userWith, product, stockIn, setProduct, counts, qty };
}
type S = Awaited<ReturnType<typeof setup>>;

// ---- the same steps as the screen ----

/** The screen: a row is pressed -> the packs are read -> a product with only the base unit is picked at once, otherwise the cashier chooses. */
async function pressRow(s: S, who: Who, productId: string, unitId?: string | null): Promise<PosPick | null> {
  const packaging = await getProductPackaging(s.store, who, productId);
  const items = posPackChoices(packaging);
  const auto = posAutoPick(items);
  if (auto !== null) return auto;
  const chosen = items.find((c) => c.unitId === (unitId ?? null));
  return chosen?.pick ?? null;
}

/** The screen: the Enter of a scanner. Returns the outcome the screen would act on. */
async function submitCode(s: S, who: Who, text: string) {
  const input = readPosInput(text);
  assert.equal(input.kind, "code", text);
  if (input.kind !== "code") throw new Error("not a code");
  const match = await findProductByBarcode(s.store, who, input.code);
  const baseUnitName = match !== null && match.unit === null && match.productStatus === "active" ? (await getProductPackaging(s.store, who, match.productId)).baseUnit : "";
  return posScanOutcome(match, baseUnitName);
}

const add = (cart: PosCart, pick: PosPick | null): PosCart => {
  assert.ok(pick, "a pick was expected");
  const r = addToPosCart(cart, pick);
  assert.ok(r.ok, "the cart accepted the pick");
  return r.ok ? r.cart : cart;
};
const sellCart = (s: S, who: Who, cart: PosCart) => createSale(s.store, who, cartToSaleInput(cart), { today: TODAY });

test("the road by text: search, row, auto pick, quantity, save; the figures of the cart and of the core agree and the books balance", async () => {
  const s = await setup();
  const amoxil = await s.product("Amoxil 500", "AMX-1", 100);
  const panadol = await s.product("Panadol", "PAN-1", 40);
  const bA = await s.stockIn(amoxil, "A", "2028-01-01", 10);
  await s.stockIn(panadol, "P", "2028-01-01", 10);
  const page = await searchProducts(s.store, s.cashier, "amox", 20);
  const rows = posSearchRows(page.items, "en");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.selectable, true);
  let cart = add(EMPTY_POS_CART, await pressRow(s, s.cashier, rows[0]?.productId as string));
  const key = cart[0]?.key as string;
  const changed = setPosLineQuantity(cart, key, "3");
  assert.ok(changed.ok);
  cart = changed.ok ? changed.cart : cart;
  const view = posTotalsView(cart);
  assert.deepEqual([view.lines, view.subtotalText, view.tooBig], [1, "300", false]);
  const before = s.counts();
  const out = await sellCart(s, s.cashier, cart);
  assert.equal(out.totals.subtotal, 300);
  assert.equal(out.totals.total, 300);
  assert.deepEqual(posSavedRows(out, "en").map((r) => r.value), [out.invoiceNo, "300", "300"]);
  assert.equal(s.qty(bA), 7);
  assert.deepEqual(s.counts(), { sales: before.sales + 1, items: before.items + 1, batches: before.batches + 1, movements: before.movements + 1 });
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
});

test("the road by scan: a pack code gives the pack at its price; the same code twice is ONE line of 2; the core takes factor x quantity from stock", async () => {
  const s = await setup();
  const p = await s.product("Panadol", "PAN-1", 100);
  const carton = (await addProductUnit(s.store, s.owner, p, { name: "carton", factor: 12, sellingPrice: 1000 })).unitId;
  await addProductBarcode(s.store, s.owner, p, { barcode: "PANCARTON1", unitId: carton });
  await addProductBarcode(s.store, s.owner, p, { barcode: "PANBOX1", unitId: null });
  const b = await s.stockIn(p, "A", "2028-01-01", 30);
  let cart = EMPTY_POS_CART;
  for (const typed of ["pancarton1", " PANCARTON1 "]) { // lower case and spaces are cleaned the way the core cleans a barcode
    const outcome = await submitCode(s, s.cashier, typed);
    assert.equal(outcome.kind, "pick");
    cart = add(cart, outcome.kind === "pick" ? outcome.pick : null);
  }
  assert.equal(cart.length, 1);
  assert.equal(cart[0]?.quantity, 2);
  assert.deepEqual(posTotalsView(cart), { lines: 1, subtotalText: "2,000", tooBig: false });
  const box = await submitCode(s, s.cashier, "PANBOX1");
  assert.equal(box.kind === "pick" ? box.pick.unitName : null, "box", "the base unit is named from the product");
  cart = add(cart, box.kind === "pick" ? box.pick : null);
  assert.equal(cart.length, 2, "another pack is another line");
  const out = await sellCart(s, s.cashier, cart);
  assert.equal(out.units, 25, "2 cartons of 12 + 1 box");
  assert.equal(out.totals.total, 2100);
  assert.equal(s.qty(b), 5);
  assert.equal((await verifyStockBalances(s.store, s.owner)).consistent, true);
});

test("a code that is damaged or unknown is not an error: it is 'not found', with words", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1");
  await s.stockIn(p, "A", "2028-01-01", 5);
  for (const typed of ["6001234567890", "NOPE123"]) {
    const outcome = await submitCode(s, s.cashier, typed);
    assert.deepEqual(outcome, { kind: "not_found" }, typed);
    assert.equal(posScanMessage(outcome, "en"), "No product has this barcode.");
  }
});

test("what is shown in the cart is for showing only: when the price changes before saving, the CORE price is used and the saved card shows it", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1", 100);
  await s.stockIn(p, "A", "2028-01-01", 10);
  const cart = add(EMPTY_POS_CART, await pressRow(s, s.cashier, p));
  assert.equal(posTotalsView(cart).subtotalText, "100");
  await s.setProduct(p, { selling_price: 150 });
  const out = await sellCart(s, s.cashier, cart);
  assert.equal(out.totals.total, 150, "the price is read again inside the sale transaction");
  assert.equal(posSavedRows(out, "en").at(-1)?.value, "150");
  assert.equal(posTotalsView(cart).subtotalText, "100", "the old cart is not rewritten: the screen clears it after a success");
});

test("every refusal of the core reaches the cashier as fixed words, the cart value is not changed, and nothing is written", async () => {
  const s = await setup();
  const a = await s.product("Amoxil", "AMX-1", 100);
  const b = await s.product("Panadol", "PAN-1", 40);
  await s.stockIn(a, "A", "2028-01-01", 5);
  await s.stockIn(b, "B", "2028-01-01", 2);
  let cart = add(EMPTY_POS_CART, await pressRow(s, s.cashier, a));
  cart = add(cart, await pressRow(s, s.cashier, b));
  const tooMany = setPosLineQuantity(cart, cart[1]?.key as string, "3");
  assert.ok(tooMany.ok);
  const short = tooMany.ok ? tooMany.cart : cart;
  const snapshot = JSON.stringify(short);
  const before = s.counts();
  const words = posSaveWords("en").errors;
  const fail = async (who: Who, c: PosCart): Promise<unknown> => { try { await sellCart(s, who, c); } catch (e) { return e; } throw new Error("the sale was expected to be refused"); };

  // short stock: the line of the core is the line of the cart, and the NAME of that product is added
  assert.equal(posSaveFailureMessage(await fail(s.cashier, short), short, "en"), `${words.insufficient_stock} (Panadol)`);
  // no open shift
  const noShift = await s.userWith("cashier", "cash2");
  assert.equal(posSaveFailureMessage(await fail(noShift, cart), cart, "en"), words.no_open_shift);
  // no sales.create
  const keeper = await s.userWith("storekeeper", "keep1");
  assert.equal(posSaveFailureMessage(await fail(keeper, cart), cart, "en"), words.forbidden);
  // a product made inactive after it was added
  await s.setProduct(b, { status: "inactive" });
  assert.equal(posSaveFailureMessage(await fail(s.cashier, cart), cart, "en"), `${words.product_inactive} (Panadol)`);
  await s.setProduct(b, { status: "active", selling_price: 0 });
  assert.equal(posSaveFailureMessage(await fail(s.cashier, cart), cart, "en"), `${words.price_not_set} (Panadol)`);

  assert.equal(JSON.stringify(short), snapshot, "the cart given to createSale is never changed");
  assert.deepEqual(s.counts(), before, "a refused sale writes nothing");
  for (const language of ["ar", "en"] as const) for (const text of Object.values(posSaveWords(language).errors)) assert.doesNotMatch(text, /sale error|StorageError|undefined/);
});

test("the cart can be saved again after the cause is removed (stock added), and a second sale of the same cart is a second sale", async () => {
  const s = await setup();
  const p = await s.product("Amoxil", "AMX-1", 100);
  const b = await s.stockIn(p, "A", "2028-01-01", 1);
  let cart = add(EMPTY_POS_CART, await pressRow(s, s.cashier, p));
  const two = setPosLineQuantity(cart, cart[0]?.key as string, "2");
  cart = two.ok ? two.cart : cart;
  await assert.rejects(sellCart(s, s.cashier, cart), (e: unknown) => (e as { code?: string }).code === "insufficient_stock");
  await s.stockIn(p, "B", "2028-02-01", 5);
  const first = await sellCart(s, s.cashier, cart);
  const second = await sellCart(s, s.cashier, cart);
  assert.notEqual(first.saleId, second.saleId, "the screen must clear the cart after a success: the core does not know a sale was saved before");
  assert.notEqual(first.invoiceNo, second.invoiceNo);
  assert.equal(s.qty(b), 0);
  assert.equal(s.counts().sales, 2);
});

test("what each role sees on the screen: the permissions the storage gives decide ok / no_products / none", async () => {
  const s = await setup();
  const granted = async (who: Who) => posAccess(await s.store.permissionsOf(who.pharmacyId, who.userId));
  assert.equal(await granted(s.cashier), "ok");
  assert.equal(await granted(s.owner), "ok");
  assert.equal(await granted(await s.userWith("storekeeper", "keep1")), "none");
});

test("an inactive product is listed but cannot be picked; its scanned code and a pack with no price are refused with their own words", async () => {
  const s = await setup();
  const p = await s.product("Old drug", "OLD-1", 100);
  const free = await addProductUnit(s.store, s.owner, p, { name: "free", factor: 2, sellingPrice: 0 });
  await addProductBarcode(s.store, s.owner, p, { barcode: "OLDBOX1", unitId: null });
  await addProductBarcode(s.store, s.owner, p, { barcode: "OLDFREE1", unitId: free.unitId });
  assert.deepEqual(await submitCode(s, s.cashier, "OLDFREE1"), { kind: "price_not_set" });
  await s.setProduct(p, { status: "inactive" });
  const rows = posSearchRows((await searchProducts(s.store, s.cashier, "old", 20)).items, "en");
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.selectable, false);
  assert.notEqual(rows[0]?.note, "");
  assert.deepEqual(await submitCode(s, s.cashier, "OLDBOX1"), { kind: "inactive" });
  assert.equal(await pressRow(s, s.cashier, p), null, "an inactive product gives no choice");
});
