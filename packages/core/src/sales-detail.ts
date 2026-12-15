// Task 4.24.2. Read-only detail of one saved sale. No edit, void, refund or stock operation.
// Sales row-level scope is enforced by @sis/db. Catalogue labels are current labels, not historical snapshots.
type Value = string | number | null;
type Row = Record<string, Value>;
type Scope = { pharmacyId: string; userId: string };
type Condition = Value | { op: "in"; value: readonly (string | number)[] };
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
}
export interface SaleDetailStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export type SaleDetailStatus = "draft" | "completed" | "void";
export type SaleDetailPaymentDirection = "in" | "out";
export type SaleDetailPaymentMethod = "cash" | "card" | "bank_transfer" | "wallet" | "other";
export type SaleDetailPaymentStatus = "posted" | "void";
export type SaleDetailErrorCode = "invalid_id" | "forbidden" | "not_found" | "failed";

export class SaleDetailError extends Error {
  readonly code: SaleDetailErrorCode;
  constructor(code: SaleDetailErrorCode) {
    super(`sale detail error: ${code}`);
    this.name = "SaleDetailError";
    this.code = code;
  }
}
const fail = (code: SaleDetailErrorCode): SaleDetailError => new SaleDetailError(code);
const text = (value: Value | undefined): string => String(value ?? "");
const whole = (value: Value | undefined): number => Number(value ?? 0);
const nullable = (value: Value | undefined): string | null => value === null || value === undefined ? null : String(value);
const PAGE = 500;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function allRows(reader: Reader, table: string, where: Record<string, Condition>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { where, orderBy: [{ column: "created_at" }, { column: "id" }], limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function rowsForIds(reader: Reader, table: string, ids: readonly string[]): Promise<Row[]> {
  const rows: Row[] = [];
  // Stay below SQLite's conservative bound for bound parameters, even for an unusually large invoice.
  for (let start = 0; start < ids.length; start += 200) {
    const group = ids.slice(start, start + 200);
    if (group.length) rows.push(...await reader.list(table, { where: { id: { op: "in", value: group } }, limit: 500 }));
  }
  return rows;
}

function mapReadError(error: unknown): SaleDetailError {
  if (error instanceof SaleDetailError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}

export interface SaleDetailLine {
  /** 1-based position in the stable stored order (created_at, then id). */
  lineNo: number;
  id: string;
  productId: string;
  /** Current catalogue label; the schema does not preserve a product-name snapshot on sale_items. */
  productName: string | null;
  /** Current base-unit label, or null when catalogue access is not granted. */
  baseUnit: string | null;
  unitId: string | null;
  /** Current pack-unit label; for the base unit this equals baseUnit. */
  unitName: string | null;
  unitQuantity: number;
  unitFactor: number;
  /** Quantity in base units, as saved on sale_items. */
  quantity: number;
  unitPrice: number;
  discount: number;
  tax: number;
  lineTotal: number;
}

export interface SaleDetailPayment {
  id: string;
  direction: SaleDetailPaymentDirection;
  method: SaleDetailPaymentMethod;
  /** Persisted amount retained by the pharmacy, not the cash tendered before change. */
  amount: number;
  status: SaleDetailPaymentStatus;
  createdAt: number;
  shiftId: string | null;
}

export interface SaleDetail {
  id: string;
  invoiceNo: string;
  /** YYYY-MM-DD */
  businessDate: string;
  customerId: string | null;
  /** Null unless the caller has customers.view or the customer row is unavailable. */
  customerName: string | null;
  sellerId: string;
  /** May be null when the user directory does not expose this seller to the caller. */
  sellerName: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  status: SaleDetailStatus;
  version: number;
  lines: SaleDetailLine[];
  /** All persisted payment rows for this sale, including void rows. */
  payments: SaleDetailPayment[];
}

/**
 * Reads a single sale's header, saved line amounts and persisted payment rows.
 * Requires sales.view or sales.view_all; @sis/db further restricts sales.view to the signed-in seller.
 * Optional names are only read when the caller has the corresponding catalogue/customer permission.
 */
export async function getSaleDetail(store: SaleDetailStore, scope: Scope, saleId: string): Promise<SaleDetail> {
  if (typeof saleId !== "string" || !UUID.test(saleId)) throw fail("invalid_id");
  let reason: SaleDetailError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try {
        if (!reader.can("sales.view") && !reader.can("sales.view_all")) throw fail("forbidden");
        const sale = await reader.get("sales", saleId);
        // A sale hidden by the seller-only row policy is indistinguishable from a missing sale.
        if (!sale) throw fail("not_found");

        const [lineRows, paymentRows] = await Promise.all([
          allRows(reader, "sale_items", { sale_id: saleId }),
          allRows(reader, "payments", { sale_id: saleId }),
        ]);

        const productsAllowed = reader.can("products.view");
        const productIds = [...new Set(lineRows.map((line) => text(line["product_id"])).filter(Boolean))];
        const unitIds = [...new Set(lineRows.map((line) => nullable(line["product_unit_id"])).filter((id): id is string => id !== null))];
        const [products, units] = productsAllowed && productIds.length > 0
          ? await Promise.all([
            rowsForIds(reader, "products", productIds),
            unitIds.length > 0 ? rowsForIds(reader, "product_units", unitIds) : Promise.resolve([]),
          ])
          : [[], []];
        const productById = new Map(products.map((row) => [text(row["id"]), row]));
        const unitById = new Map(units.map((row) => [text(row["id"]), row]));

        const customersAllowed = reader.can("customers.view");
        const customerId = nullable(sale["customer_id"]);
        const [customer, seller] = await Promise.all([
          customersAllowed && customerId !== null ? reader.get("customers", customerId) : Promise.resolve(undefined),
          reader.get("users", text(sale["seller_id"])),
        ]);

        const lines = lineRows.map((line, index): SaleDetailLine => {
          const productId = text(line["product_id"]);
          const product = productById.get(productId);
          const unitId = nullable(line["product_unit_id"]);
          const unit = unitId === null ? undefined : unitById.get(unitId);
          const baseUnit = productsAllowed && product ? text(product["base_unit"]) : null;
          return {
            lineNo: index + 1,
            id: text(line["id"]),
            productId,
            productName: productsAllowed && product ? text(product["name"]) : null,
            baseUnit,
            unitId,
            unitName: unitId === null ? baseUnit : unit ? text(unit["name"]) : null,
            unitQuantity: whole(line["unit_quantity"]),
            unitFactor: whole(line["unit_factor"]),
            quantity: whole(line["quantity"]),
            unitPrice: whole(line["unit_price"]),
            discount: whole(line["discount"]),
            tax: whole(line["tax"]),
            lineTotal: whole(line["line_total"]),
          };
        });

        const payments = paymentRows.map((payment): SaleDetailPayment => ({
          id: text(payment["id"]),
          direction: payment["direction"] === "out" ? "out" : "in",
          method: payment["method"] === "card" || payment["method"] === "bank_transfer" || payment["method"] === "wallet" || payment["method"] === "other"
            ? payment["method"] : "cash",
          amount: whole(payment["amount"]),
          status: payment["status"] === "void" ? "void" : "posted",
          createdAt: whole(payment["created_at"]),
          shiftId: nullable(payment["shift_id"]),
        }));

        return {
          id: text(sale["id"]),
          invoiceNo: text(sale["invoice_no"]),
          businessDate: text(sale["business_date"]),
          customerId,
          customerName: customersAllowed && customer ? text(customer["name"]) : null,
          sellerId: text(sale["seller_id"]),
          sellerName: seller ? text(seller["display_name"]) : null,
          subtotal: whole(sale["subtotal"]),
          discount: whole(sale["discount"]),
          tax: whole(sale["tax"]),
          total: whole(sale["total"]),
          status: sale["status"] === "void" ? "void" : sale["status"] === "draft" ? "draft" : "completed",
          version: whole(sale["row_version"]),
          lines,
          payments,
        };
      } catch (error) {
        // @sis/db normalizes errors at the storage boundary; retain our stable domain codes across that boundary.
        if (error instanceof SaleDetailError) reason = error;
        throw error;
      }
    });
  } catch (error) {
    if (reason) throw reason;
    throw mapReadError(error);
  }
}
