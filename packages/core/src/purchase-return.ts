// Task 4.26 — supplier purchase returns (مرتجعات المشتريات).
// One atomic, append-only operation: purchase-return document + return_out stock movements + audit.
// It never edits the posted purchase invoice, its lines, batches, costs, or original receipt movements.
// Supplier balances, payable adjustments and cash/bank settlement remain in the finance phases 5.9 / 5.12.
import { splitProportionally } from "./sale-totals.ts";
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
export interface PurchaseReturnStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const PURCHASE_RETURN_PERMISSION = "purchases.return";
export const PURCHASE_RETURN_REFERENCE_TYPE = "purchase_return_item";
export const PURCHASE_RETURN_REASON_MAX = 200;
export const PURCHASE_RETURN_LINES_MAX = 200;
const PAGE = 1000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export type PurchaseReturnErrorCode =
  | "request_invalid" | "invalid_id" | "reason_invalid" | "lines_invalid" | "line_invalid" | "line_duplicate"
  | "quantity_invalid" | "quantity_exceeds_available" | "source_not_available" | "stock_unavailable"
  | "purchase_not_found" | "purchase_not_completed" | "return_history_invalid" | "stock_history_invalid"
  | "forbidden" | "conflict" | "failed";
export class PurchaseReturnError extends Error {
  readonly code: PurchaseReturnErrorCode;
  constructor(code: PurchaseReturnErrorCode) {
    super(`purchase return error: ${code}`); // never include user-supplied text or amounts
    this.name = "PurchaseReturnError";
    this.code = code;
  }
}
const fail = (code: PurchaseReturnErrorCode): PurchaseReturnError => new PurchaseReturnError(code);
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
  if (reason === "" || [...reason].length > PURCHASE_RETURN_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_invalid");
  return reason;
}
function floorShare(total: number, quantity: number, wholeQuantity: number): number {
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(quantity) || quantity < 0
    || !Number.isSafeInteger(wholeQuantity) || wholeQuantity < 1 || quantity > wholeQuantity) throw fail("return_history_invalid");
  return Number((BigInt(total) * BigInt(quantity)) / BigInt(wholeQuantity));
}
async function allRows(
  reader: Reader, table: string, where?: Record<string, Condition>, orderBy?: readonly { column: string; desc?: boolean }[],
): Promise<Row[]> {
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
function mapFailure(error: unknown): PurchaseReturnError {
  if (error instanceof PurchaseReturnError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return fail(code === "forbidden" ? "forbidden" : code === "conflict" ? "conflict" : code === "not_found" ? "purchase_not_found" : "failed");
}

export interface PurchaseReturnQuantityRequest {
  readonly available: readonly { readonly purchaseItemId: string; readonly availableQuantity: number }[];
  readonly lines: readonly { readonly purchaseItemId: string; readonly quantity: number }[];
}
export interface PurchaseReturnPlanLine {
  readonly purchaseItemId: string;
  readonly quantity: number;
  readonly remainingQuantity: number;
}
export interface PurchaseReturnPlan {
  readonly lines: readonly PurchaseReturnPlanLine[];
  readonly totalQuantity: number;
}
/** Pure quantity validation. Quantities are always BASE units; the source invoice and stock are re-read by the service. */
export function planPurchaseReturn(request: PurchaseReturnQuantityRequest): PurchaseReturnPlan {
  if (typeof request !== "object" || request === null || !Array.isArray(request.available)) throw fail("request_invalid");
  if (!Array.isArray(request.lines) || request.lines.length < 1 || request.lines.length > PURCHASE_RETURN_LINES_MAX) throw fail("lines_invalid");
  const availableById = new Map<string, number>();
  for (const raw of request.available as readonly unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("request_invalid");
    const row = raw as Record<string, unknown>;
    if (!validId(row["purchaseItemId"]) || typeof row["availableQuantity"] !== "number"
      || !Number.isSafeInteger(row["availableQuantity"]) || row["availableQuantity"] < 0) throw fail("request_invalid");
    if (availableById.has(row["purchaseItemId"])) throw fail("request_invalid");
    availableById.set(row["purchaseItemId"], row["availableQuantity"]);
  }
  const seen = new Set<string>();
  const lines: PurchaseReturnPlanLine[] = [];
  let totalQuantity = 0;
  for (const raw of request.lines as readonly unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("line_invalid");
    const row = raw as Record<string, unknown>;
    const id = row["purchaseItemId"];
    const quantity = row["quantity"];
    if (!validId(id)) throw fail("line_invalid");
    if (seen.has(id)) throw fail("line_duplicate");
    seen.add(id);
    if (typeof quantity !== "number" || !Number.isSafeInteger(quantity) || quantity < 1) throw fail("quantity_invalid");
    const availableQuantity = availableById.get(id);
    if (availableQuantity === undefined || availableQuantity === 0) throw fail("source_not_available");
    if (quantity > availableQuantity) throw fail("quantity_exceeds_available");
    totalQuantity += quantity;
    if (!Number.isSafeInteger(totalQuantity)) throw fail("quantity_invalid");
    lines.push({ purchaseItemId: id, quantity, remainingQuantity: availableQuantity - quantity });
  }
  return { lines, totalQuantity };
}

export interface PurchaseReturnAvailableItem {
  readonly purchaseItemId: string;
  readonly productId: string;
  readonly productName: string;
  readonly baseUnit: string;
  readonly batchId: string;
  readonly batchNo: string;
  readonly expiryDate: string;
  readonly purchasedQuantity: number;
  readonly returnedQuantity: number;
  readonly availableQuantity: number;
  /** Original line value after its exact share of the invoice discount, including line tax. */
  readonly returnableAmount: number;
  readonly returnedAmount: number;
  readonly availableAmount: number;
}
export interface PurchaseReturnAvailability {
  readonly purchaseId: string;
  readonly invoiceNo: string;
  readonly businessDate: string;
  readonly supplierId: string;
  readonly supplierName: string;
  readonly purchaseTotal: number;
  readonly returnedTotal: number;
  readonly items: readonly PurchaseReturnAvailableItem[];
}
interface StockSlot { readonly batchId: string; readonly productId: string; readonly locationId: string | null; quantity: number }
interface PurchaseReturnState {
  readonly purchase: Row;
  readonly supplier: Row;
  readonly items: readonly Row[];
  readonly itemById: ReadonlyMap<string, Row>;
  readonly returnedQuantityByItem: ReadonlyMap<string, number>;
  readonly returnedAmountByItem: ReadonlyMap<string, number>;
  readonly effectiveAmountByItem: ReadonlyMap<string, number>;
  readonly returnedTotal: number;
  readonly balances: readonly Row[];
  readonly productById: ReadonlyMap<string, Row>;
  readonly batchById: ReadonlyMap<string, Row>;
}

async function readPurchaseState(reader: Reader, purchaseId: string): Promise<PurchaseReturnState> {
  const purchase = await reader.get("purchases", purchaseId);
  if (purchase === undefined) throw fail("purchase_not_found");
  if (purchase["status"] !== "completed") throw fail("purchase_not_completed");
  const supplier = await reader.get("suppliers", text(purchase["supplier_id"]));
  if (supplier === undefined) throw fail("return_history_invalid");
  const items = await allRows(reader, "purchase_items", { purchase_id: purchaseId }, [{ column: "created_at" }, { column: "id" }]);
  if (items.length < 1 || items.length > PURCHASE_RETURN_LINES_MAX) throw fail("return_history_invalid");
  const itemById = new Map<string, Row>();
  const sourceKeys = new Set<string>();
  for (const item of items) {
    const id = text(item["id"]);
    const productId = text(item["product_id"]);
    const batchId = text(item["batch_id"]);
    const quantity = whole(item["quantity"]);
    const key = `${productId}\u0000${batchId}`;
    if (!validId(id) || !validId(productId) || !validId(batchId) || !Number.isSafeInteger(quantity) || quantity < 1
      || itemById.has(id) || sourceKeys.has(key)) throw fail("return_history_invalid");
    itemById.set(id, item);
    sourceKeys.add(key);
  }

  // Receipt is exactly one positive purchase_receive movement per posted invoice line.
  const originalMovements = await allRows(reader, "inventory_movements", { reference_type: "purchase", reference_id: purchaseId });
  if (originalMovements.length !== items.length) throw fail("stock_history_invalid");
  const originalByKey = new Map<string, Row>();
  for (const movement of originalMovements) {
    const key = `${text(movement["product_id"])}\u0000${text(movement["batch_id"])}`;
    if (movement["type"] !== "purchase_receive" || whole(movement["quantity"]) < 1 || originalByKey.has(key)) throw fail("stock_history_invalid");
    originalByKey.set(key, movement);
  }
  for (const item of items) {
    const key = `${text(item["product_id"])}\u0000${text(item["batch_id"])}`;
    const movement = originalByKey.get(key);
    if (movement === undefined || whole(movement["quantity"]) !== whole(item["quantity"])) throw fail("stock_history_invalid");
  }

  const headers = await allRows(reader, "purchase_returns", { purchase_id: purchaseId }, [{ column: "created_at" }, { column: "id" }]);
  // This task has no draft-edit or void workflow: any non-completed saved header is inconsistent and fails closed.
  if (headers.some((header) => header["status"] !== "completed")) throw fail("return_history_invalid");
  const headerIds = headers.map((header) => text(header["id"]));
  const previousItems = await rowsForIds(reader, "purchase_return_items", "purchase_return_id", headerIds);
  const previousItemIds = previousItems.map((row) => text(row["id"]));
  const previousMovements = await rowsForIds(reader, "inventory_movements", "reference_id", previousItemIds);
  const movementsByReturnItem = new Map<string, Row[]>();
  for (const movement of previousMovements) {
    if (movement["reference_type"] !== PURCHASE_RETURN_REFERENCE_TYPE) continue;
    const id = text(movement["reference_id"]);
    const list = movementsByReturnItem.get(id) ?? [];
    list.push(movement);
    movementsByReturnItem.set(id, list);
  }

  const purchaseDiscount = whole(purchase["discount"]);
  const lineDiscounts = items.reduce((sum, item) => sum + whole(item["discount"]), 0);
  if (!Number.isSafeInteger(purchaseDiscount) || !Number.isSafeInteger(lineDiscounts) || purchaseDiscount < lineDiscounts) throw fail("return_history_invalid");
  const invoiceDiscount = purchaseDiscount - lineDiscounts;
  const weights = items.map((item) => whole(item["unit_quantity"]) * whole(item["unit_price"]) - whole(item["discount"]));
  if (weights.some((weight) => !Number.isSafeInteger(weight) || weight < 0)) throw fail("return_history_invalid");
  let shares: number[];
  try { shares = splitProportionally(invoiceDiscount, weights); }
  catch { throw fail("return_history_invalid"); }
  const effectiveAmountByItem = new Map<string, number>();
  let effectiveTotal = 0;
  for (const [index, item] of items.entries()) {
    const id = text(item["id"]);
    const amount = whole(item["line_total"]) - (shares[index] ?? 0);
    if (!Number.isSafeInteger(amount) || amount < 0) throw fail("return_history_invalid");
    effectiveAmountByItem.set(id, amount);
    effectiveTotal += amount;
  }
  if (!Number.isSafeInteger(effectiveTotal) || effectiveTotal !== whole(purchase["total"])) throw fail("return_history_invalid");

  const headerById = new Map(headers.map((header) => [text(header["id"]), header]));
  const itemAmountByHeader = new Map<string, number>();
  const itemCountByHeader = new Map<string, number>();
  const returnedQuantityByItem = new Map<string, number>();
  const returnedAmountByItem = new Map<string, number>();
  for (const row of previousItems) {
    const returnId = text(row["purchase_return_id"]);
    const itemId = text(row["purchase_item_id"]);
    const header = headerById.get(returnId);
    const source = itemById.get(itemId);
    if (header === undefined || source === undefined || !validId(text(row["id"]))) throw fail("return_history_invalid");
    const quantity = whole(row["quantity"]);
    const amount = whole(row["amount"]);
    const before = returnedQuantityByItem.get(itemId) ?? 0;
    const originalQuantity = whole(source["quantity"]);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || !Number.isSafeInteger(amount) || amount < 0
      || before + quantity > originalQuantity) throw fail("return_history_invalid");
    const effectiveAmount = effectiveAmountByItem.get(itemId);
    if (effectiveAmount === undefined) throw fail("return_history_invalid");
    const expectedAmount = floorShare(effectiveAmount, before + quantity, originalQuantity) - floorShare(effectiveAmount, before, originalQuantity);
    if (amount !== expectedAmount) throw fail("return_history_invalid");
    const movements = movementsByReturnItem.get(text(row["id"])) ?? [];
    let moved = 0;
    for (const movement of movements) {
      const signed = whole(movement["quantity"]);
      if (movement["type"] !== "return_out" || signed >= 0 || text(movement["product_id"]) !== text(source["product_id"])
        || text(movement["batch_id"]) !== text(source["batch_id"])) throw fail("stock_history_invalid");
      moved += -signed;
    }
    if (!Number.isSafeInteger(moved) || moved !== quantity) throw fail("stock_history_invalid");
    returnedQuantityByItem.set(itemId, before + quantity);
    returnedAmountByItem.set(itemId, (returnedAmountByItem.get(itemId) ?? 0) + amount);
    itemAmountByHeader.set(returnId, (itemAmountByHeader.get(returnId) ?? 0) + amount);
    itemCountByHeader.set(returnId, (itemCountByHeader.get(returnId) ?? 0) + 1);
  }
  let returnedTotal = 0;
  for (const [id, header] of headerById) {
    const total = whole(header["total"]);
    if (!Number.isSafeInteger(total) || total < 0 || (itemCountByHeader.get(id) ?? 0) < 1 || (itemAmountByHeader.get(id) ?? 0) !== total) {
      throw fail("return_history_invalid");
    }
    returnedTotal += total;
  }
  if (!Number.isSafeInteger(returnedTotal) || returnedTotal > whole(purchase["total"])) throw fail("return_history_invalid");
  for (const item of items) {
    const id = text(item["id"]);
    const returned = returnedQuantityByItem.get(id) ?? 0;
    if (returned > whole(item["quantity"])) throw fail("return_history_invalid");
  }

  const batchIds = [...new Set(items.map((item) => text(item["batch_id"])))];
  const balances = await rowsForIds(reader, "inventory_balances", "batch_id", batchIds);
  const batchById = new Map<string, Row>();
  const productById = new Map<string, Row>();
  for (const item of items) {
    const batchId = text(item["batch_id"]);
    const productId = text(item["product_id"]);
    if (!batchById.has(batchId)) {
      const batch = await reader.get("batches", batchId);
      const product = await reader.get("products", productId);
      if (batch === undefined || product === undefined || text(batch["product_id"]) !== productId) throw fail("stock_history_invalid");
      batchById.set(batchId, batch);
      productById.set(productId, product);
    }
  }
  const balanceIds = new Set<string>();
  for (const balance of balances) {
    const id = text(balance["id"]);
    const quantity = whole(balance["quantity"]);
    if (!validId(id) || balanceIds.has(id) || !Number.isSafeInteger(quantity) || quantity < 0
      || !batchById.has(text(balance["batch_id"])) || text(balance["product_id"]) !== text(batchById.get(text(balance["batch_id"]))?.["product_id"])) {
      throw fail("stock_history_invalid");
    }
    balanceIds.add(id);
  }
  return {
    purchase, supplier, items, itemById, returnedQuantityByItem, returnedAmountByItem, effectiveAmountByItem,
    returnedTotal, balances, productById, batchById,
  };
}

function slotsByBatch(state: PurchaseReturnState): Map<string, StockSlot[]> {
  const out = new Map<string, StockSlot[]>();
  for (const row of state.balances) {
    const batchId = text(row["batch_id"]);
    const list = out.get(batchId) ?? [];
    list.push({ batchId, productId: text(row["product_id"]), locationId: nullable(row["location_id"]), quantity: whole(row["quantity"]) });
    out.set(batchId, list);
  }
  for (const list of out.values()) list.sort((a, b) => (a.locationId ?? "").localeCompare(b.locationId ?? ""));
  return out;
}
function stockByBatch(slots: ReadonlyMap<string, readonly StockSlot[]>): Map<string, number> {
  const out = new Map<string, number>();
  for (const [batchId, rows] of slots) {
    const total = rows.reduce((sum, row) => sum + row.quantity, 0);
    if (!Number.isSafeInteger(total) || total < 0) throw fail("stock_history_invalid");
    out.set(batchId, total);
  }
  return out;
}
function purchaseRemaining(state: PurchaseReturnState, item: Row): number {
  return whole(item["quantity"]) - (state.returnedQuantityByItem.get(text(item["id"])) ?? 0);
}

async function availabilityFromState(state: PurchaseReturnState): Promise<PurchaseReturnAvailability> {
  const slots = slotsByBatch(state);
  const stock = stockByBatch(slots);
  const items: PurchaseReturnAvailableItem[] = [];
  for (const item of state.items) {
    const id = text(item["id"]);
    const productId = text(item["product_id"]);
    const batchId = text(item["batch_id"]);
    const product = state.productById.get(productId);
    const batch = state.batchById.get(batchId);
    if (product === undefined || batch === undefined) throw fail("stock_history_invalid");
    const purchasedQuantity = whole(item["quantity"]);
    const returnedQuantity = state.returnedQuantityByItem.get(id) ?? 0;
    const unreturned = purchasedQuantity - returnedQuantity;
    const availableQuantity = Math.min(unreturned, stock.get(batchId) ?? 0);
    const returnableAmount = state.effectiveAmountByItem.get(id) ?? 0;
    const returnedAmount = state.returnedAmountByItem.get(id) ?? 0;
    const availableAmount = floorShare(returnableAmount, returnedQuantity + availableQuantity, purchasedQuantity)
      - floorShare(returnableAmount, returnedQuantity, purchasedQuantity);
    items.push({
      purchaseItemId: id, productId, productName: text(product["name"]), baseUnit: text(product["base_unit"]),
      batchId, batchNo: text(batch["batch_no"]), expiryDate: text(batch["expiry_date"]),
      purchasedQuantity, returnedQuantity, availableQuantity, returnableAmount, returnedAmount, availableAmount,
    });
  }
  return {
    purchaseId: text(state.purchase["id"]), invoiceNo: text(state.purchase["invoice_no"]),
    businessDate: text(state.purchase["business_date"]), supplierId: text(state.purchase["supplier_id"]),
    supplierName: text(state.supplier["name"]), purchaseTotal: whole(state.purchase["total"]), returnedTotal: state.returnedTotal, items,
  };
}
/** Reads supplier-returnable quantities and current stock for a completed purchase. Requires `purchases.return`. */
export async function listPurchaseReturnAvailability(
  store: PurchaseReturnStore, scope: Scope, purchaseId: string,
): Promise<PurchaseReturnAvailability> {
  if (!validId(purchaseId)) throw fail("invalid_id");
  try {
    return await store.read(scope, async (reader) => {
      reader.require(PURCHASE_RETURN_PERMISSION);
      const state = await readPurchaseState(reader, purchaseId);
      return availabilityFromState(state);
    });
  } catch (error) {
    throw mapFailure(error);
  }
}

export interface PurchaseReturnLineInput { readonly purchaseItemId: string; readonly quantity: number }
export interface NewPurchaseReturn {
  readonly purchaseId: string;
  readonly lines: readonly PurchaseReturnLineInput[];
  readonly reason: string;
}
export interface PurchaseReturnSavedLine {
  readonly purchaseItemId: string;
  readonly batchId: string;
  readonly quantity: number;
  readonly amount: number;
  readonly movementCount: number;
}
export interface PurchaseReturnResult {
  readonly purchaseReturnId: string;
  readonly purchaseId: string;
  readonly invoiceNo: string;
  readonly supplierName: string;
  readonly businessDate: string;
  readonly total: number;
  readonly units: number;
  readonly lines: readonly PurchaseReturnSavedLine[];
  readonly movementCount: number;
}
export interface PurchaseReturnOptions { readonly today?: string }
interface PlannedMovement { readonly productId: string; readonly batchId: string; readonly locationId: string | null; readonly quantity: number }
interface PlannedLine { readonly purchaseItemId: string; readonly productId: string; readonly batchId: string; readonly quantity: number; readonly amount: number; readonly movements: readonly PlannedMovement[] }

function prepareLines(state: PurchaseReturnState, rawLines: readonly PurchaseReturnLineInput[]): { lines: PlannedLine[]; total: number; units: number } {
  const slots = slotsByBatch(state);
  const availableForPurchase = state.items.map((item) => ({ purchaseItemId: text(item["id"]), availableQuantity: purchaseRemaining(state, item) }));
  const plan = planPurchaseReturn({ available: availableForPurchase, lines: rawLines });
  const lines: PlannedLine[] = [];
  let total = 0;
  let units = 0;
  for (const line of plan.lines) {
    const item = state.itemById.get(line.purchaseItemId);
    if (item === undefined) throw fail("source_not_available");
    const itemId = text(item["id"]);
    const productId = text(item["product_id"]);
    const batchId = text(item["batch_id"]);
    const originalQuantity = whole(item["quantity"]);
    const before = state.returnedQuantityByItem.get(itemId) ?? 0;
    const effectiveAmount = state.effectiveAmountByItem.get(itemId);
    if (effectiveAmount === undefined) throw fail("return_history_invalid");
    const amount = floorShare(effectiveAmount, before + line.quantity, originalQuantity)
      - floorShare(effectiveAmount, before, originalQuantity);
    if (!Number.isSafeInteger(amount) || amount < 0) throw fail("return_history_invalid");
    const batchSlots = slots.get(batchId) ?? [];
    let left = line.quantity;
    const movements: PlannedMovement[] = [];
    for (const slot of batchSlots) {
      if (left === 0) break;
      const take = Math.min(left, slot.quantity);
      if (take > 0) {
        slot.quantity -= take;
        movements.push({ productId, batchId, locationId: slot.locationId, quantity: take });
        left -= take;
      }
    }
    if (left !== 0) throw fail("stock_unavailable");
    total += amount;
    units += line.quantity;
    if (!Number.isSafeInteger(total) || !Number.isSafeInteger(units)) throw fail("quantity_invalid");
    lines.push({ purchaseItemId: itemId, productId, batchId, quantity: line.quantity, amount, movements });
  }
  return { lines, total, units };
}
/** Creates a supplier-return document and removes its source batch stock in ONE transaction. No supplier balance or payment is changed. */
export async function createPurchaseReturn(
  store: PurchaseReturnStore, scope: Scope, input: NewPurchaseReturn, options: PurchaseReturnOptions = {},
): Promise<PurchaseReturnResult> {
  if (typeof input !== "object" || input === null || !validId(input.purchaseId)) throw fail("invalid_id");
  const reason = cleanReason(input.reason);
  const today = dayOf(options.today);
  let knownReason: PurchaseReturnError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(PURCHASE_RETURN_PERMISSION);
        const state = await readPurchaseState(tx, input.purchaseId);
        const planned = prepareLines(state, input.lines);
        const returnId = await tx.insert("purchase_returns", {
          purchase_id: input.purchaseId, business_date: today, total: 0, status: "draft", reason,
        });
        const savedLines: PurchaseReturnSavedLine[] = [];
        let movementCount = 0;
        for (const line of planned.lines) {
          const returnItemId = await tx.insert("purchase_return_items", {
            purchase_return_id: returnId, purchase_item_id: line.purchaseItemId, quantity: line.quantity, amount: line.amount,
          });
          for (const movement of line.movements) {
            await applyStockMovement(tx, {
              productId: movement.productId, batchId: movement.batchId, locationId: movement.locationId,
              type: "return_out", quantity: -movement.quantity,
              referenceType: PURCHASE_RETURN_REFERENCE_TYPE, referenceId: returnItemId,
            }, { today });
            movementCount += 1;
          }
          savedLines.push({ purchaseItemId: line.purchaseItemId, batchId: line.batchId, quantity: line.quantity, amount: line.amount, movementCount: line.movements.length });
        }
        await tx.update("purchase_returns", returnId, { total: planned.total, status: "completed" });
        await tx.audit({
          action: "purchase.return", entityType: "purchase_return", entityId: returnId,
          metadata: { lines: String(planned.lines.length), units: String(planned.units), movements: String(movementCount) },
        });
        return {
          purchaseReturnId: returnId, purchaseId: input.purchaseId, invoiceNo: text(state.purchase["invoice_no"]),
          supplierName: text(state.supplier["name"]), businessDate: today, total: planned.total, units: planned.units,
          lines: savedLines, movementCount,
        };
      } catch (error) {
        if (error instanceof PurchaseReturnError) knownReason = error;
        else if (error instanceof StockError) {
          knownReason = fail(error.code === "conflict" ? "conflict" : error.code === "forbidden" ? "forbidden" : "stock_unavailable");
        }
        throw error;
      }
    }, { action: "purchase.return", entityType: "purchase_return" });
  } catch (error) {
    if (knownReason) throw knownReason;
    throw mapFailure(error);
  }
}
