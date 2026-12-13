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
