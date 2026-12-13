// Task 4.12. Stock adjustment and write-off (expired and damaged goods).
//
// Two operations, both built on `applyStockMovement` of 4.10 (the ONE way stock changes), each inside ONE transaction with its audit event:
//  - `adjustStock` (needs `inventory.adjust`): a signed correction of one batch in one location, with a written reason. The movement type is
//    `adjustment`. It is for a shortage or a surplus found outside the count (the count itself is 4.13).
//  - `writeOffStock` (needs `inventory.writeoff`): takes stock OUT because it is expired, damaged or lost. The movement type is
//    `expiry_writeoff` (the database knows no other write-off type and no migration is added here); the CATEGORY is kept in the movement's
//    `reference_type` (`writeoff_expired`, `writeoff_damaged`, `writeoff_other`) so reports (6.3) can tell them apart.
//
// Rules kept here (docs/SPEC.md):
//  - History is never rewritten: a wrong adjustment is fixed by a new, opposite adjustment (rule 9).
//  - Every operation carries a `requestId` (made by the screen, one per tap on "save"). It becomes the movement's `reference_id`, so a second
//    send of the SAME request (a double tap, a retry after a lost answer) is refused (`duplicate_request`) and never applied twice.
//  - A reason is always required (the database checks it too). Quantities are whole numbers in BASE units; the balance never goes below zero.
//  - Stock only goes UP in an active batch of an active product. Taking stock out is allowed for an inactive product: its stock is real.
//    Recording stock that is already expired is allowed (so it can be written off); it is never made sellable (stock.ts refuses a sale of it).
//  - Category `expired` is accepted only for a batch whose date is before today (`batch_not_expired` otherwise): a valid batch is `damaged`
//    or `other`.
//  - The audit event holds field NAMES and numbers only (kind, category, quantity), never the reason text, a batch number or a date.
//    What is thrown inside a transaction is wrapped by the storage layer: our own reason is kept, as customers.ts does.
import { expiryOf } from "./batches.ts";
import { applyStockMovement, STOCK_REASON_MAX, StockError, todayText, type MovementType } from "./stock.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
type Condition = string | number | null | { op: "in"; value: readonly string[] };
interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
interface Writer {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: ListOptions): Promise<Row[]>;
  require(permission: string): void;
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db (writing only). */
export interface StockAdjustStore {
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const ADJUST_PERMISSION = "inventory.adjust";
export const WRITEOFF_PERMISSION = "inventory.writeoff";
export const ADJUST_REFERENCE_TYPE = "stock_adjust";

export const WRITEOFF_CATEGORIES = ["expired", "damaged", "other"] as const;
export type WriteOffCategory = (typeof WRITEOFF_CATEGORIES)[number];
/** The `reference_type` written on the movement of each category. */
export const WRITEOFF_REFERENCE_TYPES: Readonly<Record<WriteOffCategory, string>> = {
  expired: "writeoff_expired", damaged: "writeoff_damaged", other: "writeoff_other",
};

export type StockAdjustErrorCode =
  | "request_invalid" | "category_invalid" | "quantity_invalid" | "reason_required"
  | "product_not_found" | "product_inactive" | "batch_not_found" | "batch_mismatch" | "batch_inactive" | "batch_not_expired"
  | "location_not_found" | "insufficient_stock" | "duplicate_request" | "conflict" | "forbidden" | "failed";

export class StockAdjustError extends Error {
  readonly code: StockAdjustErrorCode;
  constructor(code: StockAdjustErrorCode) {
    super(`stock adjust error: ${code}`); // never include typed values
    this.name = "StockAdjustError";
    this.code = code;
  }
}
const fail = (code: StockAdjustErrorCode): StockAdjustError => new StockAdjustError(code);

const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const ADJUST_TYPE: MovementType = "adjustment";
const WRITEOFF_TYPE: MovementType = "expiry_writeoff";
const OWN_REFERENCE_TYPES: readonly string[] = [ADJUST_REFERENCE_TYPE, ...Object.values(WRITEOFF_REFERENCE_TYPES)];

/** The category of a write-off movement, from its `reference_type`; `null` for any other movement. */
export function writeoffCategoryOf(referenceType: string | null | undefined): WriteOffCategory | null {
  const found = WRITEOFF_CATEGORIES.find((category) => WRITEOFF_REFERENCE_TYPES[category] === referenceType);
  return found ?? null;
}

// ---------------------------------------------------------------- shapes

export interface StockAdjustInput {
  /** One id per tap on "save" (letters, digits, `_` and `-`, up to 64). The same id twice is refused. */
  requestId: string;
  productId: string;
  batchId: string;
  /** `null` or left out: the batch has no location. */
  locationId?: string | null | undefined;
  /** Signed whole number of BASE units, never zero: more than counted is positive, less is negative. */
  quantityChange: number;
  /** Why, up to 200 characters. */
  reason: string;
}
export interface StockWriteOffInput {
  requestId: string;
  productId: string;
  batchId: string;
  locationId?: string | null | undefined;
  /** Whole number of BASE units to take out, above zero (the movement itself is negative). */
  quantity: number;
  category: WriteOffCategory;
  reason: string;
}
export interface StockAdjustResult { movementId: string; balanceId: string; quantityAfter: number }

// ---------------------------------------------------------------- cleaning (pure)

function cleanRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw fail("request_invalid");
  return value;
}
function cleanReason(value: unknown): string {
  if (typeof value !== "string") throw fail("reason_required");
  const reason = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (reason === "" || [...reason].length > STOCK_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_required");
  return reason;
}
function cleanQuantity(value: unknown, signed: boolean): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value === 0 || (!signed && value < 0)) throw fail("quantity_invalid");
  return value;
}
function cleanCategory(value: unknown): WriteOffCategory {
  if (typeof value !== "string" || !(WRITEOFF_CATEGORIES as readonly string[]).includes(value)) throw fail("category_invalid");
  return value as WriteOffCategory;
}
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (today: string | undefined): string => (today !== undefined && DATE.test(today) ? today : todayText());
const text = (value: string | number | null | undefined): string => String(value);

/** Our own codes that `applyStockMovement` can also give: they keep their meaning. */
const FROM_STOCK: Readonly<Record<string, StockAdjustErrorCode>> = {
  quantity_invalid: "quantity_invalid", reason_required: "reason_required", product_not_found: "product_not_found",
  batch_not_found: "batch_not_found", batch_mismatch: "batch_mismatch", location_not_found: "location_not_found",
  insufficient_stock: "insufficient_stock", conflict: "conflict", forbidden: "forbidden",
};

async function write<T>(store: StockAdjustStore, scope: Scope, operation: { action: string; entityType: string }, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: StockAdjustError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof StockAdjustError) reason = error;
        else if (error instanceof StockError) reason = fail(FROM_STOCK[error.code] ?? "failed");
        throw error;
      }
    }, operation);
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "conflict" ? "conflict" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/** Reads the product and the batch of the request. Refuses an unknown product or batch and a batch of another product. */
async function target(tx: Writer, productId: string, batchId: string): Promise<{ product: Row; batch: Row }> {
  if (typeof productId !== "string" || productId === "") throw fail("product_not_found");
  if (typeof batchId !== "string" || batchId === "") throw fail("batch_not_found");
  const product = await tx.get("products", productId);
  if (product === undefined) throw fail("product_not_found");
  const batch = await tx.get("batches", batchId);
  if (batch === undefined) throw fail("batch_not_found");
  if (text(batch["product_id"]) !== productId) throw fail("batch_mismatch");
  return { product, batch };
}

/** The same request was already applied (by this or an earlier tap): refused, nothing is written. */
async function refuseRepeat(tx: Writer, requestId: string): Promise<void> {
  const seen = await tx.list("inventory_movements", { where: { reference_type: { op: "in", value: OWN_REFERENCE_TYPES }, reference_id: requestId }, limit: 1 });
  if (seen.length > 0) throw fail("duplicate_request");
}

// ---------------------------------------------------------------- the two operations

/**
 * Corrects the stock of ONE batch in ONE location by `quantityChange` (positive: found more; negative: found less), with a reason.
 * Needs `inventory.adjust`. Refused (and nothing written) when: the request id, the quantity or the reason is not valid; the request
 * was already applied; the product, batch or location is unknown or does not match; stock would go UP in an inactive product or batch;
 * or the balance would go below zero. `today` is for tests.
 */
export async function adjustStock(store: StockAdjustStore, scope: Scope, input: StockAdjustInput, options: { today?: string } = {}): Promise<StockAdjustResult> {
  const requestId = cleanRequestId(input.requestId);
  const quantity = cleanQuantity(input.quantityChange, true);
  const reason = cleanReason(input.reason);
  return write(store, scope, { action: "stock.adjust", entityType: "inventory_movement" }, async (tx) => {
    tx.require(ADJUST_PERMISSION);
    await refuseRepeat(tx, requestId);
    const { product, batch } = await target(tx, input.productId, input.batchId);
    if (quantity > 0) {
      if (product["status"] !== "active") throw fail("product_inactive");
      if (batch["status"] !== "active") throw fail("batch_inactive");
    }
    const result = await applyStockMovement(tx, {
      productId: input.productId, batchId: input.batchId, locationId: input.locationId ?? null, type: ADJUST_TYPE, quantity,
      referenceType: ADJUST_REFERENCE_TYPE, referenceId: requestId, reason,
    }, { today: dayOf(options.today) });
    await tx.audit({
      action: "stock.adjust", entityType: "inventory_movement", entityId: result.movementId,
      metadata: { direction: quantity > 0 ? "in" : "out", quantity: String(Math.abs(quantity)) },
    });
    return result;
  });
}

/**
 * Takes `quantity` out of ONE batch in ONE location because it is expired, damaged or lost. Needs `inventory.writeoff`. Same refusals as
 * `adjustStock`, plus: the category must be known, and `expired` needs a batch whose date is before today. Allowed for an inactive
 * product or batch (it may still hold stock). `today` is for tests.
 */
export async function writeOffStock(store: StockAdjustStore, scope: Scope, input: StockWriteOffInput, options: { today?: string } = {}): Promise<StockAdjustResult> {
  const requestId = cleanRequestId(input.requestId);
  const category = cleanCategory(input.category);
  const quantity = cleanQuantity(input.quantity, false);
  const reason = cleanReason(input.reason);
  const today = dayOf(options.today);
  return write(store, scope, { action: "stock.writeoff", entityType: "inventory_movement" }, async (tx) => {
    tx.require(WRITEOFF_PERMISSION);
    await refuseRepeat(tx, requestId);
    const { batch } = await target(tx, input.productId, input.batchId);
    if (category === "expired" && expiryOf(text(batch["expiry_date"]), today).state !== "expired") throw fail("batch_not_expired");
    const result = await applyStockMovement(tx, {
      productId: input.productId, batchId: input.batchId, locationId: input.locationId ?? null, type: WRITEOFF_TYPE, quantity: -quantity,
      referenceType: WRITEOFF_REFERENCE_TYPES[category], referenceId: requestId, reason,
    }, { today });
    await tx.audit({
      action: "stock.writeoff", entityType: "inventory_movement", entityId: result.movementId,
      metadata: { category, quantity: String(quantity) },
    });
    return result;
  });
}
