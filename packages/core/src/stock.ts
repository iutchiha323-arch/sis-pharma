// Task 4.10. Stock balances and stock movements.
//
// READING (needs `inventory.view`, checked by the storage layer on every read): the balance of every product (the sum over its batches
// and locations), the batches of one product, and the movement history, newest first. Nothing here reads a price or a cost.
//
// WRITING (`applyStockMovement`): the ONE way stock changes. It runs inside the transaction of the caller (adjustment 4.12, receiving 4.15,
// sale 4.21, returns 4.25 and 4.26 ...) and does two things together: it appends a movement and it moves the balance by the same
// quantity. If anything fails, the caller's transaction rolls back both. The permission of the operation and its audit event belong to the
// caller (the storage layer still checks that the person may write the two stock tables).
//
// Rules kept here (docs/SPEC.md): history is never rewritten or deleted (a mistake is fixed by a new, opposite movement); the balance of a
// batch in a location never goes below zero (the setting that would allow negative stock is NOT built: it is always refused); stock of an
// EXPIRED batch is never taken out by a sale; `verifyStockBalances` proves that every balance equals the sum of its movements.
import { foldForSearch } from "./products.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
type Condition = string | number | null | { op: "in"; value: readonly string[] };
interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
interface Reader {
  list(table: string, options?: ListOptions): Promise<Row[]>;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
}
/** Same shape as Storage of @sis/db (reading only). */
export interface StockStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export const MOVEMENT_TYPES = ["sale", "purchase_receive", "return_in", "return_out", "adjustment", "expiry_writeoff", "transfer"] as const;
export type MovementType = (typeof MOVEMENT_TYPES)[number];
export const STOCK_REASON_MAX = 200;
export const MOVEMENTS_PAGE_MAX = 200;

export type StockLevel = "out" | "low" | "ok" | "over";
export type StockLevelFilter = StockLevel | "all";

export type StockErrorCode =
  | "type_invalid" | "quantity_invalid" | "reason_required" | "reference_invalid" | "filter_invalid"
  | "product_not_found" | "batch_not_found" | "batch_mismatch" | "batch_expired" | "location_not_found"
  | "insufficient_stock" | "not_found" | "conflict" | "forbidden" | "failed";

export class StockError extends Error {
  readonly code: StockErrorCode;
  constructor(code: StockErrorCode) {
    super(`stock error: ${code}`); // never include typed values
    this.name = "StockError";
    this.code = code;
  }
}
const fail = (code: StockErrorCode): StockError => new StockError(code);

/** Out: nothing left. Low: something left but not more than the minimum. Over: more than the maximum (when one is set). */
export function stockLevelOf(quantity: number, minStock: number, maxStock: number | null): StockLevel {
  if (quantity <= 0) return "out";
  if (quantity <= minStock) return "low";
  if (maxStock !== null && quantity > maxStock) return "over";
  return "ok";
}

/** Today as YYYY-MM-DD on the device clock (the expiry dates of batches are plain dates). */
export function todayText(now: Date = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (today: string | undefined): string => (today !== undefined && DATE.test(today) ? today : todayText());

const PAGE = 1000;
/** Reads every row of a table, a page at a time: the storage layer returns at most 1000 per call. */
async function everything(reader: Reader, table: string, where?: Record<string, Condition>, orderBy?: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, {
      ...(where ? { where } : {}), limit: PAGE, offset: rows.length, ...(orderBy ? { orderBy: [{ column: orderBy }] } : {}),
    });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}
const text = (value: string | number | null | undefined): string => String(value);
const orNull = (value: string | number | null | undefined): string | null => (value === null || value === undefined ? null : String(value));
const whole = (value: string | number | null | undefined): number => Number(value);

function readFailure(error: unknown): StockError {
  if (error instanceof StockError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}

// ---------------------------------------------------------------- balances of products

export interface StockBalance {
  productId: string;
  sku: string;
  name: string;
  baseUnit: string;
  productStatus: "active" | "inactive";
  /** In base units, over every batch and location. */
  quantity: number;
  /** Batches that still have stock. */
  batchCount: number;
  minStock: number;
  maxStock: number | null;
  level: StockLevel;
}
export interface StockBalancePage {
  items: StockBalance[];
  /** Products that match the search and the level. */
  total: number;
  /** How many products of the SEARCH are at each level (before the level filter), for the filter buttons. */
  counts: Record<StockLevel, number>;
}

/**
 * The stock of every product, by name. Every word of the search must appear in the name or the code, or the whole text in an active
 * barcode. An inactive product that still has stock is listed too (its stock is real). `level` keeps one level; `limit` cuts the list.
 */
export async function listStockBalances(
  store: StockStore, scope: Scope, options: { query?: string; level?: StockLevelFilter; limit?: number } = {},
): Promise<StockBalancePage> {
  const query = foldForSearch(options.query ?? "");
  const words = query === "" ? [] : query.split(" ");
  const level = options.level ?? "all";
  const limit = options.limit ?? 200;
  if (level !== "all" && !["out", "low", "ok", "over"].includes(level)) throw fail("filter_invalid");
  try {
    return await store.read(scope, async (r) => {
      const products = await everything(r, "products", undefined, "name");
      const balances = await everything(r, "inventory_balances");
      const byBarcode = new Set(
        query === "" ? [] : (await everything(r, "product_barcodes"))
          .filter((b) => b["status"] === "active" && foldForSearch(text(b["barcode"])).includes(query))
          .map((b) => text(b["product_id"])),
      );
      const total = new Map<string, number>();
      const batches = new Map<string, Set<string>>();
      for (const b of balances) {
        const productId = text(b["product_id"]);
        const quantity = whole(b["quantity"]);
        total.set(productId, (total.get(productId) ?? 0) + quantity);
        if (quantity > 0) {
          const set = batches.get(productId) ?? new Set<string>();
          set.add(text(b["batch_id"]));
          batches.set(productId, set);
        }
      }
      const counts: Record<StockLevel, number> = { out: 0, low: 0, ok: 0, over: 0 };
      const matching: StockBalance[] = [];
      for (const p of products) {
        const id = text(p["id"]);
        if (words.length > 0 && !byBarcode.has(id)) {
          const haystack = foldForSearch(`${text(p["name"])} ${text(p["sku"])}`);
          if (!words.every((w) => haystack.includes(w))) continue;
        }
        const quantity = total.get(id) ?? 0;
        const minStock = whole(p["min_stock"]);
        const maxStock = p["max_stock"] === null || p["max_stock"] === undefined ? null : whole(p["max_stock"]);
        const item: StockBalance = {
          productId: id, sku: text(p["sku"]), name: text(p["name"]), baseUnit: text(p["base_unit"]),
          productStatus: p["status"] === "inactive" ? "inactive" : "active",
          quantity, batchCount: batches.get(id)?.size ?? 0, minStock, maxStock, level: stockLevelOf(quantity, minStock, maxStock),
        };
        counts[item.level] += 1;
        matching.push(item);
      }
      const found = level === "all" ? matching : matching.filter((i) => i.level === level);
      return { total: found.length, items: found.slice(0, limit), counts };
    });
  } catch (error) {
    throw readFailure(error);
  }
}

// ---------------------------------------------------------------- the batches of one product

export interface BatchStock {
  balanceId: string;
  batchId: string;
  batchNo: string;
  /** YYYY-MM-DD */
  expiryDate: string;
  batchStatus: "active" | "inactive";
  locationId: string | null;
  locationName: string | null;
  quantity: number;
  /** The expiry date is before today. Expired stock is shown, never hidden, and a sale of it is refused. */
  expired: boolean;
}
export interface ProductStock {
  productId: string;
  sku: string;
  name: string;
  baseUnit: string;
  productStatus: "active" | "inactive";
  minStock: number;
  maxStock: number | null;
  quantity: number;
  /** Part of `quantity` that sits in expired batches. */
  expiredQuantity: number;
  level: StockLevel;
  /** Only rows with stock, first to expire first (the order FEFO takes them). */
  rows: BatchStock[];
}

/** One product: its balance row by row (batch and location). `today` is for tests; the app uses the device date. */
export async function getProductStock(store: StockStore, scope: Scope, productId: string, options: { today?: string } = {}): Promise<ProductStock> {
  const today = dayOf(options.today);
  let found: ProductStock | undefined;
  try {
    found = await store.read(scope, async (r): Promise<ProductStock | undefined> => {
      const product = (await r.list("products", { where: { id: productId }, limit: 1 }))[0];
      if (product === undefined) return undefined; // thrown inside a read it would be wrapped by the storage layer
      const balances = (await everything(r, "inventory_balances", { product_id: productId })).filter((b) => whole(b["quantity"]) > 0);
      const batches = new Map((await everything(r, "batches", { product_id: productId })).map((b) => [text(b["id"]), b]));
      const locations = new Map((await everything(r, "storage_locations")).map((l) => [text(l["id"]), text(l["name"])]));
      const rows: BatchStock[] = balances.map((b): BatchStock => {
        const batch = batches.get(text(b["batch_id"]));
        const expiryDate = batch === undefined ? "" : text(batch["expiry_date"]);
        const locationId = orNull(b["location_id"]);
        return {
          balanceId: text(b["id"]), batchId: text(b["batch_id"]), batchNo: batch === undefined ? "" : text(batch["batch_no"]), expiryDate,
          batchStatus: batch !== undefined && batch["status"] === "inactive" ? "inactive" : "active",
          locationId, locationName: locationId === null ? null : (locations.get(locationId) ?? null),
          quantity: whole(b["quantity"]), expired: expiryDate !== "" && expiryDate < today,
        };
      });
      rows.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.batchNo.localeCompare(b.batchNo) || (a.locationName ?? "").localeCompare(b.locationName ?? "") || a.balanceId.localeCompare(b.balanceId));
      const quantity = rows.reduce((sum, row) => sum + row.quantity, 0);
      const minStock = whole(product["min_stock"]);
      const maxStock = product["max_stock"] === null || product["max_stock"] === undefined ? null : whole(product["max_stock"]);
      return {
        productId: text(product["id"]), sku: text(product["sku"]), name: text(product["name"]), baseUnit: text(product["base_unit"]),
        productStatus: product["status"] === "inactive" ? "inactive" : "active", minStock, maxStock, quantity,
        expiredQuantity: rows.filter((row) => row.expired).reduce((sum, row) => sum + row.quantity, 0),
        level: stockLevelOf(quantity, minStock, maxStock), rows,
      };
    });
  } catch (error) {
    throw readFailure(error);
  }
  if (found === undefined) throw fail("not_found");
  return found;
}

// ---------------------------------------------------------------- the movement history

export interface StockMovement {
  id: string;
  type: MovementType;
  /** Signed, in base units: stock in is positive, stock out is negative. */
  quantity: number;
  productId: string;
  productName: string;
  sku: string;
  batchId: string;
  batchNo: string;
  expiryDate: string;
  locationId: string | null;
  locationName: string | null;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  /** Milliseconds since 1970. */
  createdAt: number;
  createdBy: string | null;
}
export interface StockMovementPage { items: StockMovement[]; hasMore: boolean }

/** Newest first. Filters are exact: one product, one batch, one type. `offset` skips what was already shown. */
export async function listStockMovements(
  store: StockStore, scope: Scope,
  options: { productId?: string; batchId?: string; type?: MovementType; limit?: number; offset?: number } = {},
): Promise<StockMovementPage> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > MOVEMENTS_PAGE_MAX || !Number.isInteger(offset) || offset < 0) throw fail("filter_invalid");
  if (options.type !== undefined && !MOVEMENT_TYPES.includes(options.type)) throw fail("filter_invalid");
  for (const id of [options.productId, options.batchId]) if (id !== undefined && (typeof id !== "string" || id === "")) throw fail("filter_invalid");
  const where: Record<string, Condition> = {};
  if (options.productId !== undefined) where["product_id"] = options.productId;
  if (options.batchId !== undefined) where["batch_id"] = options.batchId;
  if (options.type !== undefined) where["type"] = options.type;
  try {
    return await store.read(scope, async (r) => {
      const rows = await r.list("inventory_movements", { where, orderBy: [{ column: "created_at", desc: true }], limit: limit + 1, offset });
      const page = rows.slice(0, limit);
      const idsOf = (column: string): string[] => [...new Set(page.map((m) => orNull(m[column])).filter((v): v is string => v !== null))];
      const named = async (table: string, ids: string[]): Promise<Map<string, Row>> =>
        new Map(ids.length === 0 ? [] : (await r.list(table, { where: { id: { op: "in", value: ids } }, limit: PAGE })).map((x) => [text(x["id"]), x]));
      const products = await named("products", idsOf("product_id"));
      const batches = await named("batches", idsOf("batch_id"));
      const locations = await named("storage_locations", idsOf("location_id"));
      const items = page.map((m): StockMovement => {
        const product = products.get(text(m["product_id"]));
        const batch = batches.get(text(m["batch_id"]));
        const locationId = orNull(m["location_id"]);
        return {
          id: text(m["id"]), type: m["type"] as MovementType, quantity: whole(m["quantity"]),
          productId: text(m["product_id"]), productName: product === undefined ? "" : text(product["name"]), sku: product === undefined ? "" : text(product["sku"]),
          batchId: text(m["batch_id"]), batchNo: batch === undefined ? "" : text(batch["batch_no"]), expiryDate: batch === undefined ? "" : text(batch["expiry_date"]),
          locationId, locationName: locationId === null ? null : orNull(locations.get(locationId)?.["name"]),
          referenceType: orNull(m["reference_type"]), referenceId: orNull(m["reference_id"]), reason: orNull(m["reason"]),
          createdAt: whole(m["created_at"]), createdBy: orNull(m["created_by"]),
        };
      });
      return { items, hasMore: rows.length > limit };
    });
  } catch (error) {
    throw readFailure(error);
  }
}

// ---------------------------------------------------------------- the one way stock changes

export interface StockMovementInput {
  productId: string;
  batchId: string;
  /** `null` or left out: the batch has no location. */
  locationId?: string | null | undefined;
  type: MovementType;
  /** Signed whole number of BASE units, never zero: in is positive, out is negative. */
  quantity: number;
  /** Where it came from (for example `sale` and the sale id). Both or neither. */
  referenceType?: string | null | undefined;
  referenceId?: string | null | undefined;
  /** Required for an adjustment and a write-off. */
  reason?: string | null | undefined;
}
export interface StockMovementResult { movementId: string; balanceId: string; quantityAfter: number }

const SIGN: Partial<Record<MovementType, "in" | "out">> = {
  purchase_receive: "in", return_in: "in", sale: "out", return_out: "out", expiry_writeoff: "out",
};
const REFERENCE_TYPE = /^[a-z][a-z0-9_]{0,39}$/;
const REFERENCE_ID = /^[A-Za-z0-9_-]{1,64}$/;

function cleanReason(value: unknown, required: boolean): string | null {
  if (value === null || value === undefined) {
    if (required) throw fail("reason_required");
    return null;
  }
  if (typeof value !== "string") throw fail("reason_required");
  const reason = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (reason === "") {
    if (required) throw fail("reason_required");
    return null;
  }
  if ([...reason].length > STOCK_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_required");
  return reason;
}

/**
 * Appends one movement and moves the balance of (batch, location) by the same quantity. Call it INSIDE a transaction of the storage
 * layer, after checking the permission of your own operation. Refuses (and writes nothing) when: the type or the sign is wrong for the
 * type, a reason is missing where one is required, the batch is not the product's, the location does not exist, a SALE takes from an
 * expired batch, or the balance would go below zero. `today` is for tests.
 *
 * What is thrown inside a transaction is wrapped by the storage layer: keep your own reason as customers.ts does.
 */
export async function applyStockMovement(tx: Writer, input: StockMovementInput, options: { today?: string } = {}): Promise<StockMovementResult> {
  const { type, quantity } = input;
  if (!MOVEMENT_TYPES.includes(type)) throw fail("type_invalid");
  if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity === 0) throw fail("quantity_invalid");
  const direction = SIGN[type];
  if ((direction === "in" && quantity < 0) || (direction === "out" && quantity > 0)) throw fail("quantity_invalid");
  const reason = cleanReason(input.reason, type === "adjustment" || type === "expiry_writeoff");
  const referenceType = input.referenceType ?? null;
  const referenceId = input.referenceId ?? null;
  if ((referenceType === null) !== (referenceId === null)) throw fail("reference_invalid");
  if (referenceType !== null && (typeof referenceType !== "string" || !REFERENCE_TYPE.test(referenceType))) throw fail("reference_invalid");
  if (referenceId !== null && (typeof referenceId !== "string" || !REFERENCE_ID.test(referenceId))) throw fail("reference_invalid");
  if (typeof input.productId !== "string" || input.productId === "") throw fail("product_not_found");
  if (typeof input.batchId !== "string" || input.batchId === "") throw fail("batch_not_found");
  const locationId = input.locationId ?? null;

  const batch = (await tx.list("batches", { where: { id: input.batchId }, limit: 1 }))[0];
  if (batch === undefined) throw fail("batch_not_found");
  if (text(batch["product_id"]) !== input.productId) throw fail("batch_mismatch");
  if (type === "sale" && text(batch["expiry_date"]) < dayOf(options.today)) throw fail("batch_expired"); // rule 12: never sold or dispensed
  if (locationId !== null) {
    if (typeof locationId !== "string" || (await tx.list("storage_locations", { where: { id: locationId }, limit: 1 })).length === 0) throw fail("location_not_found");
  }

  const balance = (await tx.list("inventory_balances", { where: { batch_id: input.batchId, location_id: locationId }, limit: 1 }))[0];
  let balanceId: string;
  let quantityAfter: number;
  if (balance === undefined) {
    if (quantity < 0) throw fail("insufficient_stock");
    quantityAfter = quantity;
    balanceId = await tx.insert("inventory_balances", { product_id: input.productId, batch_id: input.batchId, location_id: locationId, quantity });
  } else {
    quantityAfter = whole(balance["quantity"]) + quantity;
    if (!Number.isSafeInteger(quantityAfter)) throw fail("quantity_invalid");
    if (quantityAfter < 0) throw fail("insufficient_stock");
    balanceId = text(balance["id"]);
    await tx.update("inventory_balances", balanceId, { quantity: quantityAfter }, whole(balance["row_version"]));
  }
  const movementId = await tx.insert("inventory_movements", {
    product_id: input.productId, batch_id: input.batchId, location_id: locationId, type, quantity,
    reference_type: referenceType, reference_id: referenceId, reason,
  });
  return { movementId, balanceId, quantityAfter };
}

// ---------------------------------------------------------------- proof that balances equal their history

export interface StockMismatch { batchId: string; locationId: string | null; balance: number; fromMovements: number }
export interface StockCheck { consistent: boolean; checked: number; mismatches: StockMismatch[] }

/**
 * Compares, for every (batch, location), the stored balance with the sum of its movements. A difference means a balance was changed
 * without a movement (or the other way round). Reads everything: for a check, not for every screen.
 */
export async function verifyStockBalances(store: StockStore, scope: Scope): Promise<StockCheck> {
  try {
    return await store.read(scope, async (r) => {
      const key = (batchId: string, locationId: string | null): string => `${batchId}\u0000${locationId ?? ""}`;
      const sums = new Map<string, StockMismatch>();
      const slot = (batchId: string, locationId: string | null): StockMismatch => {
        const k = key(batchId, locationId);
        const found = sums.get(k);
        if (found) return found;
        const created: StockMismatch = { batchId, locationId, balance: 0, fromMovements: 0 };
        sums.set(k, created);
        return created;
      };
      for (const b of await everything(r, "inventory_balances")) slot(text(b["batch_id"]), orNull(b["location_id"])).balance += whole(b["quantity"]);
      for (const m of await everything(r, "inventory_movements")) slot(text(m["batch_id"]), orNull(m["location_id"])).fromMovements += whole(m["quantity"]);
      const mismatches = [...sums.values()].filter((s) => s.balance !== s.fromMovements);
      return { consistent: mismatches.length === 0, checked: sums.size, mismatches };
    });
  } catch (error) {
    throw readFailure(error);
  }
}
