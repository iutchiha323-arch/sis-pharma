// Task 4.13. Inventory count (الجرد): count what is on the shelf, compare it with the system, and turn every difference into a movement.
//
// Three steps, no new table (a count draft lives on the screen until it is applied):
//  - `listCountSheet` (reads, `inventory.view`): the lines to count: one per batch and location that holds stock, with the quantity the
//    system expects. The person may count a part (one location, one search) or everything.
//  - `previewStockCount` (reads): for typed counts, the difference of each line and whether the system quantity changed since the sheet was read.
//  - `applyStockCount` (needs `inventory.count`): ONE transaction. Every line whose counted quantity differs from the system gets an
//    `adjustment` movement of exactly the difference (through `applyStockMovement` of 4.10); lines that match write nothing. One audit event
//    says that a count happened and how many lines moved.
//
// Rules kept here (docs/SPEC.md):
//  - History is never rewritten: the count adds movements, it never edits a balance or a movement (rule 9). A wrong count is fixed by another one.
//  - Each line carries the quantity the person SAW (`expectedQuantity`). If the system quantity changed meanwhile (a sale, a receipt), the WHOLE
//    count is refused (`stock_changed`) and nothing is written: the difference would be wrong. Read the sheet again and recount that line.
//  - A request id (one per tap on "apply") becomes the `reference_id` of every movement of the count (`reference_type` is `stock_count`), so
//    the same request sent twice is refused (`duplicate_request`) and never applied twice.
//  - A count that finds MORE only goes UP in an active batch of an active product (as in 4.12); finding less is always possible. Counting a
//    batch that is already expired is allowed (the stock is real); it stays unsellable (stock.ts) and is written off with 4.12.
//  - A written note is required (the database requires a reason for every adjustment). Quantities are whole numbers in BASE units, zero allowed.
//  - The audit event holds numbers only (lines, matched, units in and out), never the note, a batch number or a date.
//    What is thrown inside a transaction is wrapped by the storage layer: our own reason is kept, as customers.ts does.
import { expiryOf } from "./batches.ts";
import { foldForSearch } from "./products.ts";
import { applyStockMovement, STOCK_REASON_MAX, StockError, todayText } from "./stock.ts";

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
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: ListOptions): Promise<Row[]>;
  can(permission: string): boolean;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface StockCountStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const COUNT_PERMISSION = "inventory.count";
export const COUNT_REFERENCE_TYPE = "stock_count";
/** Most lines one count may carry. A bigger shelf is counted in parts (one location or search at a time). */
export const COUNT_LINES_MAX = 500;
export const COUNT_SHEET_MAX = 1000;
/** Largest quantity accepted on one line (a typing mistake such as an extra zero in a barcode scan is refused). */
export const COUNT_QUANTITY_MAX = 1_000_000_000;

export type StockCountErrorCode =
  | "request_invalid" | "reason_required" | "lines_invalid" | "line_invalid" | "duplicate_line" | "filter_invalid"
  | "product_not_found" | "product_inactive" | "batch_not_found" | "batch_mismatch" | "batch_inactive" | "location_not_found"
  | "stock_changed" | "insufficient_stock" | "duplicate_request" | "conflict" | "forbidden" | "failed";

export class StockCountError extends Error {
  readonly code: StockCountErrorCode;
  constructor(code: StockCountErrorCode) {
    super(`stock count error: ${code}`); // never include typed values
    this.name = "StockCountError";
    this.code = code;
  }
}
const fail = (code: StockCountErrorCode): StockCountError => new StockCountError(code);

const REQUEST_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (today: string | undefined): string => (today !== undefined && DATE.test(today) ? today : todayText());
const text = (value: string | number | null | undefined): string => String(value);
const orNull = (value: string | number | null | undefined): string | null => (value === null || value === undefined ? null : String(value));
const whole = (value: string | number | null | undefined): number => Number(value);
const keyOf = (batchId: string, locationId: string | null): string => `${batchId}\u0000${locationId ?? ""}`;

// ---------------------------------------------------------------- shapes

/** One counted line. */
export interface CountLine {
  productId: string;
  batchId: string;
  /** `null` or left out: the stock of the batch that has no location. */
  locationId?: string | null | undefined;
  /** The quantity of the system the person saw on the sheet (whole, zero or more). */
  expectedQuantity: number;
  /** What was counted on the shelf (whole, zero or more). */
  countedQuantity: number;
}
export interface StockCountInput {
  /** One id per tap on "apply" (letters, digits, `_` and `-`, up to 64). The same id twice is refused. */
  requestId: string;
  /** Why and what: "monthly count of shelf A". Required, up to 200 characters. Kept on every movement of the count. */
  note: string;
  lines: readonly CountLine[];
}
export interface CountMovement { movementId: string; batchId: string; locationId: string | null; difference: number; quantityAfter: number }
export interface StockCountResult {
  requestId: string;
  /** Lines counted. */
  lines: number;
  /** Lines whose count equalled the system (nothing written for them). */
  matched: number;
  /** One movement per line that differed. */
  movements: CountMovement[];
  /** Units added (found more) and units removed (found less), over all lines. */
  unitsIn: number;
  unitsOut: number;
}

// ---------------------------------------------------------------- cleaning (pure)

function cleanRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw fail("request_invalid");
  return value;
}
function cleanNote(value: unknown): string {
  if (typeof value !== "string") throw fail("reason_required");
  const note = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (note === "" || [...note].length > STOCK_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(note)) throw fail("reason_required");
  return note;
}
function cleanCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > COUNT_QUANTITY_MAX) throw fail("line_invalid");
  return value;
}
interface CleanLine { productId: string; batchId: string; locationId: string | null; expected: number; counted: number }

function cleanLines(value: unknown): CleanLine[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > COUNT_LINES_MAX) throw fail("lines_invalid");
  const seen = new Set<string>();
  return value.map((raw: unknown): CleanLine => {
    if (typeof raw !== "object" || raw === null) throw fail("line_invalid");
    const line = raw as Record<string, unknown>;
    const { productId, batchId } = line;
    if (typeof productId !== "string" || productId === "" || typeof batchId !== "string" || batchId === "") throw fail("line_invalid");
    const location = line["locationId"] ?? null;
    if (location !== null && (typeof location !== "string" || location === "")) throw fail("line_invalid");
    const key = keyOf(batchId, location);
    if (seen.has(key)) throw fail("duplicate_line");
    seen.add(key);
    return { productId, batchId, locationId: location, expected: cleanCount(line["expectedQuantity"]), counted: cleanCount(line["countedQuantity"]) };
  });
}

const FROM_STOCK: Readonly<Record<string, StockCountErrorCode>> = {
  product_not_found: "product_not_found", batch_not_found: "batch_not_found", batch_mismatch: "batch_mismatch",
  location_not_found: "location_not_found", insufficient_stock: "insufficient_stock", conflict: "conflict", forbidden: "forbidden",
};

async function write<T>(store: StockCountStore, scope: Scope, operation: { action: string; entityType: string }, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: StockCountError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof StockCountError) reason = error;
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

async function readOnly<T>(store: StockCountStore, scope: Scope, work: (r: Reader) => Promise<T>): Promise<T> {
  let reason: StockCountError | undefined;
  try {
    return await store.read(scope, async (r) => {
      try {
        return await work(r);
      } catch (error) {
        if (error instanceof StockCountError) reason = error;
        throw error;
      }
    });
  } catch (error) {
    if (reason) throw reason;
    throw fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}

const PAGE = 1000;
async function everything(reader: Reader, table: string, where?: Record<string, Condition>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { ...(where ? { where } : {}), limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/** The system quantity of (batch, location); zero when there is no balance row yet. */
async function currentQuantity(r: Reader, batchId: string, locationId: string | null): Promise<number> {
  const row = (await r.list("inventory_balances", { where: { batch_id: batchId, location_id: locationId }, limit: 1 }))[0];
  return row === undefined ? 0 : whole(row["quantity"]);
}

/** Product and batch of a line must exist and match; the location must exist. Returns both rows. */
async function checkTarget(r: Reader, line: CleanLine): Promise<{ product: Row; batch: Row }> {
  const product = await r.get("products", line.productId);
  if (product === undefined) throw fail("product_not_found");
  const batch = await r.get("batches", line.batchId);
  if (batch === undefined) throw fail("batch_not_found");
  if (text(batch["product_id"]) !== line.productId) throw fail("batch_mismatch");
  if (line.locationId !== null && (await r.list("storage_locations", { where: { id: line.locationId }, limit: 1 })).length === 0) throw fail("location_not_found");
  return { product, batch };
}

// ---------------------------------------------------------------- 1. the sheet

export interface CountRow {
  productId: string;
  sku: string;
  name: string;
  baseUnit: string;
  productStatus: "active" | "inactive";
  batchId: string;
  batchNo: string;
  /** YYYY-MM-DD */
  expiryDate: string;
  expired: boolean;
  locationId: string | null;
  locationName: string | null;
  /** What the system says is there now (above zero). */
  systemQuantity: number;
}
export interface CountSheet {
  /** Rows with stock, by product name, then first to expire. Cut at `limit`. */
  items: CountRow[];
  /** How many rows match (before the cut). A sheet that was cut must be narrowed (one location or one search), never counted as complete. */
  total: number;
}

/**
 * The lines to count: every batch and location that holds stock. `query` keeps rows whose name, code or batch number contains every
 * word; `locationId` keeps one location (`null`: only stock without a location). Needs `inventory.view`. `today` is for tests.
 */
export async function listCountSheet(
  store: StockCountStore, scope: Scope,
  options: { query?: string; locationId?: string | null; limit?: number; today?: string } = {},
): Promise<CountSheet> {
  const today = dayOf(options.today);
  const limit = options.limit ?? 200;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > COUNT_SHEET_MAX) throw fail("filter_invalid");
  if (options.locationId !== undefined && options.locationId !== null && (typeof options.locationId !== "string" || options.locationId === "")) throw fail("filter_invalid");
  const folded = foldForSearch(options.query ?? "");
  const words = folded === "" ? [] : folded.split(" ");
  return readOnly(store, scope, async (r) => {
    const where: Record<string, Condition> = {};
    if (options.locationId !== undefined) where["location_id"] = options.locationId;
    const balances = (await everything(r, "inventory_balances", where)).filter((b) => whole(b["quantity"]) > 0);
    const products = new Map((await everything(r, "products")).map((p) => [text(p["id"]), p]));
    const batches = new Map((await everything(r, "batches")).map((b) => [text(b["id"]), b]));
    const locations = new Map((await everything(r, "storage_locations")).map((l) => [text(l["id"]), text(l["name"])]));
    const rows: CountRow[] = [];
    for (const b of balances) {
      const product = products.get(text(b["product_id"]));
      const batch = batches.get(text(b["batch_id"]));
      if (product === undefined || batch === undefined) continue;
      if (words.length > 0) {
        const haystack = foldForSearch(`${text(product["name"])} ${text(product["sku"])} ${text(batch["batch_no"])}`);
        if (!words.every((w) => haystack.includes(w))) continue;
      }
      const locationId = orNull(b["location_id"]);
      rows.push({
        productId: text(product["id"]), sku: text(product["sku"]), name: text(product["name"]), baseUnit: text(product["base_unit"]),
        productStatus: product["status"] === "inactive" ? "inactive" : "active",
        batchId: text(batch["id"]), batchNo: text(batch["batch_no"]), expiryDate: text(batch["expiry_date"]),
        expired: expiryOf(text(batch["expiry_date"]), today).state === "expired",
        locationId, locationName: locationId === null ? null : (locations.get(locationId) ?? null), systemQuantity: whole(b["quantity"]),
      });
    }
    rows.sort((a, b) => a.name.localeCompare(b.name) || a.expiryDate.localeCompare(b.expiryDate) || a.batchNo.localeCompare(b.batchNo)
      || (a.locationName ?? "").localeCompare(b.locationName ?? "") || a.productId.localeCompare(b.productId));
    return { items: rows.slice(0, limit), total: rows.length };
  });
}

// ---------------------------------------------------------------- 2. the preview

export interface CountPreviewLine {
  productId: string;
  batchId: string;
  locationId: string | null;
  expectedQuantity: number;
  /** The system quantity right now. */
  currentQuantity: number;
  countedQuantity: number;
  /** `countedQuantity - currentQuantity`: positive found more, negative found less. */
  difference: number;
  /** The system quantity is no longer the one the person saw: the count would be refused. */
  stale: boolean;
}
export interface CountPreview {
  lines: CountPreviewLine[];
  matched: number;
  differing: number;
  stale: number;
  unitsIn: number;
  unitsOut: number;
}

/** What `applyStockCount` would do, without writing. Needs `inventory.view`. The same checks of product, batch and location as the real count. */
export async function previewStockCount(store: StockCountStore, scope: Scope, lines: readonly CountLine[]): Promise<CountPreview> {
  const clean = cleanLines(lines);
  return readOnly(store, scope, async (r) => {
    const out: CountPreviewLine[] = [];
    for (const line of clean) {
      await checkTarget(r, line);
      const current = await currentQuantity(r, line.batchId, line.locationId);
      out.push({
        productId: line.productId, batchId: line.batchId, locationId: line.locationId, expectedQuantity: line.expected,
        currentQuantity: current, countedQuantity: line.counted, difference: line.counted - current, stale: current !== line.expected,
      });
    }
    return {
      lines: out,
      matched: out.filter((l) => l.difference === 0).length,
      differing: out.filter((l) => l.difference !== 0).length,
      stale: out.filter((l) => l.stale).length,
      unitsIn: out.reduce((sum, l) => sum + Math.max(l.difference, 0), 0),
      unitsOut: out.reduce((sum, l) => sum + Math.max(-l.difference, 0), 0),
    };
  });
}

// ---------------------------------------------------------------- 3. applying the count

/**
 * Applies a count in ONE transaction. Needs `inventory.count`. Everything is checked first and nothing is written unless every line is fine:
 * a bad line, an unknown product, batch or location, a system quantity that changed since the sheet (`stock_changed`), stock that would go
 * UP in an inactive product or batch, or a request that was already applied (`duplicate_request`) refuse the WHOLE count.
 */
export async function applyStockCount(store: StockCountStore, scope: Scope, input: StockCountInput): Promise<StockCountResult> {
  const requestId = cleanRequestId(input.requestId);
  const note = cleanNote(input.note);
  const lines = cleanLines(input.lines);
  return write(store, scope, { action: "stock.count", entityType: "stock_count" }, async (tx) => {
    tx.require(COUNT_PERMISSION);
    const seen = await tx.list("inventory_movements", { where: { reference_type: COUNT_REFERENCE_TYPE, reference_id: requestId }, limit: 1 });
    if (seen.length > 0) throw fail("duplicate_request");

    // pass 1: check every line, write nothing
    const plan: { line: CleanLine; difference: number }[] = [];
    for (const line of lines) {
      const { product, batch } = await checkTarget(tx, line);
      const current = await currentQuantity(tx, line.batchId, line.locationId);
      if (current !== line.expected) throw fail("stock_changed");
      const difference = line.counted - current;
      if (difference > 0) {
        if (product["status"] !== "active") throw fail("product_inactive");
        if (batch["status"] !== "active") throw fail("batch_inactive");
      }
      plan.push({ line, difference });
    }

    // pass 2: one adjustment per line that differs
    const movements: CountMovement[] = [];
    for (const { line, difference } of plan) {
      if (difference === 0) continue;
      const moved = await applyStockMovement(tx, {
        productId: line.productId, batchId: line.batchId, locationId: line.locationId, type: "adjustment", quantity: difference,
        referenceType: COUNT_REFERENCE_TYPE, referenceId: requestId, reason: note,
      });
      movements.push({ movementId: moved.movementId, batchId: line.batchId, locationId: line.locationId, difference, quantityAfter: moved.quantityAfter });
    }
    const unitsIn = movements.reduce((sum, m) => sum + Math.max(m.difference, 0), 0);
    const unitsOut = movements.reduce((sum, m) => sum + Math.max(-m.difference, 0), 0);
    await tx.audit({
      action: "stock.count", entityType: "stock_count", entityId: requestId,
      metadata: { lines: String(lines.length), matched: String(lines.length - movements.length), units_in: String(unitsIn), units_out: String(unitsOut) },
    });
    return { requestId, lines: lines.length, matched: lines.length - movements.length, movements, unitsIn, unitsOut };
  });
}
