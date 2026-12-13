// Task 4.11. Batches and expiry dates.
//
// A batch is one lot of one product: a batch number and an expiry date (a plain YYYY-MM-DD day). Quantities are NOT kept here: they
// live in the balances of 4.10 and move only through `applyStockMovement`. This file creates and corrects the batch itself, and reads
// batches with their expiry state.
//
// Rules kept here (docs/SPEC.md):
//  - Expired medicine is never sold (rule 12): a batch is "expired" when its date is BEFORE today (on its last day it is still valid,
//    as in stock.ts). Expired stock is always shown, never hidden; only a sale of it is refused (stock.ts).
//  - A batch is never deleted. A mistake is fixed by an edit (audited) or by making it inactive (rule 9).
//  - Moving an expiry date LATER is the one edit that could bring expired medicine back to the shelf, so it is refused for a batch that
//    is already expired, needs a written reason, and is audited. Moving it earlier is always allowed.
//  - A batch number of a product has ONE expiry date. The same number with another date is almost always a typing mistake: refused.
//  - A batch that still has stock cannot be made inactive (write it off or adjust it first), so inactive batches never hold stock.
//  - The unit cost is read and changed only by a person who may see costs (`products.view_cost`); other readers get `null`.
//  - Every change writes a signed audit event with field NAMES (never a batch number, a date or a cost). The reason of a date change is
//    kept in that event, because nothing else stores it. Money is an integer in the smallest unit of the currency.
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
export interface BatchStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const BATCH_NO_MAX = 50;
export const BATCH_REASON_MAX = 200;
export const BATCH_COST_MAX = 1_000_000_000_000;
/** The earliest and latest year of an expiry date that is accepted (a typing mistake such as 0026 or 20260 is refused). */
export const EXPIRY_YEAR_MIN = 2000;
export const EXPIRY_YEAR_MAX = 2100;
/** "Expires soon" means: within this many days from today. It is only a display choice: the screen may pass another number. */
export const EXPIRY_SOON_DAYS_DEFAULT = 90;
export const EXPIRY_SOON_DAYS_MAX = 3650;
export const BATCHES_LIST_MAX = 1000;

/** Who may create a batch or correct its date: the operations that bring stock in or fix it. */
export const BATCH_MANAGE_PERMISSIONS = ["purchases.receive", "inventory.adjust"] as const;

export type BatchStatus = "active" | "inactive";
export type ExpiryState = "expired" | "soon" | "valid";
export type ExpiryStateFilter = ExpiryState | "all";

export type BatchErrorCode =
  | "batch_no_invalid" | "expiry_invalid" | "expiry_in_past" | "cost_invalid" | "status_invalid" | "reason_required" | "filter_invalid"
  | "batch_exists" | "batch_no_other_date" | "expiry_extend_expired" | "batch_has_stock" | "product_not_found" | "product_inactive"
  | "batch_not_found" | "conflict" | "forbidden" | "failed";

export class BatchError extends Error {
  readonly code: BatchErrorCode;
  constructor(code: BatchErrorCode) {
    super(`batch error: ${code}`); // never include typed values
    this.name = "BatchError";
    this.code = code;
  }
}
const fail = (code: BatchErrorCode): BatchError => new BatchError(code);

// ---------------------------------------------------------------- dates (pure)

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;
const westernDigits = (value: string): string =>
  value.normalize("NFKC").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660)).replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0));

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day (28 February in a common year, 29 in a leap year...) written YYYY-MM-DD, in the accepted years. */
export function isValidDay(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const m = DAY.exec(value);
  if (m === null) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < EXPIRY_YEAR_MIN || year > EXPIRY_YEAR_MAX || month < 1 || month > 12 || day < 1) return false;
  return day <= new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export type ExpiryCheck = { readonly ok: true; readonly date: string } | { readonly ok: false; readonly code: "expiry_invalid" };

/**
 * What is typed becomes the stored day: Arabic and Persian digits become 0-9, spaces go, `/` and `.` become `-`.
 * Only `YYYY-MM-DD` of a real day is accepted: a date with only a month (2027-03) is NOT guessed into a day.
 */
export function checkExpiryDate(value: unknown): ExpiryCheck {
  if (typeof value !== "string") return { ok: false, code: "expiry_invalid" };
  const text = westernDigits(value).replace(/\s+/gu, "").replace(/[/.]/g, "-");
  return isValidDay(text) ? { ok: true, date: text } : { ok: false, code: "expiry_invalid" };
}

/** Whole days from `today` to `expiryDate`: 0 on the last valid day, negative once expired. NaN for a bad day. */
export function daysUntilExpiry(expiryDate: string, today: string): number {
  if (!isValidDay(expiryDate) || !isValidDay(today)) return Number.NaN;
  const at = (day: string): number => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  return Math.round((at(expiryDate) - at(today)) / 86_400_000);
}

export interface ExpiryView {
  state: ExpiryState;
  /** Negative when expired (-3: expired three days ago). */
  daysLeft: number;
}

/** Expired: before today. Soon: today up to `soonDays` days ahead. Valid: later. A bad date counts as expired (never sold by mistake). */
export function expiryOf(expiryDate: string, today: string, soonDays: number = EXPIRY_SOON_DAYS_DEFAULT): ExpiryView {
  const daysLeft = daysUntilExpiry(expiryDate, today);
  if (Number.isNaN(daysLeft) || daysLeft < 0) return { state: "expired", daysLeft: Number.isNaN(daysLeft) ? -1 : daysLeft };
  return { state: daysLeft <= soonDays ? "soon" : "valid", daysLeft };
}

/** May this batch be sold today? Active and not expired. (The sale itself re-checks in stock.ts: this is for screens.) */
export function isBatchSellable(batch: { status: string; expiryDate: string }, today: string): boolean {
  return batch.status === "active" && isValidDay(batch.expiryDate) && batch.expiryDate >= today;
}

const two = (n: number): string => String(n).padStart(2, "0");
/** Today as YYYY-MM-DD on the device clock. */
export function batchToday(now: Date = new Date()): string {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
const dayOf = (today: string | undefined): string => (today !== undefined && isValidDay(today) ? today : batchToday());

function cleanSoonDays(value: number | undefined): number {
  if (value === undefined) return EXPIRY_SOON_DAYS_DEFAULT;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > EXPIRY_SOON_DAYS_MAX) throw fail("filter_invalid");
  return value;
}

// ---------------------------------------------------------------- cleaning (pure)

/** Letters, digits and `. - _ /`; spaces go, capitals, digits 0-9. 1 to 50 characters. */
export function checkBatchNo(value: unknown): { readonly ok: true; readonly batchNo: string } | { readonly ok: false; readonly code: "batch_no_invalid" } {
  if (typeof value !== "string") return { ok: false, code: "batch_no_invalid" };
  const text = westernDigits(value).replace(/\s+/gu, "").toUpperCase();
  if (text.length < 1 || text.length > BATCH_NO_MAX || !/^[\p{L}\p{N}][\p{L}\p{N}._/-]*$/u.test(text)) return { ok: false, code: "batch_no_invalid" };
  return { ok: true, batchNo: text };
}
function cleanCost(value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > BATCH_COST_MAX) throw fail("cost_invalid");
  return value;
}
function cleanStatus(value: unknown): BatchStatus {
  if (value !== "active" && value !== "inactive") throw fail("status_invalid");
  return value;
}
function cleanVersion(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw fail("conflict");
  return value;
}
function cleanReason(value: unknown): string {
  if (typeof value !== "string") throw fail("reason_required");
  const reason = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (reason === "" || [...reason].length > BATCH_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_required");
  return reason;
}
const text = (value: string | number | null | undefined): string => String(value);
const statusOf = (row: Row): BatchStatus => (row["status"] === "inactive" ? "inactive" : "active");

// ---------------------------------------------------------------- the storage layer wraps what is thrown: keep our own reason

async function write<T>(store: BatchStore, scope: Scope, operation: { action: string; entityType: string }, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: BatchError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      if (!BATCH_MANAGE_PERMISSIONS.some((code) => tx.can(code))) tx.require(BATCH_MANAGE_PERMISSIONS[0]);
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof BatchError) reason = error;
        throw error;
      }
    }, operation);
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "unique" ? "batch_exists" : code === "conflict" ? "conflict" : code === "forbidden" ? "forbidden" : "failed");
  }
}

async function readOnly<T>(store: BatchStore, scope: Scope, work: (r: Reader) => Promise<T>): Promise<T> {
  let reason: BatchError | undefined;
  try {
    return await store.read(scope, async (r) => {
      try {
        return await work(r);
      } catch (error) {
        if (error instanceof BatchError) reason = error;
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
async function quantityOf(tx: Reader, batchId: string): Promise<number> {
  return (await everything(tx, "inventory_balances", { batch_id: batchId })).reduce((sum, b) => sum + Number(b["quantity"]), 0);
}

// ---------------------------------------------------------------- shapes

export interface NewBatch {
  batchNo: string;
  /** YYYY-MM-DD */
  expiryDate: string;
  /** Cost of ONE base unit. Left out: 0. */
  unitCost?: number | undefined;
  /** Only to record stock that is ALREADY expired (so it can be written off). Otherwise a date in the past is refused. */
  allowExpired?: boolean | undefined;
}
export interface BatchChanges {
  /** YYYY-MM-DD. Needs `reason`. */
  expiryDate?: string | undefined;
  /** Why the date changes, up to 200 characters. Kept in the audit event of the change. */
  reason?: string | undefined;
  unitCost?: number | undefined;
  status?: BatchStatus | undefined;
  /** The `version` the person saw. If the batch changed since, nothing is saved (`conflict`). */
  expectedVersion?: number | undefined;
}

export interface BatchInfo {
  id: string;
  productId: string;
  batchNo: string;
  expiryDate: string;
  status: BatchStatus;
  /** In base units, over every location. */
  quantity: number;
  expiry: ExpiryView;
  /** `null` for a reader who may not see costs. */
  unitCost: number | null;
  /** The time of the last change; give it back as `expectedVersion`. */
  version: number;
}
const batchOf = (row: Row, quantity: number, today: string, soonDays: number): BatchInfo => ({
  id: text(row["id"]), productId: text(row["product_id"]), batchNo: text(row["batch_no"]), expiryDate: text(row["expiry_date"]),
  status: statusOf(row), quantity, expiry: expiryOf(text(row["expiry_date"]), today, soonDays),
  unitCost: row["unit_cost"] === undefined || row["unit_cost"] === null ? null : Number(row["unit_cost"]), version: Number(row["updated_at"]),
});

// ---------------------------------------------------------------- writing

async function activeProduct(tx: Reader, productId: string): Promise<Row> {
  if (typeof productId !== "string" || productId === "") throw fail("product_not_found");
  const product = await tx.get("products", productId);
  if (product === undefined) throw fail("product_not_found");
  if (product["status"] !== "active") throw fail("product_inactive");
  return product;
}

/** The same product, batch number and date already exist, or the number exists with another date. */
async function findTwin(tx: Reader, productId: string, batchNo: string, expiryDate: string, exceptId: string | null): Promise<Row | undefined> {
  const same = (await everything(tx, "batches", { product_id: productId, batch_no: batchNo })).filter((b) => text(b["id"]) !== exceptId);
  const twin = same.find((b) => b["expiry_date"] === expiryDate);
  if (twin !== undefined) return twin;
  if (same.length > 0) throw fail("batch_no_other_date");
  return undefined;
}

/**
 * Creates a batch of an active product. Refused when: the number or date is badly written, the date is in the past (unless
 * `allowExpired`), the same batch exists (`batch_exists`), or the number exists with another date (`batch_no_other_date`).
 * Needs `purchases.receive` or `inventory.adjust`. Writes NO quantity: stock comes in through `applyStockMovement`.
 */
export async function createBatch(store: BatchStore, scope: Scope, productId: string, input: NewBatch, options: { today?: string } = {}): Promise<{ batchId: string }> {
  const batchNo = checkBatchNo(input.batchNo);
  if (!batchNo.ok) throw fail(batchNo.code);
  const expiry = checkExpiryDate(input.expiryDate);
  if (!expiry.ok) throw fail(expiry.code);
  const unitCost = input.unitCost === undefined ? 0 : cleanCost(input.unitCost);
  if (input.allowExpired !== undefined && typeof input.allowExpired !== "boolean") throw fail("expiry_in_past");
  if (input.allowExpired !== true && expiry.date < dayOf(options.today)) throw fail("expiry_in_past");
  return write(store, scope, { action: "batch.create", entityType: "batch" }, async (tx) => {
    await activeProduct(tx, productId);
    if (await findTwin(tx, productId, batchNo.batchNo, expiry.date, null) !== undefined) throw fail("batch_exists");
    const batchId = await tx.insert("batches", { product_id: productId, batch_no: batchNo.batchNo, expiry_date: expiry.date, unit_cost: unitCost, status: "active" });
    await tx.audit({ action: "batch.create", entityType: "batch", entityId: batchId });
    return { batchId };
  });
}

/**
 * The batch of this product, number and date, or a new one: for receiving goods (4.15). Same checks as `createBatch`; the date in the past
 * is refused here too, because purchased stock must not arrive expired. `created` says which happened.
 */
export async function findOrCreateBatch(
  store: BatchStore, scope: Scope, productId: string, input: Omit<NewBatch, "allowExpired">, options: { today?: string } = {},
): Promise<{ batchId: string; created: boolean }> {
  const batchNo = checkBatchNo(input.batchNo);
  if (!batchNo.ok) throw fail(batchNo.code);
  const expiry = checkExpiryDate(input.expiryDate);
  if (!expiry.ok) throw fail(expiry.code);
  const unitCost = input.unitCost === undefined ? 0 : cleanCost(input.unitCost);
  if (expiry.date < dayOf(options.today)) throw fail("expiry_in_past");
  return write(store, scope, { action: "batch.create", entityType: "batch" }, async (tx) => {
    await activeProduct(tx, productId);
    const twin = await findTwin(tx, productId, batchNo.batchNo, expiry.date, null);
    if (twin !== undefined) {
      if (statusOf(twin) !== "active") throw fail("batch_exists"); // an inactive batch is not brought back by receiving: reactivate it on purpose
      return { batchId: text(twin["id"]), created: false };
    }
    const batchId = await tx.insert("batches", { product_id: productId, batch_no: batchNo.batchNo, expiry_date: expiry.date, unit_cost: unitCost, status: "active" });
    await tx.audit({ action: "batch.create", entityType: "batch", entityId: batchId });
    return { batchId, created: true };
  });
}

/**
 * Saves only what differs; returns false if nothing differed. Rules: a new expiry date needs a reason, is never moved later for an
 * expired batch, and may not collide with another batch of the same number; a batch with stock cannot be made inactive; a cost needs
 * `products.view_cost`; a stale copy is refused (`conflict`).
 */
export async function updateBatch(store: BatchStore, scope: Scope, batchId: string, changes: BatchChanges, options: { today?: string } = {}): Promise<{ changed: boolean }> {
  const expiry = changes.expiryDate === undefined ? undefined : checkExpiryDate(changes.expiryDate);
  if (expiry !== undefined && !expiry.ok) throw fail(expiry.code);
  const unitCost = changes.unitCost === undefined ? undefined : cleanCost(changes.unitCost);
  const status = changes.status === undefined ? undefined : cleanStatus(changes.status);
  const expected = cleanVersion(changes.expectedVersion);
  const reason = changes.reason === undefined ? undefined : cleanReason(changes.reason);
  const today = dayOf(options.today);
  return write(store, scope, { action: "batch.update", entityType: "batch" }, async (tx) => {
    if (typeof batchId !== "string" || batchId === "") throw fail("batch_not_found");
    const current = await tx.get("batches", batchId);
    if (current === undefined) throw fail("batch_not_found");
    if (expected !== undefined && Number(current["updated_at"]) !== expected) throw fail("conflict");
    const patch: Row = {};
    if (expiry !== undefined && expiry.ok && expiry.date !== current["expiry_date"]) {
      if (reason === undefined) throw fail("reason_required");
      const old = text(current["expiry_date"]);
      if (expiry.date > old && old < today) throw fail("expiry_extend_expired"); // never bring an expired lot back
      if (await findTwin(tx, text(current["product_id"]), text(current["batch_no"]), expiry.date, batchId) !== undefined) throw fail("batch_exists");
      patch["expiry_date"] = expiry.date;
    }
    if (unitCost !== undefined) {
      tx.require("products.view_cost");
      if (current["unit_cost"] !== unitCost) patch["unit_cost"] = unitCost;
    }
    if (status !== undefined && status !== statusOf(current)) {
      if (status === "inactive" && await quantityOf(tx, batchId) > 0) throw fail("batch_has_stock");
      if (status === "active") await activeProduct(tx, text(current["product_id"]));
      patch["status"] = status;
    }
    const fields = Object.keys(patch);
    if (fields.length === 0) return { changed: false };
    await tx.update("batches", batchId, patch);
    await tx.audit({
      action: "batch.update", entityType: "batch", entityId: batchId,
      metadata: { fields: fields.join(","), ...(patch["expiry_date"] !== undefined && reason !== undefined ? { reason } : {}) },
    });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- reading

export interface ProductBatches {
  productId: string;
  productName: string;
  sku: string;
  baseUnit: string;
  /** First to expire first. Empty and inactive batches are included: they are history. */
  batches: BatchInfo[];
}

/** Every batch of one product, with its quantity and expiry state. Needs `inventory.view`. `today` and `soonDays` are for tests and screens. */
export async function listProductBatches(
  store: BatchStore, scope: Scope, productId: string, options: { today?: string; soonDays?: number } = {},
): Promise<ProductBatches> {
  const today = dayOf(options.today);
  const soonDays = cleanSoonDays(options.soonDays);
  return readOnly(store, scope, async (r) => {
    if (typeof productId !== "string" || productId === "") throw fail("product_not_found");
    const product = await r.get("products", productId);
    if (product === undefined) throw fail("product_not_found");
    const totals = new Map<string, number>();
    for (const b of await everything(r, "inventory_balances", { product_id: productId })) totals.set(text(b["batch_id"]), (totals.get(text(b["batch_id"])) ?? 0) + Number(b["quantity"]));
    const batches = (await everything(r, "batches", { product_id: productId }))
      .map((row) => batchOf(row, totals.get(text(row["id"])) ?? 0, today, soonDays))
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.batchNo.localeCompare(b.batchNo) || a.id.localeCompare(b.id));
    return { productId, productName: text(product["name"]), sku: text(product["sku"]), baseUnit: text(product["base_unit"]), batches };
  });
}

export interface ExpiringBatch extends BatchInfo {
  productName: string;
  sku: string;
  baseUnit: string;
}
export interface ExpiryOverview {
  /** Batches that still have stock and match the search and the state, first to expire first, cut at `limit`. */
  items: ExpiringBatch[];
  /** How many match (before the cut). */
  total: number;
  /** Batches WITH stock at each state, for the search (before the state filter), for the filter buttons. */
  counts: Record<ExpiryState, number>;
  /** Units of stock at each state, for the same batches. */
  quantities: Record<ExpiryState, number>;
}

/**
 * The expiry picture of the whole stock: only batches with quantity above zero (an empty batch has nothing to lose), expired ones first.
 * `state` keeps one state; `query` matches a product name, code or batch number (every word). An inactive PRODUCT's stock is included.
 * Needs `inventory.view`.
 */
export async function listExpiryOverview(
  store: BatchStore, scope: Scope, options: { today?: string; soonDays?: number; state?: ExpiryStateFilter; query?: string; limit?: number } = {},
): Promise<ExpiryOverview> {
  const today = dayOf(options.today);
  const soonDays = cleanSoonDays(options.soonDays);
  const state = options.state ?? "all";
  const limit = options.limit ?? 200;
  if (state !== "all" && !["expired", "soon", "valid"].includes(state)) throw fail("filter_invalid");
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > BATCHES_LIST_MAX) throw fail("filter_invalid");
  const words = foldForSearch(options.query ?? "") === "" ? [] : foldForSearch(options.query ?? "").split(" ");
  return readOnly(store, scope, async (r) => {
    const totals = new Map<string, number>();
    for (const b of await everything(r, "inventory_balances")) totals.set(text(b["batch_id"]), (totals.get(text(b["batch_id"])) ?? 0) + Number(b["quantity"]));
    const products = new Map((await everything(r, "products")).map((p) => [text(p["id"]), p]));
    const counts: Record<ExpiryState, number> = { expired: 0, soon: 0, valid: 0 };
    const quantities: Record<ExpiryState, number> = { expired: 0, soon: 0, valid: 0 };
    const matching: ExpiringBatch[] = [];
    for (const row of await everything(r, "batches")) {
      const quantity = totals.get(text(row["id"])) ?? 0;
      if (quantity <= 0) continue;
      const product = products.get(text(row["product_id"]));
      if (product === undefined) continue;
      if (words.length > 0) {
        const haystack = foldForSearch(`${text(product["name"])} ${text(product["sku"])} ${text(row["batch_no"])}`);
        if (!words.every((w) => haystack.includes(w))) continue;
      }
      const info = batchOf(row, quantity, today, soonDays);
      counts[info.expiry.state] += 1;
      quantities[info.expiry.state] += quantity;
      matching.push({ ...info, productName: text(product["name"]), sku: text(product["sku"]), baseUnit: text(product["base_unit"]) });
    }
    const found = (state === "all" ? matching : matching.filter((b) => b.expiry.state === state))
      .sort((a, b) => a.expiryDate.localeCompare(b.expiryDate) || a.productName.localeCompare(b.productName) || a.batchNo.localeCompare(b.batchNo) || a.id.localeCompare(b.id));
    return { items: found.slice(0, limit), total: found.length, counts, quantities };
  });
}
