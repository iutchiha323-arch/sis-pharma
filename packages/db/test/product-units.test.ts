// Task 4.6. Units and barcodes of a product. Real storage (in memory), real permission checks and the signed audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createUser } from "../../core/src/user-management.ts";
import { createProduct, updateProduct } from "../../core/src/product-manage.ts";
import {
  addProductBarcode, addProductUnit, checkBarcode, findProductByBarcode, getProductPackaging, hasValidGs1CheckDigit,
  setProductBarcodeStatus, updateProductUnit,
} from "../../core/src/product-units.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;
const EAN13 = "4006381333931";
const EAN13_B = "5901234123457";
const EAN8 = "96385074";
const UPCA = "036000291452";

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner = { pharmacyId, userId };
  const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
  const person = async (username: string, role: string) => {
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const product = async (sku: string, over: Record<string, unknown> = {}) =>
    (await createProduct(store, owner, {
      name: `منتج ${sku}`, sku, baseUnit: "شريط", categoryId: null, sellingPrice: 300, purchasePrice: 777, minStock: 0, maxStock: null, ...over,
    })).productId;
  const events = (prefix: string) => Number((db.prepare("SELECT count(*) AS c FROM audit_events WHERE action LIKE ? AND outcome = 'success'").get(`${prefix}%`) as { c: number }).c);
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const barcodeRow = (id: string) => db.prepare("SELECT * FROM product_barcodes WHERE id = ?").get(id) as Record<string, unknown>;
  return { store, pharmacyId, owner, person, product, events, count, barcodeRow };
}

test("GS1 check digits: real codes pass, a changed digit fails, other lengths are not checked", () => {
  for (const ok of [EAN13, EAN13_B, EAN8, UPCA]) assert.equal(hasValidGs1CheckDigit(ok), true, ok);
  for (const bad of ["4006381333932", "96385075", "036000291453"]) assert.equal(hasValidGs1CheckDigit(bad), false, bad);
  assert.equal(hasValidGs1CheckDigit("12345"), false);
  assert.deepEqual(checkBarcode("12345678901"), { ok: true, barcode: "12345678901" }); // 11 digits: a pharmacy's own label
  assert.deepEqual(checkBarcode("4006381333932"), { ok: false, code: "barcode_checksum" });
});

test("typed or scanned text is cleaned: Arabic digits, spaces, line ends and letter case", () => {
  assert.deepEqual(checkBarcode("٤٠٠٦٣٨١٣٣٣٩٣١"), { ok: true, barcode: EAN13 });
  assert.deepEqual(checkBarcode(" 4006 3813 33931\r\n"), { ok: true, barcode: EAN13 });
  assert.deepEqual(checkBarcode("ab-12/x"), { ok: true, barcode: "AB-12/X" });
  for (const bad of ["", "  ", "12", "ب".repeat(5), "a#b", "-abc", "a".repeat(65), 5, null, undefined]) {
    assert.deepEqual(checkBarcode(bad as never), { ok: false, code: "barcode_invalid" }, String(bad));
  }
});

test("the owner adds a unit; it is cleaned, listed after the base data, and signed in the audit chain", async () => {
  const { store, owner, pharmacyId, product, events } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "  علبة   كبيرة ", factor: 10, sellingPrice: 2800 });
  await addProductUnit(store, owner, id, { name: "كرتونة", factor: 120, sellingPrice: 30000 });
  const pack = await getProductPackaging(store, owner, id);
  assert.equal(pack.baseUnit, "شريط");
  assert.equal(pack.baseSellingPrice, 300);
  assert.deepEqual(pack.units.map((u) => [u.name, u.factor, u.sellingPrice, u.status]), [["علبة كبيرة", 10, 2800, "active"], ["كرتونة", 120, 30000, "active"]]);
  assert.equal(pack.units[0]?.id, unitId);
  assert.equal(events("product_unit."), 2);
  assert.deepEqual((await store.verifyAuditChain({ pharmacyId, system: true })).issues, []);
});

test("bad unit values are refused and nothing is written", async () => {
  const { store, owner, product, events, count } = await setup();
  const id = await product("PAR");
  await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 100 });
  const bad: [Record<string, unknown>, string][] = [
    [{ name: "   " }, "unit_name_invalid"], [{ name: "x".repeat(31) }, "unit_name_invalid"], [{ name: "a\u0007b" }, "unit_name_invalid"],
    [{ factor: 1 }, "factor_invalid"], [{ factor: 0 }, "factor_invalid"], [{ factor: 2.5 }, "factor_invalid"], [{ factor: 1_000_001 }, "factor_invalid"],
    [{ factor: Number.NaN }, "factor_invalid"], [{ sellingPrice: -1 }, "price_invalid"], [{ sellingPrice: 1.5 }, "price_invalid"],
    [{ name: "شريط" }, "unit_name_taken"],     // the base unit
    [{ name: "  علبه " }, "unit_name_taken"],   // another unit, spelled with ه instead of ة
    [{ name: "ALPHA" }, ""],
  ];
  for (const [over, expected] of bad) {
    const attempt = addProductUnit(store, owner, id, { name: "جديدة", factor: 5, sellingPrice: 50, ...over });
    if (expected === "") await attempt; else await assert.rejects(attempt, code(expected), JSON.stringify(over));
  }
  assert.equal(count("product_units"), 2); // "علبة" and the last, valid one
  assert.equal(events("product_unit."), 2);
  await assert.rejects(addProductUnit(store, owner, "missing", { name: "x", factor: 3, sellingPrice: 1 }), code("product_not_found"));
});

test("a unit cannot be added to an inactive product", async () => {
  const { store, owner, product } = await setup();
  const id = await product("OLD");
  await updateProduct(store, owner, id, { status: "inactive" });
  await assert.rejects(addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 1 }), code("product_inactive"));
  await assert.rejects(addProductBarcode(store, owner, id, { barcode: EAN13, unitId: null }), code("product_inactive"));
});

test("a unit edit saves only what differs, and says so when nothing does", async () => {
  const { store, owner, product, events } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  assert.deepEqual(await updateProductUnit(store, owner, unitId, { name: "علبة", factor: 10, sellingPrice: 2800 }), { changed: false });
  assert.equal(events("product_unit.update"), 0);
  assert.deepEqual(await updateProductUnit(store, owner, unitId, { name: "علبة كبيرة", factor: 12, sellingPrice: 3300 }), { changed: true });
  const unit = (await getProductPackaging(store, owner, id)).units[0];
  assert.deepEqual([unit?.name, unit?.factor, unit?.sellingPrice], ["علبة كبيرة", 12, 3300]);
  assert.equal(events("product_unit.update"), 1);
  await assert.rejects(updateProductUnit(store, owner, "missing", { sellingPrice: 1 }), code("unit_not_found"));
  await assert.rejects(updateProductUnit(store, owner, unitId, { factor: 1 }), code("factor_invalid"));
  await assert.rejects(updateProductUnit(store, owner, unitId, { status: "gone" as never }), code("status_invalid"));
});

test("a unit cannot take the name of another unit of the product, but two products may use the same name", async () => {
  const { store, owner, product } = await setup();
  const a = await product("A");
  const b = await product("B");
  await addProductUnit(store, owner, a, { name: "علبة", factor: 10, sellingPrice: 1 });
  const { unitId } = await addProductUnit(store, owner, a, { name: "كرتونة", factor: 100, sellingPrice: 1 });
  await addProductUnit(store, owner, b, { name: "علبة", factor: 20, sellingPrice: 1 });
  await assert.rejects(updateProductUnit(store, owner, unitId, { name: "علبه" }), code("unit_name_taken"));
  await assert.rejects(updateProductUnit(store, owner, unitId, { name: "شريط" }), code("unit_name_taken"));
  assert.deepEqual(await updateProductUnit(store, owner, unitId, { name: "كرتون" }), { changed: true });
});

test("a stale copy of a unit or a barcode cannot overwrite a newer edit", async () => {
  const { store, owner, product } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  const { barcodeId } = await addProductBarcode(store, owner, id, { barcode: EAN13, unitId: null });
  const seen = await getProductPackaging(store, owner, id);
  const unit = seen.units[0]!;
  const barcode = seen.barcodes[0]!;
  // make sure the clock moves so the two versions differ
  await new Promise((r) => setTimeout(r, 5));
  await updateProductUnit(store, owner, unitId, { sellingPrice: 3000, expectedVersion: unit.version });
  await assert.rejects(updateProductUnit(store, owner, unitId, { sellingPrice: 4000, expectedVersion: unit.version }), code("conflict"));
  assert.equal((await getProductPackaging(store, owner, id)).units[0]?.sellingPrice, 3000);
  await setProductBarcodeStatus(store, owner, barcodeId, "inactive", barcode.version);
  await assert.rejects(setProductBarcodeStatus(store, owner, barcodeId, "active", barcode.version), code("conflict"));
});

test("a barcode is added to the base unit or to an active unit of the same product", async () => {
  const { store, owner, product, events, barcodeRow } = await setup();
  const id = await product("PAR");
  const other = await product("OTH");
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  const { unitId: foreign } = await addProductUnit(store, owner, other, { name: "علبة", factor: 10, sellingPrice: 1 });
  const first = await addProductBarcode(store, owner, id, { barcode: " ٤٠٠٦٣٨١٣٣٣٩٣١ ", unitId: null });
  const second = await addProductBarcode(store, owner, id, { barcode: EAN8, unitId });
  assert.equal(barcodeRow(first.barcodeId)["barcode"], EAN13);
  assert.equal(barcodeRow(first.barcodeId)["product_unit_id"], null);
  assert.equal(barcodeRow(second.barcodeId)["product_unit_id"], unitId);
  await assert.rejects(addProductBarcode(store, owner, id, { barcode: UPCA, unitId: foreign }), code("unit_not_found"));
  await assert.rejects(addProductBarcode(store, owner, id, { barcode: UPCA, unitId: "missing" }), code("unit_not_found"));
  await assert.rejects(addProductBarcode(store, owner, "missing", { barcode: UPCA, unitId: null }), code("product_not_found"));
  await assert.rejects(addProductBarcode(store, owner, id, { barcode: "4006381333932", unitId: null }), code("barcode_checksum"));
  await assert.rejects(addProductBarcode(store, owner, id, { barcode: "a#", unitId: null }), code("barcode_invalid"));
  assert.equal(events("product_barcode.add"), 2);
});

test("an active barcode belongs to one product in the pharmacy; deactivating frees it; reactivating a taken one is refused", async () => {
  const { store, owner, product } = await setup();
  const a = await product("A");
  const b = await product("B");
  const first = await addProductBarcode(store, owner, a, { barcode: EAN13, unitId: null });
  await assert.rejects(addProductBarcode(store, owner, a, { barcode: EAN13, unitId: null }), code("barcode_taken"));
  await assert.rejects(addProductBarcode(store, owner, b, { barcode: "4006381333931", unitId: null }), code("barcode_taken"));
  assert.deepEqual(await setProductBarcodeStatus(store, owner, first.barcodeId, "inactive"), { changed: true });
  assert.deepEqual(await setProductBarcodeStatus(store, owner, first.barcodeId, "inactive"), { changed: false });
  const second = await addProductBarcode(store, owner, b, { barcode: EAN13, unitId: null });
  await assert.rejects(setProductBarcodeStatus(store, owner, first.barcodeId, "active"), code("barcode_taken"));
  await setProductBarcodeStatus(store, owner, second.barcodeId, "inactive");
  assert.deepEqual(await setProductBarcodeStatus(store, owner, first.barcodeId, "active"), { changed: true });
  await assert.rejects(setProductBarcodeStatus(store, owner, "missing", "active"), code("barcode_not_found"));
  const history = (await getProductPackaging(store, owner, b)).barcodes;
  assert.deepEqual(history.map((x) => x.status), ["inactive"]); // nothing was deleted
});

test("the factor is locked while the unit has an active barcode; making the unit inactive closes its barcodes", async () => {
  const { store, owner, product, events } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  const one = await addProductBarcode(store, owner, id, { barcode: EAN8, unitId });
  await addProductBarcode(store, owner, id, { barcode: UPCA, unitId });
  await addProductBarcode(store, owner, id, { barcode: EAN13, unitId: null });
  await assert.rejects(updateProductUnit(store, owner, unitId, { factor: 12 }), code("factor_locked"));
  assert.equal((await getProductPackaging(store, owner, id)).units[0]?.factor, 10);
  assert.deepEqual(await updateProductUnit(store, owner, unitId, { sellingPrice: 2900 }), { changed: true }); // the price is free to change

  assert.deepEqual(await updateProductUnit(store, owner, unitId, { status: "inactive" }), { changed: true });
  const pack = await getProductPackaging(store, owner, id);
  assert.deepEqual(pack.barcodes.map((b) => [b.unitId === null ? "base" : "unit", b.status]).sort(), [["base", "active"], ["unit", "inactive"], ["unit", "inactive"]]);
  assert.equal(await findProductByBarcode(store, owner, EAN8), null);
  assert.equal((await findProductByBarcode(store, owner, EAN13))?.factor, 1);
  await assert.rejects(addProductBarcode(store, owner, id, { barcode: "11122233344", unitId }), code("unit_inactive"));
  await assert.rejects(setProductBarcodeStatus(store, owner, one.barcodeId, "active"), code("unit_inactive"));
  assert.equal(events("product_unit.update"), 2);

  // reactivating the unit does not bring its barcodes back by itself; with none active, the factor may change
  assert.deepEqual(await updateProductUnit(store, owner, unitId, { status: "active", factor: 12 }), { changed: true });
  assert.equal((await getProductPackaging(store, owner, id)).units[0]?.factor, 12);
  assert.equal(await findProductByBarcode(store, owner, EAN8), null);
});

test("a scanned code says which product, which pack and which price; the purchase price never appears", async () => {
  const { store, owner, product } = await setup();
  const id = await product("PAR", { sellingPrice: 300, purchasePrice: 777 });
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  await addProductBarcode(store, owner, id, { barcode: EAN13, unitId: null });
  await addProductBarcode(store, owner, id, { barcode: EAN8, unitId });
  const strip = await findProductByBarcode(store, owner, "٤٠٠٦٣٨١٣٣٣٩٣١");
  assert.deepEqual({ ...strip, barcodeId: "x" }, {
    barcodeId: "x", productId: id, sku: "PAR", productName: "منتج PAR", productStatus: "active", unit: null, factor: 1, sellingPrice: 300,
  });
  const box = await findProductByBarcode(store, owner, EAN8);
  assert.deepEqual([box?.unit, box?.factor, box?.sellingPrice], [{ id: unitId, name: "علبة", factor: 10 }, 10, 2800]);
  assert.doesNotMatch(JSON.stringify([strip, box]), /777/);
  // not found: unknown, damaged read, odd text, not a string
  for (const miss of ["5901234123457", "4006381333932", "a#", "", 7 as never]) assert.equal(await findProductByBarcode(store, owner, miss), null, String(miss));
  // an inactive product is still found (the caller decides), and says so
  await updateProduct(store, owner, id, { status: "inactive" });
  assert.equal((await findProductByBarcode(store, owner, EAN13))?.productStatus, "inactive");
});

test("only people with the manage permission change units and barcodes; people who may view products can look a code up", async () => {
  const { store, owner, person, product, count } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  const { barcodeId } = await addProductBarcode(store, owner, id, { barcode: EAN13, unitId: null });
  const before = [count("product_units"), count("product_barcodes")];
  for (const who of [await person("sami", "cashier"), await person("lina", "pharmacist"), await person("nour", "accountant")]) {
    await assert.rejects(addProductUnit(store, who, id, { name: "كرتونة", factor: 50, sellingPrice: 1 }), code("forbidden"));
    await assert.rejects(updateProductUnit(store, who, unitId, { sellingPrice: 1 }), code("forbidden"));
    await assert.rejects(addProductBarcode(store, who, id, { barcode: EAN8, unitId: null }), code("forbidden"));
    await assert.rejects(setProductBarcodeStatus(store, who, barcodeId, "inactive"), code("forbidden"));
    assert.equal((await findProductByBarcode(store, who, EAN13))?.productId, id);
    assert.equal((await getProductPackaging(store, who, id)).units.length, 1);
  }
  assert.deepEqual([count("product_units"), count("product_barcodes")], before);
  const keeper = await person("omar", "storekeeper");
  await addProductUnit(store, keeper, id, { name: "كرتونة", factor: 50, sellingPrice: 1 });
});

test("a pharmacy never sees or uses the units and barcodes of another pharmacy", async () => {
  const { store, owner, product } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "علبة", factor: 10, sellingPrice: 2800 });
  const { barcodeId } = await addProductBarcode(store, owner, id, { barcode: EAN13, unitId: null });
  // a second pharmacy with its own owner, set up straight through the system scope
  const otherId = await store.createPharmacy({ name: "Other", currency_code: "YER" });
  await store.installAccessControl(otherId, DEFAULT_ACCESS_CATALOG);
  const system = { pharmacyId: otherId, system: true as const };
  const outsiderId = await store.transaction(system, async (tx) => {
    const userId = await tx.insert("users", { username: "q", display_name: "Q", password_hash: HASH, status: "active" });
    const role = (await tx.list("roles", { where: { name: "owner" } }))[0];
    await tx.insert("user_roles", { user_id: userId, role_id: String(role?.["id"]) });
    return userId;
  });
  const outsider = { pharmacyId: otherId, userId: outsiderId };
  assert.equal(await findProductByBarcode(store, outsider, EAN13), null);
  await assert.rejects(getProductPackaging(store, outsider, id), code("product_not_found"));
  await assert.rejects(addProductUnit(store, outsider, id, { name: "كرتونة", factor: 50, sellingPrice: 1 }), code("product_not_found"));
  await assert.rejects(updateProductUnit(store, outsider, unitId, { sellingPrice: 1 }), code("unit_not_found"));
  await assert.rejects(setProductBarcodeStatus(store, outsider, barcodeId, "inactive"), code("barcode_not_found"));
  // the same code may be used by the other pharmacy: uniqueness is per pharmacy
  const mine = await store.transaction(system, (tx) => tx.insert("products", { sku: "X", name: "X", base_unit: "u", status: "active" }));
  await addProductBarcode(store, outsider, mine, { barcode: EAN13, unitId: null });
  assert.equal((await findProductByBarcode(store, owner, EAN13))?.productId, id);
  assert.equal((await findProductByBarcode(store, outsider, EAN13))?.productId, mine);
});

test("the audit events name fields and counts, never a barcode, a name or a price", async () => {
  const { store, owner, pharmacyId, product } = await setup();
  const id = await product("PAR");
  const { unitId } = await addProductUnit(store, owner, id, { name: "اسم سري", factor: 10, sellingPrice: 987654 });
  await addProductBarcode(store, owner, id, { barcode: EAN13, unitId });
  await updateProductUnit(store, owner, unitId, { sellingPrice: 876543, status: "inactive" });
  const rows = await store.read({ pharmacyId, system: true }, (r) => r.list("audit_events", { limit: 1000 }));
  const text = JSON.stringify(rows);
  assert.match(text, /product_unit\.add/);
  assert.match(text, /product_barcode\.add/);
  assert.match(text, /barcodes_deactivated/);
  assert.doesNotMatch(text, new RegExp(`${EAN13}|987654|876543|اسم سري`));
});
