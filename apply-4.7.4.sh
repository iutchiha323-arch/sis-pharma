#!/usr/bin/env bash
# Task 4.7.4: link a product to a medicine catalog entry (core only, no screen). Safe to run twice.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
[ -f packages/core/src/drug-catalog-manage.ts ] || { echo "ERROR: 4.7.3 not found. Finish and commit 4.7.3 first."; exit 1; }
[ -f packages/core/src/product-manage.ts ] || { echo "ERROR: product-manage.ts not found (task 4.5). Are you in the repo root?"; exit 1; }
[ -f packages/db/schema/0005_catalog_columns.sql ] || { echo "ERROR: 0005 not found. Finish 4.7.1 first."; exit 1; }

cat > packages/core/src/product-catalog-link.ts <<'EOF'
// Task 4.7.4. Link a pharmacy product to an entry of the global medicine catalog, and unlink it. Pure core: no screen (that is 4.7.5).
// Rules:
//  - the permission `products.manage` is checked inside the transaction (the catalog is only READ, never written, from here);
//  - a link sets `catalog_entry_id` and `is_custom = 0`; an unlink sets `catalog_entry_id` to empty and leaves everything else alone;
//  - the product keeps its own name, code, prices, units, stock limits and category: nothing is copied from the entry, nothing is filled in;
//  - the catalog stays separate from stock: this module writes ONLY the `products` table (never the catalog, batches, balances or movements);
//  - an entry that is inactive cannot be linked to (an existing link to it stays, and can be removed);
//  - a change must quote the product version the person saw; if the product changed since, nothing is saved (`conflict`);
//  - the same link twice changes nothing: no new version, no audit event;
//  - every change writes a signed audit event with the NAMES of the changed fields only, never ids or values.

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
}
interface Writer extends Reader {
  require(permission: string): void;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface ProductCatalogLinkStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export type ProductCatalogLinkErrorCode =
  | "id_invalid" | "version_invalid" | "product_not_found" | "entry_not_found" | "entry_inactive"
  | "conflict" | "forbidden" | "failed";

export class ProductCatalogLinkError extends Error {
  readonly code: ProductCatalogLinkErrorCode;
  constructor(code: ProductCatalogLinkErrorCode) {
    super(`product catalog link error: ${code}`); // never include ids or names
    this.name = "ProductCatalogLinkError";
    this.code = code;
  }
}

/** What a product says about its catalog link (for the screens of 4.7.5). Read only. */
export interface ProductCatalogLink {
  productId: string;
  /** The version a later link or unlink must quote. */
  productVersion: number;
  linked: boolean;
  catalogEntryId: string | null;
  isCustom: boolean;
  /** A short view of the linked entry, or null when there is no link. Never includes anything the pharmacy typed. */
  entry: { id: string; brandName: string; source: string; status: "active" | "inactive" } | null;
}

const fail = (code: ProductCatalogLinkErrorCode): ProductCatalogLinkError => new ProductCatalogLinkError(code);
const isId = (value: unknown): value is string => typeof value === "string" && value.length === 36;
const isVersion = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 1;

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(store: ProductCatalogLinkStore, scope: Scope, action: string, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: ProductCatalogLinkError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("products.manage");
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof ProductCatalogLinkError) reason = error;
        throw error;
      }
    }, { action, entityType: "product" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "conflict" ? "conflict" : code === "not_found" ? "product_not_found" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/**
 * Links a product to a catalog entry (sets `catalog_entry_id` and `is_custom = 0`). A product already linked to another entry is moved.
 * Returns `changed: false` (and writes nothing) if the product is already linked to this entry.
 */
export async function linkProductToCatalogEntry(
  store: ProductCatalogLinkStore, scope: Scope, productId: string, entryId: string, expectedVersion: number,
): Promise<{ changed: boolean }> {
  if (!isId(productId) || !isId(entryId)) throw fail("id_invalid");
  if (!isVersion(expectedVersion)) throw fail("version_invalid");
  return write(store, scope, "product.link_catalog", async (tx) => {
    const product = await tx.get("products", productId);
    if (product === undefined) throw fail("product_not_found");
    const entry = await tx.get("medicine_catalog_entries", entryId);
    if (entry === undefined) throw fail("entry_not_found");
    const sameLink = product["catalog_entry_id"] === entryId;
    if (sameLink && product["is_custom"] === 0) return { changed: false };
    if (!sameLink && entry["status"] === "inactive") throw fail("entry_inactive");
    const patch: Row = {};
    if (!sameLink) patch["catalog_entry_id"] = entryId;
    if (product["is_custom"] !== 0) patch["is_custom"] = 0;
    await tx.update("products", productId, patch, expectedVersion);
    await tx.audit({ action: "product.link_catalog", entityType: "product", entityId: productId, metadata: { fields: Object.keys(patch).join(",") } });
    return { changed: true };
  });
}

/** Removes the link (sets `catalog_entry_id` to empty). The product and its stock are untouched. `changed: false` if it was not linked. */
export async function unlinkProductFromCatalogEntry(
  store: ProductCatalogLinkStore, scope: Scope, productId: string, expectedVersion: number,
): Promise<{ changed: boolean }> {
  if (!isId(productId)) throw fail("id_invalid");
  if (!isVersion(expectedVersion)) throw fail("version_invalid");
  return write(store, scope, "product.unlink_catalog", async (tx) => {
    const product = await tx.get("products", productId);
    if (product === undefined) throw fail("product_not_found");
    if (product["catalog_entry_id"] === null) return { changed: false };
    await tx.update("products", productId, { catalog_entry_id: null }, expectedVersion);
    await tx.audit({ action: "product.unlink_catalog", entityType: "product", entityId: productId, metadata: { fields: "catalog_entry_id" } });
    return { changed: true };
  });
}

/** The catalog link of one product, with a short view of the entry. Needs the right to read products (checked by the storage layer). */
export async function getProductCatalogLink(store: ProductCatalogLinkStore, scope: Scope, productId: string): Promise<ProductCatalogLink> {
  if (!isId(productId)) throw fail("id_invalid");
  let found: ProductCatalogLink | null;
  try {
    // The storage layer turns everything thrown inside `read` into its own error, so "no such product" is returned, not thrown, here.
    found = await store.read(scope, async (r): Promise<ProductCatalogLink | null> => {
      const p = await r.get("products", productId);
      if (p === undefined) return null;
      const entryId = p["catalog_entry_id"] === null ? null : String(p["catalog_entry_id"]);
      const e = entryId === null ? undefined : await r.get("medicine_catalog_entries", entryId);
      return {
        productId: String(p["id"]),
        productVersion: Number(p["row_version"]),
        linked: entryId !== null,
        catalogEntryId: entryId,
        isCustom: p["is_custom"] !== 0,
        entry: e === undefined ? null : {
          id: String(e["id"]), brandName: String(e["brand_name"]), source: String(e["source"]),
          status: e["status"] === "inactive" ? "inactive" : "active",
        },
      };
    });
  } catch (error) {
    throw fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
  if (found === null) throw fail("product_not_found");
  return found;
}
EOF

grep -q 'product-catalog-link.ts' packages/core/src/index.ts || echo 'export * from "./product-catalog-link.ts";' >> packages/core/src/index.ts

cat > packages/db/test/product-catalog-link.test.ts <<'EOF'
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
EOF

LOG_DIR="${TMPDIR:-/tmp}"
NEW_LOG="$LOG_DIR/product-catalog-link-test.log"
ALL_LOG="$LOG_DIR/db-test.log"
TSC_LOG="$LOG_DIR/typecheck-4.7.4.log"
OK_NEW="NO"; OK_ALL="NO"; OK_TSC="NO"

echo "== 1/3 new tests (product-catalog-link)"
( cd packages/db && timeout 150 node --experimental-strip-types --test test/product-catalog-link.test.ts > "$NEW_LOG" 2>&1 ) && NEW_EXIT=0 || NEW_EXIT=$?
echo "exit: $NEW_EXIT"; grep -E "^# (tests|pass|fail) " "$NEW_LOG" | tail -n 3 || true
[ "$NEW_EXIT" -eq 0 ] && OK_NEW="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$NEW_LOG" | head -n 10 || true; echo "(details: $NEW_LOG)"; }

echo "== 2/3 all @sis/db tests (log: $ALL_LOG)"
( cd packages/db && timeout 280 node --experimental-strip-types --test test/*.test.mjs test/*.test.ts > "$ALL_LOG" 2>&1 ) && ALL_EXIT=0 || ALL_EXIT=$?
echo "exit: $ALL_EXIT"; grep -E "^# (tests|pass|fail) " "$ALL_LOG" | tail -n 3 || true
[ "$ALL_EXIT" -eq 0 ] && OK_ALL="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$ALL_LOG" | head -n 10 || true; echo "(details: $ALL_LOG)"; }

echo "== 3/3 typecheck"
if [ -d node_modules ]; then
  ( timeout 250 pnpm --filter @sis/core typecheck > "$TSC_LOG" 2>&1 ) && OK_TSC="YES" || { echo "typecheck FAILED. First lines:"; head -n 15 "$TSC_LOG" || true; echo "(details: $TSC_LOG)"; }
  [ "$OK_TSC" = "YES" ] && echo "typecheck OK"
else
  OK_TSC="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then 'pnpm typecheck'."
fi

echo
echo "RESULT 4.7.4: new tests=$OK_NEW | all db tests=$OK_ALL | typecheck=$OK_TSC"
if [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_TSC" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.7.4: link a product to a medicine catalog entry (core)"'
elif [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_TSC" = "SKIPPED" ]; then
  echo "Tests passed. Run: pnpm install && pnpm typecheck. If it passes, save with:"
  echo '  git add -A && git commit -m "4.7.4: link a product to a medicine catalog entry (core)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files) into the chat."
fi
