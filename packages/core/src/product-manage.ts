// Task 4.5. Add and edit a product. Units and barcodes are task 4.6; stock and batches are never touched here.
// Rules: the permission is checked inside the transaction (`products.manage`); the purchase price can only be read or written with
// `products.view_cost` (a person without it never sees it and can never overwrite it); a product is never deleted, only made inactive;
// an edit made on a stale copy is refused (`conflict`) instead of silently overwriting; every change writes a signed audit event
// with the NAMES of the changed fields only, never their values. Money is an integer in the smallest unit of the pharmacy currency.

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  can(permission: string): boolean;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface ProductManageStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const PRODUCT_NAME_MAX = 120;
export const PRODUCT_SKU_MAX = 40;
export const PRODUCT_UNIT_MAX = 30;
export const PRODUCT_MONEY_MAX = 1_000_000_000_000;
export const PRODUCT_STOCK_MAX = 1_000_000_000;

export type ProductStatus = "active" | "inactive";
export type ProductManageErrorCode =
  | "name_invalid" | "sku_invalid" | "sku_taken" | "unit_invalid" | "category_invalid"
  | "price_invalid" | "cost_invalid" | "min_stock_invalid" | "max_stock_invalid" | "status_invalid"
  | "not_found" | "conflict" | "forbidden" | "failed";

export class ProductManageError extends Error {
  readonly code: ProductManageErrorCode;
  constructor(code: ProductManageErrorCode) {
    super(`product error: ${code}`); // never include typed values
    this.name = "ProductManageError";
    this.code = code;
  }
}

export interface NewProduct {
  name: string;
  /** Letters, digits, dot, dash, underscore, slash. Stored in capital letters, so two codes that differ only in case are the same code. */
  sku: string;
  baseUnit: string;
  categoryId: string | null;
  sellingPrice: number;
  /** Needs `products.view_cost`. Left out: 0. */
  purchasePrice?: number | undefined;
  minStock: number;
  maxStock: number | null;
}

export interface ProductChanges {
  name?: string | undefined;
  sku?: string | undefined;
  baseUnit?: string | undefined;
  categoryId?: string | null | undefined;
  sellingPrice?: number | undefined;
  /** Needs `products.view_cost`. Left out: the purchase price is not touched. */
  purchasePrice?: number | undefined;
  minStock?: number | undefined;
  maxStock?: number | null | undefined;
  status?: ProductStatus | undefined;
  /** The `version` the person saw. If the product changed since, nothing is saved (`conflict`). */
  expectedVersion?: number | undefined;
}

export interface ProductDetail {
  id: string;
  name: string;
  sku: string;
  baseUnit: string;
  categoryId: string | null;
  sellingPrice: number;
  /** null when the reader lacks `products.view_cost` (then `costVisible` is false). */
  purchasePrice: number | null;
  costVisible: boolean;
  minStock: number;
  maxStock: number | null;
  status: ProductStatus;
  version: number;
}

const fail = (code: ProductManageErrorCode): ProductManageError => new ProductManageError(code);

function cleanText(value: unknown, max: number, code: ProductManageErrorCode): string {
  if (typeof value !== "string") throw fail(code);
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const length = [...text].length;
  if (length < 1 || length > max || /[\p{Cc}\p{Cf}]/u.test(text)) throw fail(code);
  return text;
}

function cleanSku(value: unknown): string {
  if (typeof value !== "string") throw fail("sku_invalid");
  const sku = value.normalize("NFKC").trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9._/-]*$/.test(sku) || sku.length > PRODUCT_SKU_MAX) throw fail("sku_invalid");
  return sku;
}

function wholeNumber(value: unknown, max: number, code: ProductManageErrorCode): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > max) throw fail(code);
  return value;
}

function cleanMax(value: unknown, min: number): number | null {
  if (value === null) return null;
  const max = wholeNumber(value, PRODUCT_STOCK_MAX, "max_stock_invalid");
  if (max < min) throw fail("max_stock_invalid");
  return max;
}

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(store: ProductManageStore, scope: Scope, action: string, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: ProductManageError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("products.manage");
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof ProductManageError) reason = error;
        throw error;
      }
    }, { action, entityType: "product" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "unique" ? "sku_taken" : code === "foreign_key" ? "category_invalid" : code === "conflict" ? "conflict"
      : code === "not_found" ? "not_found" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/** A category must exist in this pharmacy and be active to be given to a product. */
async function checkCategory(tx: Reader, categoryId: string): Promise<void> {
  const category = await tx.get("categories", categoryId);
  if (category === undefined || category["status"] !== "active") throw fail("category_invalid");
}

export async function createProduct(store: ProductManageStore, scope: Scope, input: NewProduct): Promise<{ productId: string }> {
  const name = cleanText(input.name, PRODUCT_NAME_MAX, "name_invalid");
  const sku = cleanSku(input.sku);
  const baseUnit = cleanText(input.baseUnit, PRODUCT_UNIT_MAX, "unit_invalid");
  const sellingPrice = wholeNumber(input.sellingPrice, PRODUCT_MONEY_MAX, "price_invalid");
  const purchasePrice = input.purchasePrice === undefined ? undefined : wholeNumber(input.purchasePrice, PRODUCT_MONEY_MAX, "cost_invalid");
  const minStock = wholeNumber(input.minStock, PRODUCT_STOCK_MAX, "min_stock_invalid");
  const maxStock = cleanMax(input.maxStock, minStock);
  return write(store, scope, "product.create", async (tx) => {
    if (purchasePrice !== undefined) tx.require("products.view_cost");
    if (input.categoryId !== null) await checkCategory(tx, input.categoryId);
    const values: Row = {
      name, sku, base_unit: baseUnit, category_id: input.categoryId, selling_price: sellingPrice,
      min_stock: minStock, max_stock: maxStock, status: "active",
    };
    if (purchasePrice !== undefined) values["purchase_price"] = purchasePrice;
    const productId = await tx.insert("products", values);
    await tx.audit({ action: "product.create", entityType: "product", entityId: productId });
    return { productId };
  });
}

/** Saves only what differs. Returns false if nothing differed. */
export async function updateProduct(store: ProductManageStore, scope: Scope, productId: string, changes: ProductChanges): Promise<{ changed: boolean }> {
  const name = changes.name === undefined ? undefined : cleanText(changes.name, PRODUCT_NAME_MAX, "name_invalid");
  const sku = changes.sku === undefined ? undefined : cleanSku(changes.sku);
  const baseUnit = changes.baseUnit === undefined ? undefined : cleanText(changes.baseUnit, PRODUCT_UNIT_MAX, "unit_invalid");
  const sellingPrice = changes.sellingPrice === undefined ? undefined : wholeNumber(changes.sellingPrice, PRODUCT_MONEY_MAX, "price_invalid");
  const purchasePrice = changes.purchasePrice === undefined ? undefined : wholeNumber(changes.purchasePrice, PRODUCT_MONEY_MAX, "cost_invalid");
  const minStock = changes.minStock === undefined ? undefined : wholeNumber(changes.minStock, PRODUCT_STOCK_MAX, "min_stock_invalid");
  if (changes.status !== undefined && changes.status !== "active" && changes.status !== "inactive") throw fail("status_invalid");
  if (changes.maxStock !== undefined && changes.maxStock !== null) wholeNumber(changes.maxStock, PRODUCT_STOCK_MAX, "max_stock_invalid");
  if (changes.expectedVersion !== undefined && !Number.isSafeInteger(changes.expectedVersion)) throw fail("conflict");
  return write(store, scope, "product.update", async (tx) => {
    if (purchasePrice !== undefined) tx.require("products.view_cost");
    const current = await tx.get("products", productId);
    if (current === undefined) throw fail("not_found");
    const patch: Row = {};
    const set = (column: string, value: string | number | null) => { if (current[column] !== value) patch[column] = value; };
    if (name !== undefined) set("name", name);
    if (sku !== undefined) set("sku", sku);
    if (baseUnit !== undefined) set("base_unit", baseUnit);
    if (sellingPrice !== undefined) set("selling_price", sellingPrice);
    if (purchasePrice !== undefined) set("purchase_price", purchasePrice);
    if (changes.status !== undefined) set("status", changes.status);
    if (changes.categoryId !== undefined && changes.categoryId !== current["category_id"]) {
      if (changes.categoryId !== null) await checkCategory(tx, changes.categoryId);
      patch["category_id"] = changes.categoryId;
    }
    const min = minStock ?? Number(current["min_stock"]);
    const max = cleanMax(changes.maxStock === undefined ? (current["max_stock"] === null ? null : Number(current["max_stock"])) : changes.maxStock, min);
    if (minStock !== undefined) set("min_stock", minStock);
    if (changes.maxStock !== undefined) set("max_stock", max);
    const fields = Object.keys(patch);
    if (fields.length === 0) return { changed: false };
    await tx.update("products", productId, patch, changes.expectedVersion);
    await tx.audit({ action: "product.update", entityType: "product", entityId: productId, metadata: { fields: fields.join(",") } });
    return { changed: true };
  });
}

/** One product for the edit form. The purchase price is only returned to a reader with `products.view_cost`. */
export async function getProductForEdit(store: ProductManageStore, scope: Scope, productId: string): Promise<ProductDetail> {
  try {
    return await store.read(scope, async (r) => {
      const p = await r.get("products", productId);
      if (p === undefined) throw fail("not_found");
      const costVisible = r.can("products.view_cost");
      return {
        id: String(p["id"]),
        name: String(p["name"]),
        sku: String(p["sku"]),
        baseUnit: String(p["base_unit"]),
        categoryId: p["category_id"] === null ? null : String(p["category_id"]),
        sellingPrice: Number(p["selling_price"]),
        purchasePrice: costVisible ? Number(p["purchase_price"]) : null,
        costVisible,
        minStock: Number(p["min_stock"]),
        maxStock: p["max_stock"] === null ? null : Number(p["max_stock"]),
        status: p["status"] === "inactive" ? "inactive" : "active",
        version: Number(p["row_version"]),
      };
    });
  } catch (error) {
    if (error instanceof ProductManageError) throw error;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "forbidden" ? "forbidden" : "failed");
  }
}
