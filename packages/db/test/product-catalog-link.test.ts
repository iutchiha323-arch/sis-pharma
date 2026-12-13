// Task 4.7.4. Real storage (in memory), real migrations, real permission checks and the real signed audit log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG, ROLE_NAMES } from "../../core/src/permissions.ts";
import { createProduct, updateProduct } from "../../core/src/product-manage.ts";
import { createDrugEntry, setDrugEntryStatus, updateDrugEntry } from "../../core/src/drug-catalog-manage.ts";
import {
  getProductCatalogLink, linkProductToCatalogEntry, unlinkProductFromCatalogEntry, ProductCatalogLinkError,
} from "../../core/src/product-catalog-link.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const NOBODY = "00000000-0000-7000-8000-000000000000";
const is = (code: string) => (e: unknown) => e instanceof ProductCatalogLinkError && e.code === code;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const real = await openStorage(driver, { audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  // Every write the link module asks for is recorded here, so a test can prove which tables it touched.
  const writes: string[] = [];
  const store = Object.assign(Object.create(real), {
    transaction: <T>(scope: never, work: (tx: never) => Promise<T>, op?: never) =>
      (real.transaction as (s: unknown, w: unknown, o?: unknown) => Promise<T>)(scope, (tx: Record<string, unknown>) =>
        work(new Proxy(tx, {
          get(target, prop) {
            const value = target[prop as string];
            if ((prop === "insert" || prop === "update" || prop === "remove") && typeof value === "function") {
              return (table: string, ...rest: unknown[]) => { writes.push(`${String(prop)}:${table}`); return (value as (...a: unknown[]) => unknown)(table, ...rest); };
            }
            return value;
          },
        }) as never), op),
  }) as typeof real;
  const { pharmacyId, userId } = await real.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner = { pharmacyId, userId };
  const sys = { pharmacyId, system: true as const };
  const userWithRole = (username: string, role: string) => real.transaction(sys, async (tx) => {
    const id = await tx.insert("users", { username, display_name: username, password_hash: HASH });
    const r = (await tx.list("roles", { where: { name: role } }))[0]!;
    await tx.insert("user_roles", { user_id: id, role_id: String(r["id"]) });
    return { pharmacyId, userId: id };
  });
  let n = 0;
  const product = async (over: Record<string, unknown> = {}) =>
    (await createProduct(real, owner, {
      name: `منتج ${++n}`, sku: `P-${n}`, baseUnit: "علبة", categoryId: null, sellingPrice: 1500, purchasePrice: 1000, minStock: 5, maxStock: 50, ...over,
    } as never)).productId;
  const entry = async (brand = `Brand ${++n}`) => (await createDrugEntry(real, owner, { brandName: brand })).entryId;
  const raw = (table: string, id: string) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Record<string, string | number | null>;
  /** Every table as text, so a test can say exactly which tables a task changed. */
  const dump = () => {
    const out: Record<string, string> = {};
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all() as { name: string }[]) {
      out[name] = JSON.stringify(db.prepare(`SELECT * FROM "${name}" ORDER BY rowid`).all());
    }
    return out;
  };
  const changedTables = (a: Record<string, string>, b: Record<string, string>) => Object.keys(a).filter((t) => a[t] !== b[t]).sort();
  /** Successful events only: a refused attempt is recorded too (outcome denied / failure), by the storage layer. */
  const audits = (like = "product.%catalog") =>
    db.prepare("SELECT action, entity_type, entity_id, metadata, outcome FROM audit_events WHERE action LIKE ? AND outcome = 'success' ORDER BY seq").all(like) as
      { action: string; entity_type: string; entity_id: string; metadata: string | null; outcome: string }[];
  /** Like changedTables, but ignoring the audit log (a refusal is audited, and that is wanted). */
  const dataChanged = (a: Record<string, string>, b: Record<string, string>) => changedTables(a, b).filter((t) => t !== "audit_events");
  return { db, real, store, owner, dataChanged, pharmacyId, sys, userWithRole, product, entry, raw, dump, changedTables, audits, writes };
}

test("a link sets catalog_entry_id and is_custom 0, bumps the version, and the product keeps everything else", async () => {
  const s = await setup();
  const productId = await s.product();
  const entryId = await s.entry("بنادول");
  db_setCustom(s, productId, 1); // a product marked custom becomes a catalog product
  const before = s.raw("products", productId);
  assert.deepEqual(await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1), { changed: true });
  const after = s.raw("products", productId);
  const diff = Object.keys(after).filter((k) => after[k] !== before[k] && k !== "updated_at" && k !== "updated_by").sort();
  assert.deepEqual(diff, ["catalog_entry_id", "is_custom", "row_version"]);
  assert.deepEqual([after["catalog_entry_id"], after["is_custom"], after["row_version"]], [entryId, 0, 2]);
  for (const k of ["name", "sku", "base_unit", "selling_price", "purchase_price", "min_stock", "max_stock", "category_id", "status"]) assert.equal(after[k], before[k], k);
  assert.equal(after["name"], "منتج 1"); // not replaced by the catalog brand name
  assert.deepEqual(await getProductCatalogLink(s.store, s.owner, productId), {
    productId, productVersion: 2, linked: true, catalogEntryId: entryId, isCustom: false,
    entry: { id: entryId, brandName: "بنادول", source: "manual", status: "active" },
  });
});
function db_setCustom(s: Awaited<ReturnType<typeof setup>>, productId: string, value: number) {
  s.db.prepare("UPDATE products SET is_custom = ? WHERE id = ?").run(value, productId);
}

test("a product that is not linked reads as not linked, with no entry", async () => {
  const s = await setup();
  const productId = await s.product();
  assert.deepEqual(await getProductCatalogLink(s.store, s.owner, productId), {
    productId, productVersion: 1, linked: false, catalogEntryId: null, isCustom: false, entry: null,
  });
});

test("an unlink empties catalog_entry_id and leaves the product and its other fields alone", async () => {
  const s = await setup();
  const productId = await s.product();
  const entryId = await s.entry();
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  const before = s.raw("products", productId);
  assert.deepEqual(await unlinkProductFromCatalogEntry(s.store, s.owner, productId, 2), { changed: true });
  const after = s.raw("products", productId);
  assert.deepEqual([after["catalog_entry_id"], after["row_version"], after["is_custom"]], [null, 3, before["is_custom"]]);
  for (const k of ["name", "sku", "base_unit", "selling_price", "purchase_price", "min_stock", "max_stock", "category_id", "status"]) assert.equal(after[k], before[k], k);
  assert.equal((await getProductCatalogLink(s.store, s.owner, productId)).entry, null);
  // not linked any more: nothing to do, nothing written
  const dump = s.dump();
  assert.deepEqual(await unlinkProductFromCatalogEntry(s.store, s.owner, productId, 3), { changed: false });
  assert.deepEqual(s.changedTables(dump, s.dump()), []);
});

test("the same link twice changes nothing: no new version, no audit event", async () => {
  const s = await setup();
  const productId = await s.product();
  const entryId = await s.entry();
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  const dump = s.dump();
  assert.deepEqual(await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 2), { changed: false });
  assert.deepEqual(s.changedTables(dump, s.dump()), []);
  assert.equal(s.audits().length, 1);
  assert.equal(s.raw("products", productId)["row_version"], 2);
});

test("a linked product can be moved to another entry", async () => {
  const s = await setup();
  const productId = await s.product();
  const a = await s.entry("A");
  const b = await s.entry("B");
  await linkProductToCatalogEntry(s.store, s.owner, productId, a, 1);
  assert.deepEqual(await linkProductToCatalogEntry(s.store, s.owner, productId, b, 2), { changed: true });
  const link = await getProductCatalogLink(s.store, s.owner, productId);
  assert.deepEqual([link.catalogEntryId, link.entry?.brandName, link.productVersion], [b, "B", 3]);
});

test("catalog and stock stay separate: a link or unlink changes the products table and the audit log, and nothing else", async () => {
  const s = await setup();
  const productId = await s.product();
  const other = await s.product();
  const entryId = await s.entry();
  // some real stock, so "nothing else" is not true only because the tables are empty
  await s.real.transaction(s.sys, async (tx) => {
    const location = await tx.insert("storage_locations", { name: "رف 1", kind: "shelf" });
    const batch = await tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2030-01-01", unit_cost: 60 });
    await tx.insert("inventory_balances", { product_id: productId, batch_id: batch, location_id: location, quantity: 12 });
    await tx.insert("inventory_movements", { product_id: productId, batch_id: batch, location_id: location, type: "purchase_receive", quantity: 12 });
  });
  const start = s.dump();
  assert.ok(JSON.parse(start["inventory_balances"]!).length === 1 && JSON.parse(start["inventory_movements"]!).length === 1);
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  assert.deepEqual(s.changedTables(start, s.dump()), ["audit_events", "products"]);
  const linked = s.dump();
  await unlinkProductFromCatalogEntry(s.store, s.owner, productId, 2);
  assert.deepEqual(s.changedTables(linked, s.dump()), ["audit_events", "products"]);
  // the other product and the catalog entry are byte-for-byte what they were
  const rowsBefore = JSON.parse(start["products"]!) as Record<string, unknown>[];
  const rowsAfter = JSON.parse(s.dump()["products"]!) as Record<string, unknown>[];
  assert.deepEqual(rowsAfter.find((r) => r["id"] === other), rowsBefore.find((r) => r["id"] === other));
  assert.equal(s.dump()["medicine_catalog_entries"], start["medicine_catalog_entries"]);
});

test("the module writes only to the products table, and never inserts or deletes", async () => {
  const s = await setup();
  const productId = await s.product();
  const a = await s.entry();
  const b = await s.entry();
  s.writes.length = 0;
  await linkProductToCatalogEntry(s.store, s.owner, productId, a, 1);
  await linkProductToCatalogEntry(s.store, s.owner, productId, b, 2);
  await unlinkProductFromCatalogEntry(s.store, s.owner, productId, 3);
  await getProductCatalogLink(s.store, s.owner, productId);
  assert.deepEqual(s.writes, ["update:products", "update:products", "update:products"]);
});

test("editing or deactivating a catalog entry does not change the products linked to it, and the other way round", async () => {
  const s = await setup();
  const productId = await s.product({ name: "اسم الصيدلية", sellingPrice: 777 });
  const entryId = await s.entry("Catalog Name");
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  const productBefore = s.dump()["products"];
  assert.deepEqual(await updateDrugEntry(s.store, s.owner, entryId, { brandName: "Renamed In Catalog", strength: "9 mg", expectedVersion: 1 }), { changed: true });
  await setDrugEntryStatus(s.store, s.owner, entryId, "inactive", 2);
  assert.equal(s.dump()["products"], productBefore);
  const link = await getProductCatalogLink(s.store, s.owner, productId);
  assert.deepEqual([link.linked, link.entry?.brandName, link.entry?.status], [true, "Renamed In Catalog", "inactive"]);
  assert.equal(s.raw("products", productId)["status"], "active"); // the product is still sold under its own name and price
  // a product edit (name, price, status) leaves the link and the catalog alone
  const catalogBefore = s.dump()["medicine_catalog_entries"];
  await updateProduct(s.store, s.owner, productId, { name: "اسم جديد", sellingPrice: 900, status: "inactive", expectedVersion: 2 });
  assert.equal(s.dump()["medicine_catalog_entries"], catalogBefore);
  const after = s.raw("products", productId);
  assert.deepEqual([after["catalog_entry_id"], after["is_custom"]], [entryId, 0]);
});

test("an inactive entry cannot be linked to; an existing link to it stays and can be removed", async () => {
  const s = await setup();
  const productId = await s.product();
  const stale = await s.entry("Old");
  const fresh = await s.entry("New");
  await setDrugEntryStatus(s.store, s.owner, stale, "inactive", 1);
  const dump = s.dump();
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, stale, 1), is("entry_inactive"));
  assert.deepEqual(s.dataChanged(dump, s.dump()), []);
  await linkProductToCatalogEntry(s.store, s.owner, productId, fresh, 1);
  await setDrugEntryStatus(s.store, s.owner, fresh, "inactive", 1);
  assert.deepEqual(await linkProductToCatalogEntry(s.store, s.owner, productId, fresh, 2), { changed: false }); // already linked: nothing to do
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, stale, 2), is("entry_inactive")); // cannot move to another inactive one
  assert.equal((await getProductCatalogLink(s.store, s.owner, productId)).catalogEntryId, fresh);
  assert.deepEqual(await unlinkProductFromCatalogEntry(s.store, s.owner, productId, 2), { changed: true });
  await setDrugEntryStatus(s.store, s.owner, fresh, "active", 2);
  assert.deepEqual(await linkProductToCatalogEntry(s.store, s.owner, productId, fresh, 3), { changed: true }); // active again: can be linked
});

test("bad ids and versions, unknown products and entries, and a stale copy are refused and write nothing", async () => {
  const s = await setup();
  const productId = await s.product();
  const entryId = await s.entry();
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  const other = await s.entry();
  const dump = s.dump();
  for (const bad of ["", "short", 5, null, undefined, {}, "x".repeat(37)]) {
    await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, bad as never, other, 2), is("id_invalid"));
    await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, bad as never, 2), is("id_invalid"));
    await assert.rejects(unlinkProductFromCatalogEntry(s.store, s.owner, bad as never, 2), is("id_invalid"));
    await assert.rejects(getProductCatalogLink(s.store, s.owner, bad as never), is("id_invalid"));
  }
  for (const v of [0, -1, 1.5, Number.NaN, undefined, "2", null]) {
    await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, other, v as never), is("version_invalid"));
    await assert.rejects(unlinkProductFromCatalogEntry(s.store, s.owner, productId, v as never), is("version_invalid"));
  }
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, NOBODY, other, 1), is("product_not_found"));
  await assert.rejects(unlinkProductFromCatalogEntry(s.store, s.owner, NOBODY, 1), is("product_not_found"));
  await assert.rejects(getProductCatalogLink(s.store, s.owner, NOBODY), is("product_not_found"));
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, NOBODY, 2), is("entry_not_found"));
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, other, 1), is("conflict")); // the product is at version 2 now
  await assert.rejects(unlinkProductFromCatalogEntry(s.store, s.owner, productId, 1), is("conflict"));
  assert.deepEqual(s.dataChanged(dump, s.dump()), []);
  assert.equal((await getProductCatalogLink(s.store, s.owner, productId)).catalogEntryId, entryId);
});

test("another pharmacy's product cannot be linked, read or unlinked, and the catalog is shared without leaking products", async () => {
  const s = await setup();
  const mine = await s.product();
  const entryId = await s.entry();
  const pid = await s.real.createPharmacy({ name: "صيدلية أخرى", currency_code: "YER" });
  await s.real.installAccessControl(pid, DEFAULT_ACCESS_CATALOG);
  const theirs = await s.real.transaction({ pharmacyId: pid, system: true }, (tx) =>
    tx.insert("products", { sku: "X1", name: "منتج الجار", base_unit: "u", purchase_price: 7, selling_price: 10 }));
  const before = s.dump();
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, theirs, entryId, 1), is("product_not_found"));
  await assert.rejects(unlinkProductFromCatalogEntry(s.store, s.owner, theirs, 1), is("product_not_found"));
  await assert.rejects(getProductCatalogLink(s.store, s.owner, theirs), is("product_not_found"));
  assert.deepEqual(s.dataChanged(before, s.dump()), []);
  assert.equal(s.raw("products", theirs)["catalog_entry_id"], null);
  assert.deepEqual(await linkProductToCatalogEntry(s.store, s.owner, mine, entryId, 1), { changed: true });
});

test("only people with products.manage can link or unlink; reading needs products.view", async () => {
  const s = await setup();
  const productId = await s.product();
  const entryId = await s.entry();
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  const spare = await s.entry();
  const denied = [{ pharmacyId: s.pharmacyId, userId: NOBODY }];
  for (const role of [ROLE_NAMES.cashier, ROLE_NAMES.pharmacist, ROLE_NAMES.accountant]) denied.push(await s.userWithRole(`u-${role}`, role));
  const dump = s.dump();
  for (const who of denied) {
    await assert.rejects(linkProductToCatalogEntry(s.store, who, productId, spare, 2), is("forbidden"));
    await assert.rejects(unlinkProductFromCatalogEntry(s.store, who, productId, 2), is("forbidden"));
  }
  assert.deepEqual(s.dataChanged(dump, s.dump()), []);
  await assert.rejects(getProductCatalogLink(s.store, denied[0]!, productId), is("forbidden"));
  for (const role of [ROLE_NAMES.cashier, ROLE_NAMES.pharmacist, ROLE_NAMES.accountant]) {
    assert.equal((await getProductCatalogLink(s.store, await s.userWithRole(`r-${role}`, role), productId)).linked, true, role);
  }
  // the store keeper manages products and has no drugs.manage: linking needs no right to change the catalog
  const keeper = await s.userWithRole("keeper", ROLE_NAMES.storekeeper);
  assert.deepEqual(await linkProductToCatalogEntry(s.store, keeper, productId, spare, 2), { changed: true });
  const boss = await s.userWithRole("boss", ROLE_NAMES.manager);
  assert.deepEqual(await unlinkProductFromCatalogEntry(s.store, boss, productId, 3), { changed: true });
});

test("every change is a signed audit event with field NAMES only, and the chain stays valid", async () => {
  const s = await setup();
  const productId = await s.product({ name: "SeCrEt Product Name" });
  const entryId = await s.entry("SeCrEt Brand");
  const other = await s.entry("Other Brand");
  db_setCustom(s, productId, 1);
  await linkProductToCatalogEntry(s.store, s.owner, productId, entryId, 1);
  await linkProductToCatalogEntry(s.store, s.owner, productId, other, 2);
  await unlinkProductFromCatalogEntry(s.store, s.owner, productId, 3);
  await linkProductToCatalogEntry(s.store, s.owner, productId, other, 4); // changes only the link, is_custom is already 0
  await linkProductToCatalogEntry(s.store, s.owner, productId, other, 5); // no change: no event
  const log = s.audits();
  assert.deepEqual(log.map((a) => [a.action, a.entity_type, a.entity_id, a.outcome, JSON.parse(a.metadata!).fields]), [
    ["product.link_catalog", "product", productId, "success", "catalog_entry_id,is_custom"],
    ["product.link_catalog", "product", productId, "success", "catalog_entry_id"],
    ["product.unlink_catalog", "product", productId, "success", "catalog_entry_id"],
    ["product.link_catalog", "product", productId, "success", "catalog_entry_id"],
  ]);
  const text = JSON.stringify(log);
  assert.ok(!text.includes("SeCrEt") && !text.includes(entryId) && !text.includes(other));
  assert.deepEqual((await s.real.verifyAuditChain({ pharmacyId: s.pharmacyId, system: true })).issues, []);
});

test("a refused link changes no data, writes no success event, and the refusal itself is recorded", async () => {
  const s = await setup();
  const productId = await s.product();
  const stale = await s.entry();
  await setDrugEntryStatus(s.store, s.owner, stale, "inactive", 1);
  const events = s.audits().length;
  const dump = s.dump();
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, stale, 1), is("entry_inactive"));
  await assert.rejects(linkProductToCatalogEntry(s.store, s.owner, productId, NOBODY, 1), is("entry_not_found"));
  assert.equal(s.audits().length, events);
  assert.deepEqual(s.dataChanged(dump, s.dump()), []);
  const refused = s.db.prepare("SELECT outcome FROM audit_events WHERE action = 'product.link_catalog' AND outcome <> 'success'").all();
  assert.equal(refused.length, 2);
  assert.deepEqual((await s.real.verifyAuditChain({ pharmacyId: s.pharmacyId, system: true })).issues, []);
});
