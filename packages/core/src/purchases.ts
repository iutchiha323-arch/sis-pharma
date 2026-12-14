// Task 4.14. Purchase invoice (فاتورة الشراء): write it, edit it while it is a draft, read it, cancel a draft.
//
// This task NEVER touches stock: no balance, no movement. Receiving the goods and putting them on the shelf is 4.15 (it turns a draft into
// `completed`). No new table and no new migration: `purchases` and `purchase_items` of 0001 are used as they are.
//
//  - `createPurchaseDraft` (needs `purchases.create`): one transaction writes the invoice and its lines.
//  - `updatePurchaseDraft` (needs `purchases.create`): changes the header and/or REPLACES all lines of a draft. Only a draft can change.
//  - `cancelPurchaseDraft` (needs `purchases.void`): a draft becomes `void` with a written reason. Nothing is deleted (rule 9).
//  - `listPurchases` / `getPurchase` (read, `purchases.view`).
//
// Rules kept here (docs/SPEC.md and the schema):
//  - Money is a whole number in the smallest unit of the currency. A line is `unitQuantity x unitPrice - discount + tax` (the price of ONE chosen
//    unit: a carton, a box...). `quantity` is in BASE units: `unitQuantity x unitFactor` (the factor is read from the product, never typed).
//  - The invoice: `subtotal` = sum of `unitQuantity x unitPrice`; `discount` = sum of line discounts + the invoice discount; `tax` = sum of line taxes;
//    `total = subtotal - discount + tax` (the same CHECK the database holds). The invoice discount alone is `discount - sum of line discounts`.
//  - Every line names a batch (the schema needs it). A batch that does not exist yet is created WITH NO QUANTITY here (stock comes in only in 4.15).
//    Creating one needs `purchases.receive` too (the batches table is writable by it): without it the whole save is refused (`forbidden`).
//    An expiry date in the past is refused (purchased stock must not arrive expired); a batch number with another date is refused.
//  - The same invoice number of the same supplier is refused (`invoice_taken`), compared without case and with Arabic digits read as 0-9.
//  - An inactive supplier or product is refused for a new invoice. The business date is never in the future.
//  - A posted invoice is never edited in place (the database refuses it too). A draft cancelled by mistake stays in the history as `void`.
//  - The audit event holds numbers and field NAMES only: never an invoice number, a batch number, a date or an amount.
//    What is thrown inside a transaction is wrapped by the storage layer: our own reason is kept, as customers.ts does.
import { checkBatchNo, checkExpiryDate, expiryOf } from "./batches.ts";
import { foldForSearch } from "./products.ts";
import { todayText } from "./stock.ts";
import { invoiceDiscountShare, orderProgress, proportionalShare } from "./purchase-order-receiving.ts";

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
  remove(table: string, id: string): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface PurchaseStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const PURCHASE_CREATE_PERMISSION = "purchases.create";
export const PURCHASE_VOID_PERMISSION = "purchases.void";
/** Needed in addition when a line names a batch that does not exist yet (the batches table is writable by it). */
export const PURCHASE_BATCH_PERMISSION = "purchases.receive";
export const PURCHASE_INVOICE_NO_MAX = 50;
export const PURCHASE_LINES_MAX = 200;
export const PURCHASE_REASON_MAX = 200;
/** Largest money amount of one line, of the discount or of the tax (a typing mistake such as an extra zero is refused). */
export const PURCHASE_MONEY_MAX = 1_000_000_000_000;
/** Largest quantity of one line, in typed units and in base units. */
export const PURCHASE_UNIT_QUANTITY_MAX = 1_000_000;
export const PURCHASE_BASE_QUANTITY_MAX = 1_000_000_000;
export const PURCHASES_PAGE_MAX = 200;

export type PurchaseStatus = "draft" | "completed" | "void";
export type PurchaseStatusFilter = PurchaseStatus | "all";

export type PurchaseErrorCode =
  | "invoice_invalid" | "date_invalid" | "date_future" | "supplier_not_found" | "supplier_inactive" | "lines_invalid" | "line_invalid"
  | "duplicate_line" | "quantity_invalid" | "price_invalid" | "discount_invalid" | "tax_invalid" | "amount_too_large"
  | "batch_no_invalid" | "expiry_invalid" | "expiry_in_past" | "product_not_found" | "product_inactive" | "unit_not_found" | "unit_inactive"
  | "batch_no_other_date" | "batch_inactive" | "invoice_taken" | "not_found" | "not_draft" | "reason_required" | "filter_invalid"
  | "conflict" | "forbidden" | "failed" | "order_not_found" | "order_not_open" | "order_has_draft" | "order_lines_invalid" | "order_supplier" | "order_over_received";

export class PurchaseError extends Error {
  readonly code: PurchaseErrorCode;
  constructor(code: PurchaseErrorCode) {
    super(`purchase error: ${code}`); // never include typed values
    this.name = "PurchaseError";
    this.code = code;
  }
}
const fail = (code: PurchaseErrorCode): PurchaseError => new PurchaseError(code);

const text = (value: string | number | null | undefined): string => String(value);
const orNull = (value: string | number | null | undefined): string | null => (value === null || value === undefined ? null : String(value));
const whole = (value: string | number | null | undefined): number => Number(value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (today: string | undefined): string => (today !== undefined && DATE.test(today) ? today : todayText());

// ---------------------------------------------------------------- shapes

/** One line of an invoice, as typed. */
export interface PurchaseLineInput {
  productId: string;
  /** The pack the line is counted in (a `product_units` id of this product). `null` or left out: the base unit. */
  unitId?: string | null | undefined;
  /** How many of that unit: a whole number from 1. */
  unitQuantity: number;
  /** The price of ONE such unit. */
  unitPrice: number;
  /** An amount (not a percentage), at most `unitQuantity x unitPrice`. Left out: 0. */
  discount?: number | undefined;
  /** An amount. Left out: 0. */
  tax?: number | undefined;
  batchNo: string;
  /** YYYY-MM-DD, today or later. */
  expiryDate: string;
}
export interface NewPurchase {
  supplierId: string;
  /** The number written on the supplier's invoice: 1 to 50 characters, unique for that supplier. */
  invoiceNo: string;
  /** YYYY-MM-DD, not in the future. Left out: today. */
  businessDate?: string | undefined;
  /** A discount on the whole invoice (an amount), on top of the line discounts. Left out: 0. */
  invoiceDiscount?: number | undefined;
  lines: readonly PurchaseLineInput[];
  /** The approved purchase order this invoice comes from (4.16.4). Fixed once written. */
  orderId?: string | undefined;
}
export interface PurchaseChanges {
  supplierId?: string | undefined;
  invoiceNo?: string | undefined;
  businessDate?: string | undefined;
  invoiceDiscount?: number | undefined;
  /** When given, REPLACES every line of the draft. */
  lines?: readonly PurchaseLineInput[] | undefined;
  /** The `version` the person saw. If the invoice changed since, nothing is saved (`conflict`). */
  expectedVersion?: number | undefined;
}

// ---------------------------------------------------------------- totals (pure)

export interface PurchaseTotals {
  /** Sum of `unitQuantity x unitPrice`. */
  subtotal: number;
  /** Sum of the line discounts. */
  lineDiscounts: number;
  invoiceDiscount: number;
  /** `lineDiscounts + invoiceDiscount`: what the invoice row keeps. */
  discount: number;
  tax: number;
  total: number;
  /** Per line, in the order given: `unitQuantity x unitPrice - discount + tax`. */
  lineTotals: number[];
}

function amount(value: unknown, code: PurchaseErrorCode): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw fail(code);
  if (value > PURCHASE_MONEY_MAX) throw fail("amount_too_large");
  return value;
}

/** The numbers of an invoice. Pure: the same calculation the database CHECKs (`total = subtotal - discount + tax`). Throws `PurchaseError`. */
export function computePurchaseTotals(
  lines: readonly { unitQuantity: number; unitPrice: number; discount?: number | undefined; tax?: number | undefined }[],
  invoiceDiscount: number = 0,
): PurchaseTotals {
  const extra = amount(invoiceDiscount, "discount_invalid");
  let subtotal = 0;
  let lineDiscounts = 0;
  let tax = 0;
  const lineTotals: number[] = [];
  for (const line of lines) {
    if (typeof line.unitQuantity !== "number" || !Number.isSafeInteger(line.unitQuantity) || line.unitQuantity < 1 || line.unitQuantity > PURCHASE_UNIT_QUANTITY_MAX) throw fail("quantity_invalid");
    const price = amount(line.unitPrice, "price_invalid");
    const gross = line.unitQuantity * price;
    if (!Number.isSafeInteger(gross) || gross > PURCHASE_MONEY_MAX) throw fail("amount_too_large");
    const discount = amount(line.discount ?? 0, "discount_invalid");
    if (discount > gross) throw fail("discount_invalid");
    const lineTax = amount(line.tax ?? 0, "tax_invalid");
    subtotal += gross;
    lineDiscounts += discount;
    tax += lineTax;
    lineTotals.push(gross - discount + lineTax);
  }
  if (extra > subtotal - lineDiscounts) throw fail("discount_invalid");
  const discount = lineDiscounts + extra;
  const total = subtotal - discount + tax;
  if (![subtotal, discount, tax, total].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= PURCHASE_MONEY_MAX * PURCHASE_LINES_MAX)) throw fail("amount_too_large");
  return { subtotal, lineDiscounts, invoiceDiscount: extra, discount, tax, total, lineTotals };
}

// ---------------------------------------------------------------- cleaning (pure)

const ARABIC_DIGITS = /[\u0660-\u0669]/g;
const PERSIAN_DIGITS = /[\u06f0-\u06f9]/g;

/** Spaces are collapsed, Arabic and Persian digits become 0-9, 1 to 50 characters, no control characters. */
export function cleanInvoiceNo(value: unknown): string {
  if (typeof value !== "string") throw fail("invoice_invalid");
  const no = value.normalize("NFKC").replace(ARABIC_DIGITS, (d) => String(d.charCodeAt(0) - 0x0660)).replace(PERSIAN_DIGITS, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/gu, " ").trim();
  if (no === "" || [...no].length > PURCHASE_INVOICE_NO_MAX || /[\p{Cc}\p{Cf}]/u.test(no)) throw fail("invoice_invalid");
  return no;
}
const invoiceKey = (no: string): string => no.toUpperCase();

function cleanBusinessDate(value: unknown, today: string): string {
  const day = checkExpiryDate(value);
  if (!day.ok) throw fail("date_invalid");
  if (day.date > today) throw fail("date_future");
  return day.date;
}
function cleanReason(value: unknown): string {
  if (typeof value !== "string") throw fail("reason_required");
  const reason = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (reason === "" || [...reason].length > PURCHASE_REASON_MAX || /[\p{Cc}\p{Cf}]/u.test(reason)) throw fail("reason_required");
  return reason;
}
function cleanVersion(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw fail("conflict");
  return value;
}
function cleanId(value: unknown, code: PurchaseErrorCode): string {
  if (typeof value !== "string" || value === "") throw fail(code);
  return value;
}

interface CleanLine {
  productId: string;
  unitId: string | null;
  unitQuantity: number;
  unitPrice: number;
  discount: number;
  tax: number;
  batchNo: string;
  expiryDate: string;
}

/** Shape, numbers, batch number and expiry date of every line. Needs no database. Duplicate lines (same product, batch number and date) are refused. */
function cleanLines(value: unknown, today: string): CleanLine[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > PURCHASE_LINES_MAX) throw fail("lines_invalid");
  const seen = new Set<string>();
  return value.map((raw: unknown): CleanLine => {
    if (typeof raw !== "object" || raw === null) throw fail("line_invalid");
    const line = raw as Record<string, unknown>;
    const productId = cleanId(line["productId"], "line_invalid");
    const unit = line["unitId"] ?? null;
    if (unit !== null && (typeof unit !== "string" || unit === "")) throw fail("line_invalid");
    const batchNo = checkBatchNo(line["batchNo"]);
    if (!batchNo.ok) throw fail(batchNo.code);
    const expiry = checkExpiryDate(line["expiryDate"]);
    if (!expiry.ok) throw fail(expiry.code);
    if (expiry.date < today) throw fail("expiry_in_past");
    const unitQuantity = line["unitQuantity"];
    if (typeof unitQuantity !== "number" || !Number.isSafeInteger(unitQuantity) || unitQuantity < 1 || unitQuantity > PURCHASE_UNIT_QUANTITY_MAX) throw fail("quantity_invalid");
    const clean: CleanLine = {
      productId, unitId: unit, unitQuantity, unitPrice: amount(line["unitPrice"], "price_invalid"),
      discount: amount(line["discount"] ?? 0, "discount_invalid"), tax: amount(line["tax"] ?? 0, "tax_invalid"),
      batchNo: batchNo.batchNo, expiryDate: expiry.date,
    };
    const key = `${productId}\u0000${clean.batchNo}\u0000${clean.expiryDate}`;
    if (seen.has(key)) throw fail("duplicate_line");
    seen.add(key);
    return clean;
  });
}

// ---------------------------------------------------------------- the storage layer wraps what is thrown: keep our own reason

async function write<T>(store: PurchaseStore, scope: Scope, operation: { action: string; entityType: string }, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: PurchaseError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof PurchaseError) reason = error;
        throw error;
      }
    }, operation);
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "unique" ? "invoice_taken" : code === "conflict" ? "conflict" : code === "forbidden" ? "forbidden" : code === "not_found" ? "not_found" : "failed");
  }
}

async function readOnly<T>(store: PurchaseStore, scope: Scope, work: (r: Reader) => Promise<T>): Promise<T> {
  let reason: PurchaseError | undefined;
  try {
    return await store.read(scope, async (r) => {
      try {
        return await work(r);
      } catch (error) {
        if (error instanceof PurchaseError) reason = error;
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

// ---------------------------------------------------------------- resolving lines against the database

interface ResolvedLine extends CleanLine {
  unitFactor: number;
  quantity: number;
  batchId: string;
  newBatch: boolean;
  lineTotal: number;
}

async function activeSupplier(tx: Reader, supplierId: unknown): Promise<Row> {
  const supplier = await tx.get("suppliers", cleanId(supplierId, "supplier_not_found"));
  if (supplier === undefined) throw fail("supplier_not_found");
  if (supplier["status"] !== "active") throw fail("supplier_inactive");
  return supplier;
}

/** Another invoice of the same supplier with the same number (no case). */
async function invoiceTaken(tx: Reader, supplierId: string, invoiceNo: string, exceptId: string | null): Promise<boolean> {
  const wanted = invoiceKey(invoiceNo);
  return (await everything(tx, "purchases", { supplier_id: supplierId })).some((p) => text(p["id"]) !== exceptId && invoiceKey(text(p["invoice_no"])) === wanted);
}

/**
 * Product, pack and batch of each line. Existing batches are reused; a missing one is created with no quantity (needs `purchases.receive`).
 * `created` lists the new batch ids. The totals are checked here too, so nothing is written for a bad amount.
 */
async function resolveLines(tx: Writer, lines: readonly CleanLine[], invoiceDiscount: number): Promise<{ lines: ResolvedLine[]; totals: PurchaseTotals; created: number }> {
  const totals = computePurchaseTotals(lines, invoiceDiscount);
  const out: ResolvedLine[] = [];
  let created = 0;
  for (const [index, line] of lines.entries()) {
    const product = await tx.get("products", line.productId);
    if (product === undefined) throw fail("product_not_found");
    if (product["status"] !== "active") throw fail("product_inactive");
    let factor = 1;
    if (line.unitId !== null) {
      const unit = await tx.get("product_units", line.unitId);
      if (unit === undefined || text(unit["product_id"]) !== line.productId) throw fail("unit_not_found");
      if (unit["status"] !== "active") throw fail("unit_inactive");
      factor = whole(unit["factor"]);
    }
    const quantity = line.unitQuantity * factor;
    if (!Number.isSafeInteger(quantity) || quantity > PURCHASE_BASE_QUANTITY_MAX) throw fail("quantity_invalid");
    const same = await everything(tx, "batches", { product_id: line.productId, batch_no: line.batchNo });
    const twin = same.find((b) => b["expiry_date"] === line.expiryDate);
    let batchId: string;
    let newBatch = false;
    if (twin !== undefined) {
      if (twin["status"] !== "active") throw fail("batch_inactive");
      batchId = text(twin["id"]);
    } else {
      if (same.length > 0) throw fail("batch_no_other_date");
      if (!tx.can(PURCHASE_BATCH_PERMISSION)) throw fail("forbidden");
      const cost = Math.round((line.unitQuantity * line.unitPrice - line.discount) / quantity);
      batchId = await tx.insert("batches", { product_id: line.productId, batch_no: line.batchNo, expiry_date: line.expiryDate, unit_cost: cost, status: "active" });
      await tx.audit({ action: "batch.create", entityType: "batch", entityId: batchId });
      newBatch = true;
      created += 1;
    }
    out.push({ ...line, unitFactor: factor, quantity, batchId, newBatch, lineTotal: totals.lineTotals[index] as number });
  }
  return { lines: out, totals, created };
}

function itemRow(purchaseId: string, line: ResolvedLine): Row {
  return {
    purchase_id: purchaseId, product_id: line.productId, product_unit_id: line.unitId, batch_id: line.batchId, unit_quantity: line.unitQuantity,
    unit_factor: line.unitFactor, quantity: line.quantity, unit_price: line.unitPrice, discount: line.discount, tax: line.tax, line_total: line.lineTotal,
  };
}

// ---------------------------------------------------------------- 1. create

/**
 * Writes a draft invoice and its lines in ONE transaction. Needs `purchases.create`. Refused (nothing written) for a bad number, date or
 * amount, an unknown or inactive supplier or product, a pack that is not of the product, an expired date, a batch number with another date,
 * or an invoice number the supplier already has.
 */
export async function createPurchaseDraft(store: PurchaseStore, scope: Scope, input: NewPurchase, options: { today?: string } = {}): Promise<{ purchaseId: string; total: number }> {
  const today = dayOf(options.today);
  const supplierId = cleanId(input.supplierId, "supplier_not_found");
  const invoiceNo = cleanInvoiceNo(input.invoiceNo);
  const businessDate = input.businessDate === undefined ? today : cleanBusinessDate(input.businessDate, today);
  const invoiceDiscount = amount(input.invoiceDiscount ?? 0, "discount_invalid");
  const lines = cleanLines(input.lines, today);
  computePurchaseTotals(lines, invoiceDiscount); // a bad amount is refused before the database is opened
  return write(store, scope, { action: "purchase.create", entityType: "purchase" }, async (tx) => {
    tx.require(PURCHASE_CREATE_PERMISSION);
    const orderId = input.orderId;
    if (orderId !== undefined) {
      const order = await tx.get("purchase_orders", orderId);
      if (order === undefined) throw fail("order_not_found");
      if (order["status"] !== "approved" && order["status"] !== "partially_received") throw fail("order_not_open");
      if (order["supplier_id"] !== supplierId) throw fail("order_supplier");
      if ((await everything(tx, "purchases", { order_id: orderId, status: "draft" })).length > 0) throw fail("order_has_draft");
    }
    await activeSupplier(tx, supplierId);
    if (await invoiceTaken(tx, supplierId, invoiceNo, null)) throw fail("invoice_taken");
    const resolved = await resolveLines(tx, lines, invoiceDiscount);
    const { totals } = resolved;
    const purchaseId = await tx.insert("purchases", {
      invoice_no: invoiceNo, business_date: businessDate, supplier_id: supplierId, subtotal: totals.subtotal, discount: totals.discount,
      tax: totals.tax, total: totals.total, status: "draft", ...(orderId === undefined ? {} : { order_id: orderId }),
    });
    for (const line of resolved.lines) await tx.insert("purchase_items", itemRow(purchaseId, line));
    await tx.audit({
      action: "purchase.create", entityType: "purchase", entityId: purchaseId,
      metadata: { lines: String(lines.length), new_batches: String(resolved.created) },
    });
    return { purchaseId, total: totals.total };
  });
}

// ---------------------------------------------------------------- 2. update a draft

/** What a stored line looks like once written: used to see whether a replacement really differs. */
const signature = (l: { productId: string; unitId: string | null; batchId: string; unitQuantity: number; unitPrice: number; discount: number; tax: number }): string =>
  [l.productId, l.unitId ?? "", l.batchId, l.unitQuantity, l.unitPrice, l.discount, l.tax].join("\u0000");

/**
 * Saves only what differs; returns `changed: false` if nothing differed. Only a DRAFT can change (`not_draft` otherwise). When `lines` is
 * given it replaces all lines and the totals are recalculated; the invoice discount is kept unless a new one is given. A stale copy is
 * refused (`conflict`). Needs `purchases.create`.
 */
export async function updatePurchaseDraft(
  store: PurchaseStore, scope: Scope, purchaseId: string, changes: PurchaseChanges, options: { today?: string } = {},
): Promise<{ changed: boolean }> {
  const today = dayOf(options.today);
  const id = cleanId(purchaseId, "not_found");
  const supplierId = changes.supplierId === undefined ? undefined : cleanId(changes.supplierId, "supplier_not_found");
  const invoiceNo = changes.invoiceNo === undefined ? undefined : cleanInvoiceNo(changes.invoiceNo);
  const businessDate = changes.businessDate === undefined ? undefined : cleanBusinessDate(changes.businessDate, today);
  const invoiceDiscount = changes.invoiceDiscount === undefined ? undefined : amount(changes.invoiceDiscount, "discount_invalid");
  const lines = changes.lines === undefined ? undefined : cleanLines(changes.lines, today);
  const expectedVersion = cleanVersion(changes.expectedVersion);
  if (lines !== undefined) computePurchaseTotals(lines, invoiceDiscount ?? 0);
  return write(store, scope, { action: "purchase.update", entityType: "purchase" }, async (tx) => {
    tx.require(PURCHASE_CREATE_PERMISSION);
    const current = await tx.get("purchases", id);
    if (current === undefined) throw fail("not_found");
    if (current["status"] !== "draft") throw fail("not_draft");
    const oldItems = await everything(tx, "purchase_items", { purchase_id: id });
    const oldLineDiscounts = oldItems.reduce((sum, i) => sum + whole(i["discount"]), 0);
    const keptInvoiceDiscount = whole(current["discount"]) - oldLineDiscounts;
    const extra = invoiceDiscount ?? keptInvoiceDiscount;

    if (current["order_id"] && supplierId !== undefined && supplierId !== current["supplier_id"]) throw fail("order_supplier");
    const nextSupplier = supplierId ?? text(current["supplier_id"]);
    const nextNo = invoiceNo ?? text(current["invoice_no"]);
    if (supplierId !== undefined && supplierId !== text(current["supplier_id"])) await activeSupplier(tx, supplierId);
    if ((supplierId !== undefined && supplierId !== text(current["supplier_id"])) || (invoiceNo !== undefined && invoiceKey(invoiceNo) !== invoiceKey(text(current["invoice_no"])))) {
      if (await invoiceTaken(tx, nextSupplier, nextNo, id)) throw fail("invoice_taken");
    }

    const patch: Row = {};
    if (supplierId !== undefined && supplierId !== text(current["supplier_id"])) patch["supplier_id"] = supplierId;
    if (invoiceNo !== undefined && invoiceNo !== text(current["invoice_no"])) patch["invoice_no"] = invoiceNo;
    if (businessDate !== undefined && businessDate !== text(current["business_date"])) patch["business_date"] = businessDate;

    let resolved: Awaited<ReturnType<typeof resolveLines>> | undefined;
    let totals: PurchaseTotals;
    let linesChanged = false;
    if (lines !== undefined) {
      resolved = await resolveLines(tx, lines, extra);
      totals = resolved.totals;
      const before = oldItems.map((i) => signature({
        productId: text(i["product_id"]), unitId: orNull(i["product_unit_id"]), batchId: text(i["batch_id"]), unitQuantity: whole(i["unit_quantity"]),
        unitPrice: whole(i["unit_price"]), discount: whole(i["discount"]), tax: whole(i["tax"]),
      })).sort();
      const after = resolved.lines.map((l) => signature(l)).sort();
      linesChanged = before.length !== after.length || before.some((s, n) => s !== after[n]);
    } else {
      totals = computePurchaseTotals(oldItems.map((i) => ({ unitQuantity: whole(i["unit_quantity"]), unitPrice: whole(i["unit_price"]), discount: whole(i["discount"]), tax: whole(i["tax"]) })), extra);
    }
    const totalsChanged = totals.subtotal !== whole(current["subtotal"]) || totals.discount !== whole(current["discount"]) || totals.tax !== whole(current["tax"]) || totals.total !== whole(current["total"]);
    if (totalsChanged) Object.assign(patch, { subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total });
    if (Object.keys(patch).length === 0 && !linesChanged) return { changed: false };
    if (Object.keys(patch).length === 0) patch["subtotal"] = totals.subtotal; // the lines changed but the totals did not: still bump the version
    const fields = Object.keys(patch);
    await tx.update("purchases", id, patch, expectedVersion); // first: a stale copy stops here, before any line is touched
    if (resolved !== undefined && linesChanged) {
      for (const item of oldItems) await tx.remove("purchase_items", text(item["id"]));
      for (const line of resolved.lines) await tx.insert("purchase_items", itemRow(id, line));
    }
    const metadata: Record<string, string> = { fields: [...fields, ...(linesChanged ? ["lines"] : [])].join(",") };
    if (resolved !== undefined && linesChanged) metadata["lines"] = String(resolved.lines.length);
    await tx.audit({ action: "purchase.update", entityType: "purchase", entityId: id, metadata });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- 3. cancel a draft

/**
 * A draft becomes `void`, with a written reason (up to 200 characters). Needs `purchases.void`. Nothing is deleted: the invoice and its lines
 * stay in the history. A draft that is already void or already received is refused (`not_draft`): a received invoice is reversed by 4.26.
 */
export async function cancelPurchaseDraft(store: PurchaseStore, scope: Scope, purchaseId: string, reason: string, expectedVersion?: number): Promise<{ changed: true }> {
  const id = cleanId(purchaseId, "not_found");
  const why = cleanReason(reason);
  const version = cleanVersion(expectedVersion);
  return write(store, scope, { action: "purchase.void", entityType: "purchase" }, async (tx) => {
    tx.require(PURCHASE_VOID_PERMISSION);
    const current = await tx.get("purchases", id);
    if (current === undefined) throw fail("not_found");
    if (current["status"] !== "draft") throw fail("not_draft");
    await tx.update("purchases", id, { status: "void", void_reason: why }, version);
    await tx.audit({ action: "purchase.void", entityType: "purchase", entityId: id, metadata: { from: "draft" } });
    return { changed: true };
  });
}

// ---------------------------------------------------------------- 4. reading

export interface PurchaseSummary {
  id: string;
  invoiceNo: string;
  /** YYYY-MM-DD */
  businessDate: string;
  supplierId: string;
  supplierName: string;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  status: PurchaseStatus;
  voidReason: string | null;
  lineCount: number;
  /** The `version` the person saw; give it back as `expectedVersion`. */
  version: number;
}
export interface PurchasePage { items: PurchaseSummary[]; total: number }

export interface PurchaseLine {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  baseUnit: string;
  unitId: string | null;
  /** The name of the pack, `null` for the base unit. */
  unitName: string | null;
  unitQuantity: number;
  unitFactor: number;
  /** In base units. */
  quantity: number;
  unitPrice: number;
  discount: number;
  tax: number;
  lineTotal: number;
  batchId: string;
  batchNo: string;
  expiryDate: string;
  /** Before today. Shown, never hidden; a draft with such a line cannot be received (4.15). */
  expired: boolean;
}
export interface PurchaseDetail extends PurchaseSummary {
  /** The discount on the whole invoice, apart from the line discounts. */
  invoiceDiscount: number;
  lines: PurchaseLine[];
}

const statusOf = (value: string | number | null | undefined): PurchaseStatus => (value === "completed" ? "completed" : value === "void" ? "void" : "draft");

const summaryOf = (row: Row, supplierName: string, lineCount: number): PurchaseSummary => ({
  id: text(row["id"]), invoiceNo: text(row["invoice_no"]), businessDate: text(row["business_date"]), supplierId: text(row["supplier_id"]), supplierName,
  subtotal: whole(row["subtotal"]), discount: whole(row["discount"]), tax: whole(row["tax"]), total: whole(row["total"]),
  status: statusOf(row["status"]), voidReason: orNull(row["void_reason"]), lineCount, version: whole(row["row_version"]),
});

/**
 * The invoices, newest business date first. `query` keeps invoices whose number or supplier name contains every word; `supplierId`, `status`,
 * and `from` / `to` (YYYY-MM-DD, both included) narrow the list. Needs `purchases.view`.
 */
export async function listPurchases(
  store: PurchaseStore, scope: Scope,
  options: { query?: string; supplierId?: string; status?: PurchaseStatusFilter; from?: string; to?: string; limit?: number; offset?: number } = {},
): Promise<PurchasePage> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > PURCHASES_PAGE_MAX || !Number.isSafeInteger(offset) || offset < 0) throw fail("filter_invalid");
  const status = options.status ?? "all";
  if (status !== "all" && status !== "draft" && status !== "completed" && status !== "void") throw fail("filter_invalid");
  if (options.supplierId !== undefined && (typeof options.supplierId !== "string" || options.supplierId === "")) throw fail("filter_invalid");
  for (const day of [options.from, options.to]) if (day !== undefined && !checkExpiryDate(day).ok) throw fail("filter_invalid");
  const from = options.from === undefined ? undefined : (checkExpiryDate(options.from) as { date: string }).date;
  const to = options.to === undefined ? undefined : (checkExpiryDate(options.to) as { date: string }).date;
  const folded = foldForSearch(options.query ?? "");
  const words = folded === "" ? [] : folded.split(" ");
  return readOnly(store, scope, async (r) => {
    const where: Record<string, Condition> = {};
    if (status !== "all") where["status"] = status;
    if (options.supplierId !== undefined) where["supplier_id"] = options.supplierId;
    const suppliers = new Map((await everything(r, "suppliers")).map((s) => [text(s["id"]), text(s["name"])]));
    const rows = (await everything(r, "purchases", where)).filter((p) => {
      const day = text(p["business_date"]);
      if ((from !== undefined && day < from) || (to !== undefined && day > to)) return false;
      if (words.length === 0) return true;
      const haystack = foldForSearch(`${text(p["invoice_no"])} ${suppliers.get(text(p["supplier_id"])) ?? ""}`);
      return words.every((w) => haystack.includes(w));
    });
    rows.sort((a, b) => text(b["business_date"]).localeCompare(text(a["business_date"])) || whole(b["created_at"]) - whole(a["created_at"]) || text(a["id"]).localeCompare(text(b["id"])));
    const page = rows.slice(offset, offset + limit);
    const counts = new Map<string, number>();
    if (page.length > 0) {
      for (const item of await everything(r, "purchase_items", { purchase_id: { op: "in", value: page.map((p) => text(p["id"])) } })) {
        counts.set(text(item["purchase_id"]), (counts.get(text(item["purchase_id"])) ?? 0) + 1);
      }
    }
    return { items: page.map((p) => summaryOf(p, suppliers.get(text(p["supplier_id"])) ?? "", counts.get(text(p["id"])) ?? 0)), total: rows.length };
  });
}

/** One invoice with its lines (by product name, then expiry date, then batch number). Needs `purchases.view`. `today` is for tests. */
export async function getPurchase(store: PurchaseStore, scope: Scope, purchaseId: string, options: { today?: string } = {}): Promise<PurchaseDetail> {
  const id = cleanId(purchaseId, "not_found");
  const today = dayOf(options.today);
  return readOnly(store, scope, async (r) => {
    const row = await r.get("purchases", id);
    if (row === undefined) throw fail("not_found");
    const supplier = await r.get("suppliers", text(row["supplier_id"]));
    const items = await everything(r, "purchase_items", { purchase_id: id });
    const lines: PurchaseLine[] = [];
    for (const item of items) {
      const product = await r.get("products", text(item["product_id"]));
      const batch = await r.get("batches", text(item["batch_id"]));
      const unitId = orNull(item["product_unit_id"]);
      const unit = unitId === null ? undefined : await r.get("product_units", unitId);
      const expiryDate = batch === undefined ? "" : text(batch["expiry_date"]);
      lines.push({
        id: text(item["id"]), productId: text(item["product_id"]), sku: product === undefined ? "" : text(product["sku"]),
        productName: product === undefined ? "" : text(product["name"]), baseUnit: product === undefined ? "" : text(product["base_unit"]),
        unitId, unitName: unit === undefined ? null : text(unit["name"]), unitQuantity: whole(item["unit_quantity"]), unitFactor: whole(item["unit_factor"]),
        quantity: whole(item["quantity"]), unitPrice: whole(item["unit_price"]), discount: whole(item["discount"]), tax: whole(item["tax"]),
        lineTotal: whole(item["line_total"]), batchId: text(item["batch_id"]), batchNo: batch === undefined ? "" : text(batch["batch_no"]), expiryDate,
        expired: expiryDate === "" || expiryOf(expiryDate, today).state === "expired",
      });
    }
    // ids are not ordered inside one millisecond, so the order is by what the person sees: product, expiry, batch
    lines.sort((a, b) => a.productName.localeCompare(b.productName) || a.expiryDate.localeCompare(b.expiryDate) || a.batchNo.localeCompare(b.batchNo) || a.id.localeCompare(b.id));
    const lineDiscounts = lines.reduce((sum, l) => sum + l.discount, 0);
    return { ...summaryOf(row, supplier === undefined ? "" : text(supplier["name"]), lines.length), invoiceDiscount: whole(row["discount"]) - lineDiscounts, lines };
  });
}

// ---- 4.16.4 / 4.17: a draft invoice that inherits lines of an approved (or partly received) purchase order.
export interface PurchaseFromOrder {
  invoiceNo: string;
  businessDate?: string | undefined;
  /**
   * The order lines that arrive in THIS delivery, one entry per line, with the batch read from the delivered packs. A line left out is not
   * in this invoice: it can come in a later one. At least one line.
   */
  batches: readonly {
    orderItemId: string;
    batchNo: string;
    expiryDate: string;
    /** How many of the unit of the order line arrive now. Left out: everything still waiting for that line. */
    unitQuantity?: number | undefined;
  }[];
}

/**
 * Task 4.17. A draft invoice for ONE delivery of an order. Each chosen line takes the price of the order line; its discount and tax, and the
 * discount of the whole order, are split by cumulative share so the deliveries add up to the order exactly. A line cannot take more than is
 * still waiting for it (`order_over_received`). The order must be approved or partly received (`order_not_open` otherwise).
 */
export async function createPurchaseDraftFromOrder(
  store: PurchaseStore, scope: Scope, orderId: string, input: PurchaseFromOrder, options: { today?: string } = {},
): Promise<{ purchaseId: string; total: number }> {
  const id = cleanId(orderId, "order_not_found");
  // An approved order is frozen by the database, so reading it here is safe; its status is checked again inside the transaction.
  const { order, progress } = await readOnly(store, scope, async (r) => {
    const found = await r.get("purchase_orders", id);
    if (found === undefined) throw fail("order_not_found");
    if (found["status"] !== "approved" && found["status"] !== "partially_received") throw fail("order_not_open");
    return { order: found, progress: await orderProgress(r, id) };
  });
  if (!Array.isArray(input.batches) || input.batches.length === 0) throw fail("order_lines_invalid");
  const chosen = new Map(input.batches.map((b) => [b.orderItemId, b]));
  if (chosen.size !== input.batches.length) throw fail("order_lines_invalid");
  const delivering = new Map<string, number>();
  const lines: PurchaseLineInput[] = [];
  for (const line of progress) {
    const pick = chosen.get(line.itemId);
    if (pick === undefined) continue;
    const waiting = Math.floor(line.remainingQuantity / line.unitFactor);
    const units = pick.unitQuantity ?? waiting;
    if (pick.unitQuantity === undefined && waiting < 1) throw fail("order_over_received");
    if (!Number.isSafeInteger(units) || units < 1) throw fail("quantity_invalid");
    const base = units * line.unitFactor;
    if (base > line.remainingQuantity) throw fail("order_over_received");
    delivering.set(line.itemId, base);
    lines.push({
      productId: line.productId, unitId: line.unitId, unitQuantity: units, unitPrice: line.unitPrice,
      discount: proportionalShare(line.discount, line.receivedQuantity, line.receivedQuantity + base, line.orderedQuantity),
      tax: proportionalShare(line.tax, line.receivedQuantity, line.receivedQuantity + base, line.orderedQuantity),
      batchNo: pick.batchNo, expiryDate: pick.expiryDate,
    });
  }
  if (lines.length !== chosen.size) throw fail("order_lines_invalid"); // a line id that is not of this order
  const orderInvoiceDiscount = whole(order["discount"]) - progress.reduce((sum, l) => sum + l.discount, 0);
  const invoiceDiscount = invoiceDiscountShare(progress, delivering, orderInvoiceDiscount);
  return createPurchaseDraft(store, scope, {
    supplierId: text(order["supplier_id"]), invoiceNo: input.invoiceNo, businessDate: input.businessDate, invoiceDiscount, lines, orderId: id,
  }, options);
}
