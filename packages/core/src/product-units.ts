// Task 4.6. Units and barcodes of a product. Stock, batches and prices of the product itself are never touched here.
// Rules: `products.manage` is checked inside the transaction; a unit or a barcode is never deleted, only made inactive;
// a unit is a LARGER pack of the product's base unit (a box of 10 strips): its factor is a whole number of base units, 2 or more,
// and its name differs from the base unit and from the other units of the product; the factor cannot change while the unit has
// an active barcode (a scanner would then mean another quantity); making a unit inactive makes its barcodes inactive in the same
// transaction; an active barcode belongs to ONE product (and one unit) in the pharmacy; a barcode's text never changes (add a new
// one, deactivate the old); an edit made on a stale copy is refused (`conflict`); every change writes a signed audit event
// with field NAMES and counts only, never a barcode, a name or a price. Money is an integer in the smallest unit of the currency.

import { foldForSearch } from "./products.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: {
    where?: Record<string, string | number | null>;
    orderBy?: readonly { column: string; desc?: boolean }[];
    limit?: number;
    offset?: number;
  }): Promise<Row[]>;
  can(permission: string): boolean;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface ProductUnitStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const UNIT_NAME_MAX = 30;
export const UNIT_FACTOR_MIN = 2;
export const UNIT_FACTOR_MAX = 1_000_000;
export const UNIT_MONEY_MAX = 1_000_000_000_000;
export const BARCODE_MIN = 3;
export const BARCODE_MAX = 64;

type ProductStatus = "active" | "inactive";
export type ProductUnitErrorCode =
  | "unit_name_invalid" | "unit_name_taken" | "factor_invalid" | "factor_locked" | "price_invalid" | "status_invalid"
  | "barcode_invalid" | "barcode_checksum" | "barcode_taken"
  | "product_not_found" | "product_inactive" | "unit_not_found" | "unit_inactive" | "barcode_not_found"
  | "conflict" | "forbidden" | "failed";

export class ProductUnitError extends Error {
  readonly code: ProductUnitErrorCode;
  constructor(code: ProductUnitErrorCode) {
    super(`product unit error: ${code}`); // never include typed values
    this.name = "ProductUnitError";
    this.code = code;
  }
}
const fail = (code: ProductUnitErrorCode): ProductUnitError => new ProductUnitError(code);

// ---------------------------------------------------------------- barcode text (pure)

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;

/** GS1 check digit of an all-digit code of 8, 12, 13 or 14 digits (EAN-8, UPC-A, EAN-13, GTIN-14). */
export function hasValidGs1CheckDigit(digits: string): boolean {
  if (!/^\d+$/.test(digits) || ![8, 12, 13, 14].includes(digits.length)) return false;
  let sum = 0;
  for (let i = digits.length - 2, weight = 3; i >= 0; i--, weight = weight === 3 ? 1 : 3) sum += Number(digits[i]) * weight;
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

export type BarcodeCheck = { readonly ok: true; readonly barcode: string } | { readonly ok: false; readonly code: "barcode_invalid" | "barcode_checksum" };

/**
 * What is typed or scanned becomes the stored text: Arabic and Persian digits become 0-9, all spaces and line ends go,
 * letters become capitals. Then: 3 to 64 characters of letters, digits and . - _ / + % $ . An all-digit code of 8, 12, 13 or 14 digits
 * must have a correct GS1 check digit (a wrong one is a typing or reading mistake); other codes (a pharmacy's own labels) are not checked.
 */
export function checkBarcode(value: unknown): BarcodeCheck {
  if (typeof value !== "string") return { ok: false, code: "barcode_invalid" };
  const text = value.normalize("NFKC").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/\s+/gu, "").toUpperCase();
  if (text.length < BARCODE_MIN || text.length > BARCODE_MAX || !/^[A-Z0-9][A-Z0-9._/+%$-]*$/.test(text)) return { ok: false, code: "barcode_invalid" };
  if (/^\d+$/.test(text) && [8, 12, 13, 14].includes(text.length) && !hasValidGs1CheckDigit(text)) return { ok: false, code: "barcode_checksum" };
  return { ok: true, barcode: text };
}

/** Same cleaning without the check digit: for LOOKING UP a scanned code (a damaged read is "not found", never an error). */
function lookupText(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const checked = checkBarcode(value);
  if (checked.ok) return checked.barcode;
  if (checked.code === "barcode_invalid") return undefined;
  return value.normalize("NFKC").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0)).replace(/\s+/gu, "").toUpperCase();
}

// ---------------------------------------------------------------- shapes

export interface NewProductUnit {
  /** A larger pack, e.g. "كرتونة". Not the base unit's name, not another unit's name of the same product. */
  name: string;
  /** How many base units are in it: a whole number from 2. */
  factor: number;
  /** Price of ONE such pack. */
  sellingPrice: number;
}

export interface ProductUnitChanges {
  name?: string | undefined;
  factor?: number | undefined;
  sellingPrice?: number | undefined;
  status?: ProductStatus | undefined;
  /** The `version` the person saw. If the unit changed since, nothing is saved (`conflict`). */
  expectedVersion?: number | undefined;
}

export interface ProductUnit {
  id: string;
  productId: string;
  name: string;
  factor: number;
  sellingPrice: number;
  status: ProductStatus;
  /** The time of the last change; give it back as `expectedVersion`. */
  version: number;
}

export interface ProductBarcode {
  id: string;
  productId: string;
  /** null: the barcode is of the base unit. */
  unitId: string | null;
  barcode: string;
  status: ProductStatus;
  version: number;
}

export interface ProductPackaging {
  productId: string;
  productName: string;
  productStatus: ProductStatus;
  baseUnit: string;
  baseSellingPrice: number;
  /** By factor, smallest first. Includes inactive ones. */
  units: ProductUnit[];
  /** Includes inactive ones. */
  barcodes: ProductBarcode[];
}

/** What a scanned code means. The purchase price is never part of it. */
export interface BarcodeMatch {
  barcodeId: string;
  productId: string;
  sku: string;
  productName: string;
  productStatus: ProductStatus;
  /** null: the base unit. */
  unit: { id: string; name: string; factor: number } | null;
  /** Base units in one scanned pack (1 for the base unit). */
  factor: number;
  /** Price of ONE scanned pack: the unit's price, or the product's price for the base unit. */
  sellingPrice: number;
}

// ---------------------------------------------------------------- helpers

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw fail("unit_name_invalid");
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const length = [...text].length;
  if (length < 1 || length > UNIT_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(text)) throw fail("unit_name_invalid");
  return text;
}
function cleanFactor(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < UNIT_FACTOR_MIN || value > UNIT_FACTOR_MAX) throw fail("factor_invalid");
  return value;
}
function cleanPrice(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > UNIT_MONEY_MAX) throw fail("price_invalid");
  return value;
}
function cleanStatus(value: unknown): ProductStatus {
  if (value !== "active" && value !== "inactive") throw fail("status_invalid");
  return value;
}
function cleanVersion(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw fail("conflict");
  return value;
}
const statusOf = (row: Row): ProductStatus => (row["status"] === "inactive" ? "inactive" : "active");
const unitOf = (row: Row): ProductUnit => ({
  id: String(row["id"]), productId: String(row["product_id"]), name: String(row["name"]), factor: Number(row["factor"]),
  sellingPrice: Number(row["selling_price"]), status: statusOf(row), version: Number(row["updated_at"]),
});
const barcodeOf = (row: Row): ProductBarcode => ({
  id: String(row["id"]), productId: String(row["product_id"]), unitId: row["product_unit_id"] === null ? null : String(row["product_unit_id"]),
  barcode: String(row["barcode"]), status: statusOf(row), version: Number(row["updated_at"]),
});

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(
  store: ProductUnitStore, scope: Scope, operation: { action: string; entityType: string }, uniqueCode: ProductUnitErrorCode,
  work: (tx: Writer) => Promise<T>,
): Promise<T> {
  let reason: ProductUnitError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("products.manage");
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof ProductUnitError) reason = error;
        throw error;
      }
    }, operation);
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "unique" ? uniqueCode : code === "conflict" ? "conflict" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/** Like `write`: the storage layer may wrap what is thrown inside the work, so our own reason is kept here. */
async function readOnly<T>(store: ProductUnitStore, scope: Scope, work: (r: Reader) => Promise<T>): Promise<T> {
  let reason: ProductUnitError | undefined;
  try {
    return await store.read(scope, async (r) => {
      try {
        return await work(r);
      } catch (error) {
        if (error instanceof ProductUnitError) reason = error;
        throw error;
      }
    });
  } catch (error) {
    if (reason) throw reason;
    throw fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}

const LIMIT = 1000;

async function activeProduct(tx: Reader, productId: string): Promise<Row> {
  const product = await tx.get("products", productId);
  if (product === undefined) throw fail("product_not_found");
  if (product["status"] !== "active") throw fail("product_inactive");
  return product;
}

/** A name is taken if the base unit or any other unit of the product (also an inactive one) has it, ignoring case and the usual Arabic spellings. */
async function checkNameFree(tx: Reader, product: Row, name: string, exceptUnitId: string | null): Promise<void> {
  const wanted = foldForSearch(name);
  if (wanted === foldForSearch(String(product["base_unit"]))) throw fail("unit_name_taken");
  const siblings = await tx.list("product_units", { where: { product_id: String(product["id"]) }, limit: LIMIT });
  if (siblings.some((u) => String(u["id"]) !== exceptUnitId && foldForSearch(String(u["name"])) === wanted)) throw fail("unit_name_taken");
}

async function activeBarcodeHolder(tx: Reader, barcode: string): Promise<Row | undefined> {
  return (await tx.list("product_barcodes", { where: { barcode, status: "active" }, limit: 1 }))[0];
}

// ---------------------------------------------------------------- units

export async function addProductUnit(store: ProductUnitStore, scope: Scope, productId: string, input: NewProductUnit): Promise<{ unitId: string }> {
  const name = cleanName(input.name);
  const factor = cleanFactor(input.factor);
  const sellingPrice = cleanPrice(input.sellingPrice);
  return write(store, scope, { action: "product_unit.add", entityType: "product_unit" }, "unit_name_taken", async (tx) => {
    const product = await activeProduct(tx, productId);
    await checkNameFree(tx, product, name, null);
    const unitId = await tx.insert("product_units", { product_id: productId, name, factor, selling_price: sellingPrice, status: "active" });
    await tx.audit({ action: "product_unit.add", entityType: "product_unit", entityId: unitId });
    return { unitId };
  });
}

/** Saves only what differs. Returns false if nothing differed. Making a unit inactive also makes its active barcodes inactive. */
export async function updateProductUnit(store: ProductUnitStore, scope: Scope, unitId: string, changes: ProductUnitChanges): Promise<{ changed: boolean }> {
  const name = changes.name === undefined ? undefined : cleanName(changes.name);
  const factor = changes.factor === undefined ? undefined : cleanFactor(changes.factor);
  const sellingPrice = changes.sellingPrice === undefined ? undefined : cleanPrice(changes.sellingPrice);
  const status = changes.status === undefined ? undefined : cleanStatus(changes.status);
  const expected = cleanVersion(changes.expectedVersion);
  return write(store, scope, { action: "product_unit.update", entityType: "product_unit" }, "unit_name_taken", async (tx) => {
    const current = await tx.get("product_units", unitId);
    if (current === undefined) throw fail("unit_not_found");
    if (expected !== undefined && Number(current["updated_at"]) !== expected) throw fail("conflict");
    const patch: Row = {};
    const set = (column: string, value: string | number) => { if (current[column] !== value) patch[column] = value; };
    if (name !== undefined && name !== current["name"]) {
      const product = await tx.get("products", String(current["product_id"]));
      if (product === undefined) throw fail("product_not_found");
      await checkNameFree(tx, product, name, unitId);
      patch["name"] = name;
    }
    if (factor !== undefined && factor !== current["factor"]) {
      const scanned = await tx.list("product_barcodes", { where: { product_unit_id: unitId, status: "active" }, limit: 1 });
      if (scanned.length > 0) throw fail("factor_locked");
      patch["factor"] = factor;
    }
    if (sellingPrice !== undefined) set("selling_price", sellingPrice);
    if (status !== undefined) set("status", status);
    const fields = Object.keys(patch);
    if (fields.length === 0) return { changed: false };
    let closed = 0;
    if (patch["status"] === "inactive") {
      for (const b of await tx.list("product_barcodes", { where: { product_unit_id: unitId, status: "active" }, limit: LIMIT })) {
        await tx.update("product_barcodes", String(b["id"]), { status: "inactive" });
        closed += 1;
      }
    }
    await tx.update("product_units", unitId, patch);
    await tx.audit({
      action: "product_unit.update", entityType: "product_unit", entityId: unitId,
      metadata: { fields: fields.join(","), ...(closed > 0 ? { barcodes_deactivated: String(closed) } : {}) },
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- barcodes

/** `unitId: null` = the barcode of the base unit. The product and the unit must be active. */
export async function addProductBarcode(
  store: ProductUnitStore, scope: Scope, productId: string, input: { barcode: string; unitId: string | null },
): Promise<{ barcodeId: string }> {
  const checked = checkBarcode(input.barcode);
  if (!checked.ok) throw fail(checked.code);
  if (input.unitId !== null && typeof input.unitId !== "string") throw fail("unit_not_found");
  return write(store, scope, { action: "product_barcode.add", entityType: "product_barcode" }, "barcode_taken", async (tx) => {
    await activeProduct(tx, productId);
    if (input.unitId !== null) {
      const unit = await tx.get("product_units", input.unitId);
      if (unit === undefined || unit["product_id"] !== productId) throw fail("unit_not_found");
      if (unit["status"] !== "active") throw fail("unit_inactive");
    }
    if (await activeBarcodeHolder(tx, checked.barcode) !== undefined) throw fail("barcode_taken");
    const barcodeId = await tx.insert("product_barcodes", {
      product_id: productId, product_unit_id: input.unitId, barcode: checked.barcode, status: "active",
    });
    await tx.audit({ action: "product_barcode.add", entityType: "product_barcode", entityId: barcodeId });
    return { barcodeId };
  });
}

/** Deactivate or reactivate a barcode. Reactivating needs the code to be free, the product active and (if any) the unit active. */
export async function setProductBarcodeStatus(
  store: ProductUnitStore, scope: Scope, barcodeId: string, status: ProductStatus, expectedVersion?: number,
): Promise<{ changed: boolean }> {
  const target = cleanStatus(status);
  const expected = cleanVersion(expectedVersion);
  return write(store, scope, { action: "product_barcode.status", entityType: "product_barcode" }, "barcode_taken", async (tx) => {
    const current = await tx.get("product_barcodes", barcodeId);
    if (current === undefined) throw fail("barcode_not_found");
    if (expected !== undefined && Number(current["updated_at"]) !== expected) throw fail("conflict");
    if (current["status"] === target) return { changed: false };
    if (target === "active") {
      await activeProduct(tx, String(current["product_id"]));
      if (current["product_unit_id"] !== null) {
        const unit = await tx.get("product_units", String(current["product_unit_id"]));
        if (unit === undefined) throw fail("unit_not_found");
        if (unit["status"] !== "active") throw fail("unit_inactive");
      }
      if (await activeBarcodeHolder(tx, String(current["barcode"])) !== undefined) throw fail("barcode_taken");
    }
    await tx.update("product_barcodes", barcodeId, { status: target });
    await tx.audit({
      action: "product_barcode.status", entityType: "product_barcode", entityId: barcodeId, metadata: { fields: "status", to: target },
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- reading

/** The units and barcodes of one product, for its edit screen. Needs `products.view`. */
export async function getProductPackaging(store: ProductUnitStore, scope: Scope, productId: string): Promise<ProductPackaging> {
  return readOnly(store, scope, async (r) => {
    const product = await r.get("products", productId);
    if (product === undefined) throw fail("product_not_found");
    const units = await r.list("product_units", { where: { product_id: productId }, orderBy: [{ column: "factor" }, { column: "name" }], limit: LIMIT });
    const barcodes = await r.list("product_barcodes", { where: { product_id: productId }, orderBy: [{ column: "created_at" }], limit: LIMIT });
    return {
      productId, productName: String(product["name"]), productStatus: statusOf(product), baseUnit: String(product["base_unit"]),
      baseSellingPrice: Number(product["selling_price"]), units: units.map(unitOf), barcodes: barcodes.map(barcodeOf),
    };
  });
}

/**
 * What a scanned or typed code means, or null. Only an ACTIVE barcode of a pack that is still active counts.
 * A code that is badly read (wrong check digit, odd characters) is simply not found. The product can be inactive: the caller decides
 * (the sale screen must refuse it). Needs `products.view`; the purchase price is never returned.
 */
export async function findProductByBarcode(store: ProductUnitStore, scope: Scope, code: string): Promise<BarcodeMatch | null> {
  const text = lookupText(code);
  return readOnly(store, scope, async (r) => {
    if (text === undefined) return null;
    const row = (await r.list("product_barcodes", { where: { barcode: text, status: "active" }, limit: 1 }))[0];
    if (row === undefined) return null;
    const product = await r.get("products", String(row["product_id"]));
    if (product === undefined) return null;
    const base = {
      barcodeId: String(row["id"]), productId: String(product["id"]), sku: String(product["sku"]), productName: String(product["name"]),
      productStatus: statusOf(product),
    };
    if (row["product_unit_id"] === null) return { ...base, unit: null, factor: 1, sellingPrice: Number(product["selling_price"]) };
    const unit = await r.get("product_units", String(row["product_unit_id"]));
    if (unit === undefined || unit["status"] !== "active") return null;
    return {
      ...base, unit: { id: String(unit["id"]), name: String(unit["name"]), factor: Number(unit["factor"]) },
      factor: Number(unit["factor"]), sellingPrice: Number(unit["selling_price"]),
    };
  });
}
