// Task 4.21. Saving a sale (حفظ البيع): ONE operation, `createSale`, in ONE transaction. It writes the invoice, its lines, the batch each line takes from, and the
// stock movements, and the sale ends `completed`. If any step fails, nothing is kept (rules 9 and 12 of docs/SPEC.md).
//
// What it does, in order (needs `sales.create`):
//  1. The person must have an OPEN shift (`no_open_shift` otherwise): the sale is tied to it so the cash of the shift can be explained.
//  2. Every product must exist and be active; a chosen pack (unit) must be of that product and active. The PRICE is read from the database
//     (the unit's selling price, or the product's for the base unit): a price is never typed here, so a cashier cannot change it. A price of 0 is refused (`price_not_set`).
//  3. The figures come from `computeSaleTotals` (4.20). A discount of any kind needs `sales.discount` as well (`forbidden` otherwise).
//  4. FEFO (4.10 / fefo.ts): each line takes from the batches that expire first. Expired or inactive batches are skipped, never sold; if the valid stock is not
//     enough the WHOLE sale is refused (`insufficient_stock`, with the number of the line). Several lines of the same product share the same stock, in the order given.
//  5. The sale is inserted as a draft, then its lines and `sale_item_batches`, then one `sale` movement per (batch, location) through `applyStockMovement`
//     (the one door stock goes through; it refuses negative stock), then the sale becomes `completed`. The database triggers check the lines again.
//
// Rules kept here:
//  - The business date is today (no back-dating). The seller is the person. The invoice number is generated (`S-YYYYMMDD-XXXXXX`) unless one is given;
//    a generated number that is already taken is retried with a new one (up to 5 times), a given one that is taken is `invoice_taken`.
//  - Every movement carries `reference_type = sale` and the sale id, so a balance can always be explained by its documents.
//  - PAYMENT (4.23.2): when the request holds `payments` (even an empty list), `planSalePayment` (4.23.1) checks them against the total INSIDE this transaction, before
//    anything is written (`payment_invalid`, `payment_required`, `underpaid`, `change_not_cash`; these errors never carry a `line`, which is a cart line). After the sale is
//    completed, one `payments` row (direction in, posted) is written per method with what STAYED with the pharmacy (the change is already taken out of cash), tied to the
//    sale, the shift and the customer; the cash row also writes ONE `cash_movements` row (type sale, + the cash that stayed, `payment_id` set) on the same shift, so the
//    drawer explains itself. A sale with a customer may leave a remainder (on account): nothing is written for the remainder. A request WITHOUT `payments` keeps the
//    old behaviour (no payment rows, `payment` is null in the result): the screen of 4.23.4 will always send them.
//  - Printing is stage 5.
//  - The audit event holds numbers only: lines, movements, units (and the number of payment rows when payments were sent). Never an invoice number, a batch number, a product, a customer, a method or an amount.
//  - What is thrown inside a transaction is wrapped by the storage layer: our own reason is kept, as purchases.ts does.
import { allocateFefo, InsufficientStockError } from "./fefo.ts";
import { SALE_DISCOUNT_PERMISSION, SaleTotalsError, computeSaleTotals, saleHasDiscount, type SaleDiscount, type SaleLineFigures, type SaleTotals } from "./sale-totals.ts";
import { SALE_CHANGE_METHOD, SalePaymentError, planSalePayment, type SalePaymentErrorCode, type SalePaymentInput, type SalePaymentPlan } from "./sale-payment.ts";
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
/** Same shape as Storage of @sis/db. */
export interface SaleStore {
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const SALE_CREATE_PERMISSION = "sales.create";
export const SALE_REFERENCE_TYPE = "sale";
export const SALE_INVOICE_NO_MAX = 50;
const INVOICE_RETRIES = 5;

export type SaleErrorCode =
  | "lines_invalid" | "line_invalid" | "quantity_invalid" | "discount_invalid" | "tax_invalid" | "amount_too_large" | "price_not_set"
  | "product_not_found" | "product_inactive" | "unit_not_found" | "unit_inactive" | "customer_not_found" | "customer_inactive"
  | "no_open_shift" | "invoice_invalid" | "invoice_taken" | "insufficient_stock" | "batch_expired"
  | "payment_invalid" | "payment_required" | "underpaid" | "change_not_cash" | "conflict" | "forbidden" | "failed";

export class SaleError extends Error {
  readonly code: SaleErrorCode;
  /** For `insufficient_stock` and line errors: the position (from 0) of the line in the request. Never a typed value. */
  readonly line: number | undefined;
  constructor(code: SaleErrorCode, line?: number) {
    super(`sale error: ${code}`); // never include typed values
    this.name = "SaleError";
    this.code = code;
    this.line = line;
  }
}
const fail = (code: SaleErrorCode, line?: number): SaleError => new SaleError(code, line);

/** The three that name the situation keep their name; every structural problem of the payment list is `payment_invalid`. */
function paymentErrorCode(code: SalePaymentErrorCode): SaleErrorCode {
  return code === "payment_required" || code === "underpaid" || code === "change_not_cash" ? code : "payment_invalid";
}

const text = (value: string | number | null | undefined): string => String(value);
const whole = (value: string | number | null | undefined): number => Number(value);
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (today: string | undefined): string => (today !== undefined && DATE.test(today) ? today : todayText());

// ---------------------------------------------------------------- input and output

export interface SaleLineInput {
  productId: string;
  /** The pack the line is counted in (a `product_units` id of this product). `null` or left out: the base unit. */
  unitId?: string | null | undefined;
  /** How many of that unit: a whole number from 1. */
  unitQuantity: number;
  discount?: SaleDiscount | undefined;
  /** Tax rate in basis points (1 % = 100). Left out: 0. */
  taxRateBasisPoints?: number | undefined;
}
export interface NewSale {
  lines: readonly SaleLineInput[];
  invoiceDiscount?: SaleDiscount | undefined;
  customerId?: string | null | undefined;
  /** Left out: a number is generated. */
  invoiceNo?: string | undefined;
  /** How the sale is paid (4.23.2): a method and an amount per line, as `planSalePayment` reads them. Left out: no payment is recorded (old behaviour). */
  payments?: readonly SalePaymentInput[] | undefined;
}
export interface SaleOptions {
  /** YYYY-MM-DD, for tests. Left out: the device date. */
  today?: string | undefined;
  /** For tests: the generator of invoice numbers. */
  newInvoiceNo?: ((today: string) => string) | undefined;
}
export interface SavedSaleBatch { batchId: string; quantity: number }
export interface SavedSaleLine { saleItemId: string; productId: string; quantity: number; batches: SavedSaleBatch[] }
export interface SaleResult {
  saleId: string;
  invoiceNo: string;
  businessDate: string;
  shiftId: string;
  totals: SaleTotals;
  lines: SavedSaleLine[];
  /** Base units taken out of stock, over all lines. */
  units: number;
  /** The payment as decided by `planSalePayment` (change, what remains, status); null when the request had no `payments`. */
  payment: SalePaymentPlan | null;
}

/** `S-YYYYMMDD-` and six random letters/digits. */
export function generateInvoiceNo(today: string): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let suffix = "";
  for (let i = 0; i < 6; i += 1) suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  return `S-${today.replaceAll("-", "")}-${suffix}`;
}

function cleanInvoiceNo(value: unknown): string {
  if (typeof value !== "string") throw fail("invoice_invalid");
  const no = value.normalize("NFKC").replace(/\s+/gu, " ").trim();
  if (no === "" || [...no].length > SALE_INVOICE_NO_MAX || /[\p{Cc}\p{Cf}]/u.test(no)) throw fail("invoice_invalid");
  return no;
}

// ---------------------------------------------------------------- reading what the sale needs (inside the transaction)

const PAGE = 1000;
async function everything(tx: Reader, table: string, where?: Record<string, Condition>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await tx.list(table, { ...(where ? { where } : {}), limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

interface StockRow { balanceId: string; batchId: string; locationId: string | null; quantity: number; expiryDate: string }
interface ResolvedLine { productId: string; unitId: string | null; unitFactor: number; unitQuantity: number; quantity: number; unitPrice: number }

async function resolveLine(tx: Reader, raw: unknown, index: number): Promise<ResolvedLine> {
  if (typeof raw !== "object" || raw === null) throw fail("line_invalid", index);
  const line = raw as Record<string, unknown>;
  const productId = line["productId"];
  if (typeof productId !== "string" || productId === "") throw fail("line_invalid", index);
  const unit = line["unitId"] ?? null;
  if (unit !== null && (typeof unit !== "string" || unit === "")) throw fail("line_invalid", index);
  const unitQuantity = line["unitQuantity"];
  if (typeof unitQuantity !== "number" || !Number.isSafeInteger(unitQuantity) || unitQuantity < 1) throw fail("quantity_invalid", index);
  const product = await tx.get("products", productId);
  if (product === undefined) throw fail("product_not_found", index);
  if (product["status"] !== "active") throw fail("product_inactive", index);
  let factor = 1;
  let unitPrice = whole(product["selling_price"]);
  if (unit !== null) {
    const found = await tx.get("product_units", unit);
    if (found === undefined || text(found["product_id"]) !== productId) throw fail("unit_not_found", index);
    if (found["status"] !== "active") throw fail("unit_inactive", index);
    factor = whole(found["factor"]);
    unitPrice = whole(found["selling_price"]);
  }
  if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) throw fail("price_not_set", index);
  const quantity = unitQuantity * factor;
  if (!Number.isSafeInteger(quantity)) throw fail("quantity_invalid", index);
  return { productId, unitId: unit, unitFactor: factor, unitQuantity, quantity, unitPrice };
}

/** The stock rows (batch x location) of a product that can be sold: active batch with stock. Expiry is judged by `allocateFefo`. */
async function stockRowsOf(tx: Reader, productId: string): Promise<StockRow[]> {
  const batches = new Map((await everything(tx, "batches", { product_id: productId })).map((b) => [text(b["id"]), b]));
  const rows: StockRow[] = [];
  for (const balance of await everything(tx, "inventory_balances", { product_id: productId })) {
    const quantity = whole(balance["quantity"]);
    const batch = batches.get(text(balance["batch_id"]));
    if (quantity <= 0 || batch === undefined || batch["status"] !== "active") continue;
    rows.push({
      balanceId: text(balance["id"]), batchId: text(balance["batch_id"]),
      locationId: balance["location_id"] === null || balance["location_id"] === undefined ? null : text(balance["location_id"]), quantity, expiryDate: text(batch["expiry_date"]),
    });
  }
  return rows;
}

// ---------------------------------------------------------------- the operation

async function saveOnce(store: SaleStore, scope: Scope, input: NewSale, invoiceNo: string, today: string): Promise<SaleResult> {
  let reason: SaleError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(SALE_CREATE_PERMISSION);
        const shift = (await tx.list("shifts", { where: { user_id: scope.userId, status: "open" }, limit: 1 }))[0];
        if (shift === undefined) throw fail("no_open_shift");
        const shiftId = text(shift["id"]);
        const customerId = input.customerId ?? null;
        if (customerId !== null) {
          const customer = typeof customerId === "string" && customerId !== "" ? await tx.get("customers", customerId) : undefined;
          if (customer === undefined) throw fail("customer_not_found");
          if (customer["status"] !== "active") throw fail("customer_inactive");
        }

        // 1. what each line is, and its price, from the database
        const resolved: ResolvedLine[] = [];
        for (const [index, raw] of input.lines.entries()) resolved.push(await resolveLine(tx, raw, index));
        const figures: SaleLineFigures[] = resolved.map((r, i) => {
          const typed = input.lines[i] as SaleLineInput;
          return { unitQuantity: r.unitQuantity, unitPrice: r.unitPrice, discount: typed.discount, taxRateBasisPoints: typed.taxRateBasisPoints };
        });
        const totals = computeSaleTotals(figures, input.invoiceDiscount);
        if (saleHasDiscount(totals)) tx.require(SALE_DISCOUNT_PERMISSION);
        // the payment is judged BEFORE anything is written; a customer is what allows a remainder (a sale on account)
        const payment: SalePaymentPlan | null = input.payments === undefined ? null : planSalePayment({ total: totals.total, payments: input.payments, hasCustomer: customerId !== null });

        // 2. FEFO over the stock rows, in memory first: nothing is written if any line is short
        const stock = new Map<string, StockRow[]>();
        const plan: { rowId: string; row: StockRow; quantity: number }[][] = [];
        for (const [index, line] of resolved.entries()) {
          let rows = stock.get(line.productId);
          if (rows === undefined) { rows = await stockRowsOf(tx, line.productId); stock.set(line.productId, rows); }
          let taken;
          try {
            taken = allocateFefo(rows.map((r) => ({ id: r.balanceId, quantity: r.quantity, expiryDate: r.expiryDate })), line.quantity, today);
          } catch (error) {
            if (error instanceof InsufficientStockError) throw fail("insufficient_stock", index);
            throw error;
          }
          const parts = taken.map((t) => ({ rowId: t.batchId, row: rows.find((r) => r.balanceId === t.batchId) as StockRow, quantity: t.quantity }));
          for (const part of parts) part.row.quantity -= part.quantity; // later lines of the same product see what is left
          plan.push(parts);
        }

        // 3. write: the sale as a draft, its lines, its batches, the movements, then completed
        const saleId = await tx.insert("sales", {
          invoice_no: invoiceNo, business_date: today, customer_id: customerId, seller_id: scope.userId, shift_id: shiftId,
          subtotal: totals.subtotal, discount: totals.discount, tax: totals.tax, total: totals.total, status: "draft",
        });
        const saved: SavedSaleLine[] = [];
        let units = 0;
        let movements = 0;
        for (const [index, line] of resolved.entries()) {
          const money = totals.lines[index] as SaleTotals["lines"][number];
          const itemId = await tx.insert("sale_items", {
            sale_id: saleId, product_id: line.productId, product_unit_id: line.unitId, unit_quantity: line.unitQuantity, unit_factor: line.unitFactor,
            quantity: line.quantity, unit_price: line.unitPrice, discount: money.discount, tax: money.tax, line_total: money.lineTotal,
          });
          const parts = plan[index] as { row: StockRow; quantity: number }[];
          const perBatch = new Map<string, number>(); // one sale_item_batches row per batch, even if the batch sits in two locations
          for (const part of parts) perBatch.set(part.row.batchId, (perBatch.get(part.row.batchId) ?? 0) + part.quantity);
          for (const [batchId, quantity] of perBatch) await tx.insert("sale_item_batches", { sale_item_id: itemId, batch_id: batchId, quantity });
          for (const part of parts) {
            await applyStockMovement(tx, {
              productId: line.productId, batchId: part.row.batchId, locationId: part.row.locationId, type: "sale", quantity: -part.quantity,
              referenceType: SALE_REFERENCE_TYPE, referenceId: saleId,
            }, { today });
            movements += 1;
          }
          units += line.quantity;
          saved.push({ saleItemId: itemId, productId: line.productId, quantity: line.quantity, batches: [...perBatch].map(([batchId, quantity]) => ({ batchId, quantity })) });
        }
        await tx.update("sales", saleId, { status: "completed" });
        let paymentRows = 0;
        for (const line of payment?.lines ?? []) {
          const paymentId = await tx.insert("payments", { direction: "in", method: line.method, amount: line.amount, sale_id: saleId, customer_id: customerId, shift_id: shiftId, status: "posted" });
          paymentRows += 1;
          if (line.method === SALE_CHANGE_METHOD) await tx.insert("cash_movements", { shift_id: shiftId, payment_id: paymentId, type: "sale", amount: line.amount });
        }
        const counts: Record<string, string> = { lines: String(resolved.length), movements: String(movements), units: String(units) };
        if (payment !== null) counts["payments"] = String(paymentRows);
        await tx.audit({ action: "sale.create", entityType: "sale", entityId: saleId, metadata: counts });
        return { saleId, invoiceNo, businessDate: today, shiftId, totals, lines: saved, units, payment };
      } catch (error) {
        if (error instanceof SaleError) reason = error;
        else if (error instanceof SalePaymentError) reason = fail(paymentErrorCode(error.code)); // no line: the position of a payment is not a cart line
        else if (error instanceof SaleTotalsError) reason = fail(error.code === "price_invalid" ? "price_not_set" : error.code);
        else if (error instanceof StockError) reason = fail(error.code === "insufficient_stock" ? "insufficient_stock" : error.code === "batch_expired" ? "batch_expired" : error.code === "conflict" ? "conflict" : error.code === "forbidden" ? "forbidden" : "failed");
        throw error;
      }
    }, { action: "sale.create", entityType: "sale" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "unique" ? "invoice_taken" : code === "conflict" ? "conflict" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/**
 * Saves a sale and takes its stock by FEFO, in one transaction. Needs `sales.create` (and `sales.discount` when the sale holds any discount).
 * Refused, with nothing written, for: no open shift, an unknown or inactive product, pack or customer, a product with no selling price, a bad
 * quantity, discount or tax, not enough valid (non-expired) stock for a line, or a used invoice number. Never throws anything but `SaleError`.
 */
export async function createSale(store: SaleStore, scope: Scope, input: NewSale, options: SaleOptions = {}): Promise<SaleResult> {
  const today = dayOf(options.today);
  if (typeof input !== "object" || input === null || !Array.isArray(input.lines) || input.lines.length < 1) throw fail("lines_invalid");
  const given = input.invoiceNo === undefined ? undefined : cleanInvoiceNo(input.invoiceNo);
  const make = options.newInvoiceNo ?? generateInvoiceNo;
  for (let attempt = 1; ; attempt += 1) {
    const invoiceNo = given ?? cleanInvoiceNo(make(today));
    try {
      return await saveOnce(store, scope, input, invoiceNo, today);
    } catch (error) {
      if (error instanceof SaleError && error.code === "invoice_taken" && given === undefined && attempt < INVOICE_RETRIES) continue;
      throw error;
    }
  }
}
