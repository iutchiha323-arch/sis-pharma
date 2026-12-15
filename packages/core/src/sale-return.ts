// Task 4.25 — sale returns and refunds (مرتجعات البيع): one atomic, append-only return operation.
// This uses the existing sale_returns, sale_return_items, payments, cash_movements and inventory_movements tables.
// It does not edit the completed sale, its lines, its original payments, or its original stock movements.
// A return is permitted only up to the quantity sold and the net amount actually paid.
// Refunds are allocated back to the original payment methods; cash refunds need the caller's open shift.
import { splitProportionally } from "./sale-totals.ts";
import { SALE_PAYMENT_METHODS, SALE_PAYMENT_MAX, type SalePaymentMethod } from "./sale-payment.ts";
import { applyStockMovement, StockError, todayText } from "./stock.ts";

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
export interface SaleReturnStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const SALE_RETURN_PERMISSION = "sales.return";
export const SALE_RETURN_REFERENCE_TYPE = "sale_return_item";
export const SALE_RETURN_REASON_MAX = 200;
export const SALE_RETURN_LINES_MAX = 200;
const PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type SaleReturnErrorCode =
  | "request_invalid" | "invalid_id" | "reason_invalid" | "lines_invalid" | "line_invalid" | "line_duplicate"
  | "quantity_invalid" | "quantity_exceeds_available" | "quantity_total_too_large" | "source_not_available"
  | "sale_not_found" | "sale_not_completed" | "return_history_invalid" | "stock_history_invalid"
  | "refund_unavailable" | "refund_exceeds_paid" | "no_open_shift" | "forbidden" | "conflict" | "failed";

/** Fixed-code error: it never includes a sale id, customer, product, amount, reason or raw exception text. */
export class SaleReturnError extends Error {
  readonly code: SaleReturnErrorCode;
  constructor(code: SaleReturnErrorCode) {
    super(`sale return error: ${code}`);
    this.name = "SaleReturnError";
    this.code = code;
  }
}
const fail = (code: SaleReturnErrorCode): SaleReturnError => new SaleReturnError(code);
const text = (value: string | number | null | undefined): string => String(value ?? "");
const whole = (value: string | number | null | undefined): number => Number(value ?? 0);
const nullable = (value: string | number | null | undefined): string | null => value === null || value === undefined ? null : String(value);
const validId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

function dayOf(value: string | undefined): string {
  const day = value ?? todayText();
  if (!DATE.test(day)) throw fail("request_invalid");
  const [year, month, date] = day.split("-").map(Number);
  const check = new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, date ?? 0));
  if (check.toISOString().slice(0, 10) !== day) throw fail("request_invalid");
  return day;
}

function cleanReason(value: unknown): string {
  if (typeof value !== "string") throw fail("reason_invalid");
  const reason = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (reason === "" || [...reason].length > SALE_RETURN_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_invalid");
  return reason;
}

async function allRows(reader: Reader, table: string, where?: Record<string, Condition>, orderBy?: readonly { column: string; desc?: boolean }[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { ...(where ? { where } : {}), ...(orderBy ? { orderBy } : {}), limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function rowsForIds(reader: Reader, table: string, column: string, ids: readonly string[]): Promise<Row[]> {
  const rows: Row[] = [];
  for (let start = 0; start < ids.length; start += 200) {
    const group = ids.slice(start, start + 200);
    if (group.length > 0) rows.push(...await allRows(reader, table, { [column]: { op: "in", value: group } }));
  }
  return rows;
}

function mapFailure(error: unknown): SaleReturnError {
  if (error instanceof SaleReturnError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return fail(code === "forbidden" ? "forbidden" : code === "conflict" ? "conflict" : "failed");
}

// ---------- Pure quantity planner retained as the stable 4.25.1 API.
export interface SaleReturnSourceAvailability {
  readonly saleItemBatchId: string;
  readonly availableQuantity: number;
}
export interface SaleReturnSourceLineInput {
  readonly saleItemBatchId: string;
  readonly quantity: number;
}
export interface SaleReturnQuantityRequest {
  readonly available: readonly SaleReturnSourceAvailability[];
  readonly lines: readonly SaleReturnSourceLineInput[];
}
export interface SaleReturnPlanLine {
  readonly saleItemBatchId: string;
  readonly quantity: number;
  readonly remainingQuantity: number;
}
export interface SaleReturnPlan {
  readonly lines: SaleReturnPlanLine[];
  readonly totalQuantity: number;
}

/** Validates base-unit return quantities against trusted quantities read in the same transaction. */
export function planSaleReturn(request: SaleReturnQuantityRequest): SaleReturnPlan {
  if (typeof request !== "object" || request === null) throw fail("request_invalid");
  if (!Array.isArray(request.available)) throw fail("request_invalid");
  if (!Array.isArray(request.lines) || request.lines.length < 1 || request.lines.length > 10_000) throw fail("lines_invalid");
  const availableById = new Map<string, number>();
  for (const raw of request.available as readonly unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("request_invalid");
    const row = raw as Record<string, unknown>;
    if (!validId(row["saleItemBatchId"]) || typeof row["availableQuantity"] !== "number"
      || !Number.isSafeInteger(row["availableQuantity"]) || row["availableQuantity"] < 0) throw fail("request_invalid");
    if (availableById.has(row["saleItemBatchId"])) throw fail("request_invalid");
    availableById.set(row["saleItemBatchId"], row["availableQuantity"]);
  }
  const seen = new Set<string>();
  const out: SaleReturnPlanLine[] = [];
  let total = 0;
  for (const raw of request.lines as readonly unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("line_invalid");
    const line = raw as Record<string, unknown>;
    const id = line["saleItemBatchId"];
    const quantity = line["quantity"];
    if (!validId(id)) throw fail("line_invalid");
    if (seen.has(id)) throw fail("line_duplicate");
    seen.add(id);
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) throw fail("quantity_invalid");
    const availableQuantity = availableById.get(id);
    if (availableQuantity === undefined || availableQuantity === 0) throw fail("source_not_available");
    if (quantity > availableQuantity) throw fail("quantity_exceeds_available");
    total += quantity;
    if (!Number.isSafeInteger(total)) throw fail("quantity_total_too_large");
    out.push({ saleItemBatchId: id, quantity, remainingQuantity: availableQuantity - quantity });
  }
  return { lines: out, totalQuantity: total };
}

export interface SaleReturnRefundCapacity { readonly method: SalePaymentMethod; readonly availableAmount: number }
export interface SaleReturnRefundLine { readonly method: SalePaymentMethod; readonly amount: number }
export interface SaleReturnRefundPlan { readonly total: number; readonly lines: SaleReturnRefundLine[] }

/** Allocates the return amount back to methods actually used and not already refunded; no method can exceed its net paid amount. */
export function planSaleRefund(total: number, capacities: readonly SaleReturnRefundCapacity[]): SaleReturnRefundPlan {
  if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0 || total > SALE_PAYMENT_MAX || !Array.isArray(capacities)) throw fail("request_invalid");
  const byMethod = new Map<SalePaymentMethod, number>();
  for (const raw of capacities as readonly unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("request_invalid");
    const row = raw as Record<string, unknown>;
    const method = row["method"];
    const amount = row["availableAmount"];
    if (typeof method !== "string" || !(SALE_PAYMENT_METHODS as readonly string[]).includes(method)
      || typeof amount !== "number" || !Number.isSafeInteger(amount) || amount < 0 || amount > SALE_PAYMENT_MAX) throw fail("request_invalid");
    const key = method as SalePaymentMethod;
    if (byMethod.has(key)) throw fail("request_invalid");
    byMethod.set(key, amount);
  }
  if (total === 0) return { total, lines: [] };
  let available = 0;
  for (const amount of byMethod.values()) available += amount;
  if (!Number.isSafeInteger(available) || available < total) throw fail(available === 0 ? "refund_unavailable" : "refund_exceeds_paid");
  let remaining = total;
  const lines: SaleReturnRefundLine[] = [];
  for (const [method, capacity] of byMethod) {
    if (remaining === 0) break;
    const amount = Math.min(capacity, remaining);
    if (amount > 0) lines.push({ method, amount });
    remaining -= amount;
  }
  if (remaining !== 0) throw fail("refund_exceeds_paid");
  return { total, lines };
}

// ---------- Store read model.
export interface SaleReturnAvailableItem {
  saleItemId: string;
  productId: string;
  soldQuantity: number;
  returnedQuantity: number;
  availableQuantity: number;
  returnableAmount: number;
  returnedAmount: number;
  availableAmount: number;
}
export interface SaleReturnAvailability {
  saleId: string;
  invoiceNo: string;
  items: SaleReturnAvailableItem[];
  refundableAmount: number;
  refundableByMethod: SaleReturnRefundCapacity[];
}

interface SaleState {
  sale: Row;
  saleItems: Row[];
  sources: Row[];
  previousReturnHeaders: Row[];
  previousReturnItems: Row[];
  payments: Row[];
}

async function readSaleState(reader: Reader, saleId: string): Promise<SaleState> {
  const sale = await reader.get("sales", saleId);
  if (sale === undefined) throw fail("sale_not_found");
  if (sale["status"] !== "completed") throw fail("sale_not_completed");
  const saleItems = await allRows(reader, "sale_items", { sale_id: saleId }, [{ column: "created_at" }, { column: "id" }]);
  if (saleItems.length < 1 || saleItems.length > SALE_RETURN_LINES_MAX) throw fail("return_history_invalid");
  const itemIds = saleItems.map((row) => text(row["id"]));
  const sources = await rowsForIds(reader, "sale_item_batches", "sale_item_id", itemIds);
  const sourceIds = new Set(sources.map((row) => text(row["id"])));
  if (sources.length < 1) throw fail("return_history_invalid");
  const previousReturnHeaders = (await allRows(reader, "sale_returns", { sale_id: saleId }, [{ column: "created_at" }, { column: "id" }]))
    .filter((row) => row["status"] === "completed");
  const returnIds = previousReturnHeaders.map((row) => text(row["id"]));
  const previousReturnItems = await rowsForIds(reader, "sale_return_items", "sale_return_id", returnIds);
  for (const row of previousReturnItems) if (!sourceIds.has(text(row["sale_item_batch_id"]))) throw fail("return_history_invalid");
  const payments = await allRows(reader, "payments", { sale_id: saleId }, [{ column: "created_at" }, { column: "id" }]);
  return { sale, saleItems, sources, previousReturnHeaders, previousReturnItems, payments };
}

interface ReturnAccounting {
  readonly itemById: Map<string, Row>;
  readonly sourceById: Map<string, Row>;
  readonly sourcesByItem: Map<string, Row[]>;
  readonly returnedBySource: Map<string, number>;
  readonly returnedQtyByItem: Map<string, number>;
  readonly returnedAmountByItem: Map<string, number>;
  readonly returnableAmountByItem: Map<string, number>;
  readonly availableBySource: SaleReturnSourceAvailability[];
  readonly returnedTotal: number;
}

function floorShare(total: number, through: number, denominator: number): number {
  if (![total, through, denominator].every(Number.isSafeInteger) || total < 0 || through < 0 || denominator < 1 || through > denominator) throw fail("return_history_invalid");
  return Number((BigInt(total) * BigInt(through)) / BigInt(denominator));
}

function accountingOf(state: SaleState): ReturnAccounting {
  const itemById = new Map(state.saleItems.map((row) => [text(row["id"]), row]));
  const sourceById = new Map(state.sources.map((row) => [text(row["id"]), row]));
  const sourcesByItem = new Map<string, Row[]>();
  const soldByBatch = new Map<string, number>();
  for (const source of state.sources) {
    const itemId = text(source["sale_item_id"]);
    const item = itemById.get(itemId);
    const quantity = whole(source["quantity"]);
    const batchId = text(source["batch_id"]);
    if (item === undefined || !validId(source["id"]) || !Number.isSafeInteger(quantity) || quantity < 1 || !validId(batchId)) throw fail("return_history_invalid");
    const list = sourcesByItem.get(itemId) ?? [];
    list.push(source);
    sourcesByItem.set(itemId, list);
    soldByBatch.set(batchId, (soldByBatch.get(batchId) ?? 0) + quantity);
  }
  for (const [itemId, item] of itemById) {
    const sourced = (sourcesByItem.get(itemId) ?? []).reduce((sum, row) => sum + whole(row["quantity"]), 0);
    if (!Number.isSafeInteger(sourced) || sourced !== whole(item["quantity"])) throw fail("return_history_invalid");
  }
  for (const rows of sourcesByItem.values()) rows.sort((a, b) => whole(a["created_at"]) - whole(b["created_at"]) || text(a["id"]).localeCompare(text(b["id"])));

  // Rebuild invoice-discount shares exactly as computeSaleTotals did; sale_items.line_total does not include that share.
  const lineDiscounts = state.saleItems.reduce((sum, row) => sum + whole(row["discount"]), 0);
  const saleDiscount = whole(state.sale["discount"]);
  if (!Number.isSafeInteger(lineDiscounts) || saleDiscount < lineDiscounts) throw fail("return_history_invalid");
  const invoiceDiscount = saleDiscount - lineDiscounts;
  const weights = state.saleItems.map((row) => whole(row["unit_quantity"]) * whole(row["unit_price"]) - whole(row["discount"]));
  let shares: number[];
  try { shares = splitProportionally(invoiceDiscount, weights); }
  catch { throw fail("return_history_invalid"); }
  const returnableAmountByItem = new Map<string, number>();
  let effectiveTotal = 0;
  for (const [index, item] of state.saleItems.entries()) {
    const id = text(item["id"]);
    const quantity = whole(item["quantity"]);
    const lineTotal = whole(item["line_total"]);
    const gross = whole(item["unit_quantity"]) * whole(item["unit_price"]);
    const discount = whole(item["discount"]);
    const tax = whole(item["tax"]);
    const share = shares[index] ?? -1;
    if (!Number.isSafeInteger(quantity) || quantity < 1 || ![gross, lineTotal, discount, tax, share].every(Number.isSafeInteger)
      || lineTotal !== gross - discount + tax || share < 0 || share > gross - discount) throw fail("return_history_invalid");
    const value = lineTotal - share;
    if (!Number.isSafeInteger(value) || value < 0) throw fail("return_history_invalid");
    returnableAmountByItem.set(id, value);
    effectiveTotal += value;
  }
  if (!Number.isSafeInteger(effectiveTotal) || effectiveTotal !== whole(state.sale["total"])) throw fail("return_history_invalid");

  const returnHeaderById = new Map(state.previousReturnHeaders.map((row) => [text(row["id"]), row]));
  const itemAmountByReturn = new Map<string, number>();
  const itemCountByReturn = new Map<string, number>();
  const returnedBySource = new Map<string, number>();
  const returnedQtyByItem = new Map<string, number>();
  const returnedAmountByItem = new Map<string, number>();
  for (const row of state.previousReturnItems) {
    const headerId = text(row["sale_return_id"]);
    if (!returnHeaderById.has(headerId)) throw fail("return_history_invalid");
    const sourceId = text(row["sale_item_batch_id"]);
    const source = sourceById.get(sourceId);
    if (source === undefined) throw fail("return_history_invalid");
    const itemId = text(source["sale_item_id"]);
    const quantity = whole(row["quantity"]);
    const amount = whole(row["amount"]);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(amount) || amount < 0) throw fail("return_history_invalid");
    returnedBySource.set(sourceId, (returnedBySource.get(sourceId) ?? 0) + quantity);
    returnedQtyByItem.set(itemId, (returnedQtyByItem.get(itemId) ?? 0) + quantity);
    returnedAmountByItem.set(itemId, (returnedAmountByItem.get(itemId) ?? 0) + amount);
    itemAmountByReturn.set(headerId, (itemAmountByReturn.get(headerId) ?? 0) + amount);
    itemCountByReturn.set(headerId, (itemCountByReturn.get(headerId) ?? 0) + 1);
  }
  let returnedTotal = 0;
  for (const [headerId, header] of returnHeaderById) {
    const total = whole(header["total"]);
    if (!Number.isSafeInteger(total) || total < 0 || (itemCountByReturn.get(headerId) ?? 0) < 1 || (itemAmountByReturn.get(headerId) ?? 0) !== total) {
      throw fail("return_history_invalid");
    }
    returnedTotal += total;
  }
  if (!Number.isSafeInteger(returnedTotal) || returnedTotal > whole(state.sale["total"])) throw fail("return_history_invalid");
  for (const [itemId, item] of itemById) {
    const qty = returnedQtyByItem.get(itemId) ?? 0;
    const amount = returnedAmountByItem.get(itemId) ?? 0;
    const sold = whole(item["quantity"]);
    if (qty > sold || amount !== floorShare(returnableAmountByItem.get(itemId) ?? 0, qty, sold)) throw fail("return_history_invalid");
  }
  const availableBySource: SaleReturnSourceAvailability[] = [];
  for (const [sourceId, source] of sourceById) {
    const sold = whole(source["quantity"]);
    const returned = returnedBySource.get(sourceId) ?? 0;
    if (returned > sold) throw fail("return_history_invalid");
    availableBySource.push({ saleItemBatchId: sourceId, availableQuantity: sold - returned });
  }
  return { itemById, sourceById, sourcesByItem, returnedBySource, returnedQtyByItem, returnedAmountByItem, returnableAmountByItem, availableBySource, returnedTotal };
}

interface SaleReturnPaymentAccounting {
  readonly capacities: SaleReturnRefundCapacity[];
  readonly netPaid: number;
}

function paymentAccounting(state: SaleState): SaleReturnPaymentAccounting {
  const incoming = new Map<SalePaymentMethod, number>();
  const outgoing = new Map<SalePaymentMethod, number>();
  for (const payment of state.payments) {
    if (payment["status"] !== "posted") continue;
    const methodValue = text(payment["method"]);
    if (!(SALE_PAYMENT_METHODS as readonly string[]).includes(methodValue)) throw fail("return_history_invalid");
    const method = methodValue as SalePaymentMethod;
    const amount = whole(payment["amount"]);
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > SALE_PAYMENT_MAX) throw fail("return_history_invalid");
    const target = payment["direction"] === "in" ? incoming : payment["direction"] === "out" ? outgoing : undefined;
    if (target === undefined) throw fail("return_history_invalid");
    target.set(method, (target.get(method) ?? 0) + amount);
  }
  const paid = [...incoming.values()].reduce((sum, amount) => sum + amount, 0);
  const refunded = [...outgoing.values()].reduce((sum, amount) => sum + amount, 0);
  if (!Number.isSafeInteger(paid) || !Number.isSafeInteger(refunded) || paid > whole(state.sale["total"]) || refunded > paid) throw fail("return_history_invalid");
  const capacities = SALE_PAYMENT_METHODS.map((method) => {
    const availableAmount = (incoming.get(method) ?? 0) - (outgoing.get(method) ?? 0);
    if (availableAmount < 0) throw fail("return_history_invalid");
    return { method, availableAmount };
  }).filter((row) => row.availableAmount > 0);
  const netPaid = paid - refunded;
  if (!Number.isSafeInteger(netPaid) || netPaid > whole(state.sale["total"]) - state.previousReturnHeaders.reduce((sum, row) => sum + whole(row["total"]), 0)) {
    throw fail("return_history_invalid");
  }
  return { capacities, netPaid };
}

function availabilityFrom(state: SaleState, accounting: ReturnAccounting): SaleReturnAvailability {
  const items = state.saleItems.map((item): SaleReturnAvailableItem => {
    const id = text(item["id"]);
    const soldQuantity = whole(item["quantity"]);
    const returnedQuantity = accounting.returnedQtyByItem.get(id) ?? 0;
    const returnedAmount = accounting.returnedAmountByItem.get(id) ?? 0;
    const returnableAmount = accounting.returnableAmountByItem.get(id) ?? 0;
    const availableQuantity = soldQuantity - returnedQuantity;
    return {
      saleItemId: id, productId: text(item["product_id"]), soldQuantity, returnedQuantity, availableQuantity,
      returnableAmount, returnedAmount, availableAmount: returnableAmount - returnedAmount,
    };
  });
  const payment = paymentAccounting(state);
  const outstanding = Math.max(0, whole(state.sale["total"]) - accounting.returnedTotal - payment.netPaid);
  const stillReturnable = items.reduce((sum, item) => sum + item.availableAmount, 0);
  const refundableAmount = Math.min(payment.netPaid, Math.max(0, stillReturnable - outstanding));
  return {
    saleId: text(state.sale["id"]), invoiceNo: text(state.sale["invoice_no"]), items,
    refundableAmount, refundableByMethod: payment.capacities,
  };
}

/** Reads remaining quantities and paid/refundable amounts for a completed sale. Requires sales.return. */
export async function listSaleReturnAvailability(store: SaleReturnStore, scope: Scope, saleId: string): Promise<SaleReturnAvailability> {
  if (!validId(saleId)) throw fail("invalid_id");
  let reason: SaleReturnError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try {
        reader.require(SALE_RETURN_PERMISSION);
        const state = await readSaleState(reader, saleId);
        return availabilityFrom(state, accountingOf(state));
      } catch (error) {
        if (error instanceof SaleReturnError) reason = error;
        throw error;
      }
    });
  } catch (error) {
    if (reason) throw reason;
    throw mapFailure(error);
  }
}

export interface SaleReturnLineInput { readonly saleItemId: string; readonly quantity: number }
export interface NewSaleReturn {
  readonly saleId: string;
  readonly lines: readonly SaleReturnLineInput[];
  readonly reason: string;
}
export interface SaleReturnSavedLine {
  readonly saleItemId: string;
  readonly saleItemBatchId: string;
  readonly batchId: string;
  readonly quantity: number;
  readonly amount: number;
}
export interface SaleReturnResult {
  readonly saleReturnId: string;
  readonly saleId: string;
  readonly invoiceNo: string;
  readonly businessDate: string;
  readonly total: number;
  /** Part of this return that offsets the still-unpaid invoice balance. */
  readonly debtReduced: number;
  readonly units: number;
  readonly lines: SaleReturnSavedLine[];
  readonly refunds: SaleReturnRefundLine[];
  readonly movementCount: number;
}
export interface SaleReturnOptions { readonly today?: string }

interface PlannedMovement { productId: string; batchId: string; locationId: string | null; quantity: number }

function returnStockPlan(
  saleId: string, saleItems: readonly Row[], sources: readonly Row[], previousItems: readonly Row[], previousMovements: readonly Row[], originalMovements: readonly Row[],
  plannedLines: readonly SaleReturnPlanLine[],
): Map<string, PlannedMovement[]> {
  const sourceById = new Map(sources.map((row) => [text(row["id"]), row]));
  const itemById = new Map(saleItems.map((row) => [text(row["id"]), row]));
  const originalCapacity = new Map<string, { productId: string; batchId: string; locationId: string | null; sold: number; remaining: number }>();
  const keyOf = (batchId: string, locationId: string | null): string => `${batchId}\u0000${locationId ?? ""}`;
  const soldByBatch = new Map<string, number>();
  const productByBatch = new Map<string, string>();
  for (const row of sources) {
    const batchId = text(row["batch_id"]);
    const quantity = whole(row["quantity"]);
    const item = itemById.get(text(row["sale_item_id"]));
    const productId = item === undefined ? "" : text(item["product_id"]);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || productId === "") throw fail("stock_history_invalid");
    const knownProduct = productByBatch.get(batchId);
    if (knownProduct !== undefined && knownProduct !== productId) throw fail("stock_history_invalid");
    productByBatch.set(batchId, productId);
    soldByBatch.set(batchId, (soldByBatch.get(batchId) ?? 0) + quantity);
  }
  for (const movement of originalMovements) {
    if (movement["type"] !== "sale" || movement["reference_type"] !== "sale" || text(movement["reference_id"]) !== saleId) continue;
    const quantity = whole(movement["quantity"]);
    if (!Number.isSafeInteger(quantity) || quantity >= 0) throw fail("stock_history_invalid");
    const batchId = text(movement["batch_id"]);
    const locationId = nullable(movement["location_id"]);
    const productId = text(movement["product_id"]);
    const expectedProductId = productByBatch.get(batchId);
    if (expectedProductId !== undefined && expectedProductId !== productId) throw fail("stock_history_invalid");
    const key = keyOf(batchId, locationId);
    const row = originalCapacity.get(key) ?? { productId, batchId, locationId, sold: 0, remaining: 0 };
    if (row.productId !== productId) throw fail("stock_history_invalid");
    row.sold += -quantity;
    row.remaining += -quantity;
    originalCapacity.set(key, row);
  }
  const movementSoldByBatch = new Map<string, number>();
  for (const row of originalCapacity.values()) movementSoldByBatch.set(row.batchId, (movementSoldByBatch.get(row.batchId) ?? 0) + row.sold);
  for (const [batchId, quantity] of soldByBatch) if ((movementSoldByBatch.get(batchId) ?? 0) !== quantity) throw fail("stock_history_invalid");
  for (const [batchId, quantity] of movementSoldByBatch) if ((soldByBatch.get(batchId) ?? 0) !== quantity) throw fail("stock_history_invalid");

  const previousItemById = new Map(previousItems.map((row) => [text(row["id"]), row]));
  const movementTotalByItem = new Map<string, number>();
  for (const movement of previousMovements) {
    if (movement["type"] !== "return_in" || movement["reference_type"] !== SALE_RETURN_REFERENCE_TYPE) throw fail("stock_history_invalid");
    const returnItemId = text(movement["reference_id"]);
    const returnItem = previousItemById.get(returnItemId);
    if (returnItem === undefined) throw fail("stock_history_invalid");
    const source = sourceById.get(text(returnItem["sale_item_batch_id"]));
    const batchId = text(movement["batch_id"]);
    const quantity = whole(movement["quantity"]);
    if (source === undefined || text(source["batch_id"]) !== batchId || !Number.isSafeInteger(quantity) || quantity < 1) throw fail("stock_history_invalid");
    const locationId = nullable(movement["location_id"]);
    const slot = originalCapacity.get(keyOf(batchId, locationId));
    if (slot === undefined || slot.remaining < quantity) throw fail("stock_history_invalid");
    slot.remaining -= quantity;
    movementTotalByItem.set(returnItemId, (movementTotalByItem.get(returnItemId) ?? 0) + quantity);
  }
  for (const item of previousItems) {
    if ((movementTotalByItem.get(text(item["id"])) ?? 0) !== whole(item["quantity"])) throw fail("stock_history_invalid");
  }

  const movementsBySource = new Map<string, PlannedMovement[]>();
  for (const line of plannedLines) {
    const source = sourceById.get(line.saleItemBatchId);
    if (source === undefined) throw fail("stock_history_invalid");
    const batchId = text(source["batch_id"]);
    const sourceItem = itemById.get(text(source["sale_item_id"]));
    const productId = sourceItem === undefined ? "" : text(sourceItem["product_id"]);
    if (productId === "") throw fail("stock_history_invalid");
    const slots = [...originalCapacity.values()].filter((row) => row.batchId === batchId && row.remaining > 0)
      .sort((a, b) => (a.locationId ?? "").localeCompare(b.locationId ?? ""));
    let left = line.quantity;
    const parts: PlannedMovement[] = [];
    for (const slot of slots) {
      if (left === 0) break;
      const take = Math.min(left, slot.remaining);
      if (take > 0) {
        slot.remaining -= take;
        parts.push({ productId, batchId, locationId: slot.locationId, quantity: take });
        left -= take;
      }
    }
    if (left !== 0) throw fail("stock_history_invalid");
    movementsBySource.set(line.saleItemBatchId, parts);
  }
  return movementsBySource;
}

function prepareSourceLines(input: NewSaleReturn, state: SaleState, accounting: ReturnAccounting): SaleReturnPlanLine[] {
  if (!Array.isArray(input.lines) || input.lines.length < 1 || input.lines.length > SALE_RETURN_LINES_MAX) throw fail("lines_invalid");
  const selected = new Set<string>();
  const sourceRequests: SaleReturnSourceLineInput[] = [];
  for (const raw of input.lines as readonly unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("line_invalid");
    const line = raw as Record<string, unknown>;
    const itemId = line["saleItemId"];
    const quantity = line["quantity"];
    if (!validId(itemId)) throw fail("line_invalid");
    if (selected.has(itemId)) throw fail("line_duplicate");
    selected.add(itemId);
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) throw fail("quantity_invalid");
    const item = accounting.itemById.get(itemId);
    if (item === undefined) throw fail("source_not_available");
    const sources = accounting.sourcesByItem.get(itemId) ?? [];
    const available = sources.reduce((sum, source) => sum + whole(source["quantity"]) - (accounting.returnedBySource.get(text(source["id"])) ?? 0), 0);
    if (quantity > available) throw fail("quantity_exceeds_available");
    let remaining = quantity;
    for (const source of sources) {
      if (remaining === 0) break;
      const availableForSource = whole(source["quantity"]) - (accounting.returnedBySource.get(text(source["id"])) ?? 0);
      const take = Math.min(remaining, availableForSource);
      if (take > 0) {
        sourceRequests.push({ saleItemBatchId: text(source["id"]), quantity: take });
        remaining -= take;
      }
    }
    if (remaining !== 0) throw fail("return_history_invalid");
  }
  const availableBySource = accounting.availableBySource;
  return planSaleReturn({ available: availableBySource, lines: sourceRequests }).lines;
}

function amountsForPlan(state: SaleState, accounting: ReturnAccounting, plan: readonly SaleReturnPlanLine[]): { lines: SaleReturnSavedLine[]; total: number; units: number } {
  const cumulativeByItem = new Map(accounting.returnedQtyByItem);
  const lines: SaleReturnSavedLine[] = [];
  let total = 0;
  let units = 0;
  for (const row of plan) {
    const source = accounting.sourceById.get(row.saleItemBatchId);
    if (source === undefined) throw fail("return_history_invalid");
    const itemId = text(source["sale_item_id"]);
    const item = accounting.itemById.get(itemId);
    if (item === undefined) throw fail("return_history_invalid");
    const soldQuantity = whole(item["quantity"]);
    const cumulative = cumulativeByItem.get(itemId) ?? 0;
    const value = accounting.returnableAmountByItem.get(itemId);
    if (value === undefined) throw fail("return_history_invalid");
    const amount = floorShare(value, cumulative + row.quantity, soldQuantity) - floorShare(value, cumulative, soldQuantity);
    if (!Number.isSafeInteger(amount) || amount < 0) throw fail("return_history_invalid");
    cumulativeByItem.set(itemId, cumulative + row.quantity);
    total += amount;
    units += row.quantity;
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(units)) throw fail("quantity_total_too_large");
    lines.push({ saleItemId: itemId, saleItemBatchId: row.saleItemBatchId, batchId: text(source["batch_id"]), quantity: row.quantity, amount });
  }
  return { lines, total, units };
}

/** Saves the return document, restores its original batches/locations, refunds paid methods, and appends the audit event in ONE transaction. */
export async function createSaleReturn(
  store: SaleReturnStore, scope: Scope, input: NewSaleReturn, options: SaleReturnOptions = {},
): Promise<SaleReturnResult> {
  if (typeof input !== "object" || input === null || !validId(input.saleId)) throw fail("invalid_id");
  const reason = cleanReason(input.reason);
  const today = dayOf(options.today);
  let knownReason: SaleReturnError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(SALE_RETURN_PERMISSION);
        const state = await readSaleState(tx, input.saleId);
        const accounting = accountingOf(state);
        const plan = prepareSourceLines(input, state, accounting);
        const amounts = amountsForPlan(state, accounting, plan);
        const paymentState = paymentAccounting(state);
        const outstandingBefore = whole(state.sale["total"]) - accounting.returnedTotal - paymentState.netPaid;
        if (!Number.isSafeInteger(outstandingBefore) || outstandingBefore < 0) throw fail("return_history_invalid");
        const debtReduced = Math.min(amounts.total, outstandingBefore);
        const refundDue = amounts.total - debtReduced;
        const refunds = planSaleRefund(refundDue, paymentState.capacities);
        let shiftId: string | null = null;
        if (refunds.lines.some((line) => line.method === "cash")) {
          if (!tx.can("shifts.open")) throw fail("no_open_shift");
          const shift = (await tx.list("shifts", { where: { user_id: scope.userId, status: "open" }, limit: 1 }))[0];
          if (shift === undefined) throw fail("no_open_shift");
          shiftId = text(shift["id"]);
        }
        const originalMovements = await allRows(tx, "inventory_movements", {
          type: "sale", reference_type: "sale", reference_id: input.saleId,
        }, [{ column: "created_at" }, { column: "id" }]);
        const returnItemIds = state.previousReturnItems.map((row) => text(row["id"]));
        const previousMovements = await rowsForIds(tx, "inventory_movements", "reference_id", returnItemIds);
        const relevantPreviousMovements = previousMovements.filter((row) => row["reference_type"] === SALE_RETURN_REFERENCE_TYPE);
        if (relevantPreviousMovements.length !== previousMovements.length) throw fail("stock_history_invalid");
        const stockPlan = returnStockPlan(input.saleId, state.saleItems, state.sources, state.previousReturnItems, relevantPreviousMovements, originalMovements, plan);

        const saleReturnId = await tx.insert("sale_returns", {
          sale_id: input.saleId, shift_id: shiftId, business_date: today, total: 0, status: "draft", reason,
        });
        let movementCount = 0;
        for (const line of amounts.lines) {
          const returnItemId = await tx.insert("sale_return_items", {
            sale_return_id: saleReturnId, sale_item_batch_id: line.saleItemBatchId, quantity: line.quantity, amount: line.amount,
          });
          const moves = stockPlan.get(line.saleItemBatchId) ?? [];
          for (const movement of moves) {
            await applyStockMovement(tx, {
              productId: movement.productId, batchId: movement.batchId, locationId: movement.locationId,
              type: "return_in", quantity: movement.quantity, referenceType: SALE_RETURN_REFERENCE_TYPE, referenceId: returnItemId,
            }, { today });
            movementCount += 1;
          }
        }
        for (const refund of refunds.lines) {
          const paymentId = await tx.insert("payments", {
            direction: "out", method: refund.method, amount: refund.amount, sale_id: input.saleId,
            customer_id: nullable(state.sale["customer_id"]), shift_id: shiftId, status: "posted",
          });
          if (refund.method === "cash") {
            if (shiftId === null) throw fail("no_open_shift");
            await tx.insert("cash_movements", { shift_id: shiftId, payment_id: paymentId, type: "refund", amount: -refund.amount, reason: "مرتجع بيع" });
          }
        }
        await tx.update("sale_returns", saleReturnId, { total: amounts.total, status: "completed" });
        await tx.audit({
          action: "sale.return", entityType: "sale_return", entityId: saleReturnId,
          metadata: { lines: String(amounts.lines.length), units: String(amounts.units), movements: String(movementCount), payments: String(refunds.lines.length) },
        });
        return {
          saleReturnId, saleId: input.saleId, invoiceNo: text(state.sale["invoice_no"]), businessDate: today,
          total: amounts.total, debtReduced, units: amounts.units, lines: amounts.lines, refunds: refunds.lines, movementCount,
        };
      } catch (error) {
        if (error instanceof SaleReturnError) knownReason = error;
        else if (error instanceof StockError) knownReason = fail(error.code === "conflict" ? "conflict" : error.code === "forbidden" ? "forbidden" : "stock_history_invalid");
        throw error;
      }
    }, { action: "sale.return", entityType: "sale_return" });
  } catch (error) {
    if (knownReason) throw knownReason;
    throw mapFailure(error);
  }
}
