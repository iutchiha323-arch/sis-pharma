// Tasks 4.24.1 and 4.25. Read-only sales history query (سجل المبيعات), including posted refunds and completed returns.
// Return creation remains a separate atomic operation in sale-return.ts.
// Row-level visibility is enforced again by @sis/db: sales.view sees the caller's sales; sales.view_all sees all sellers.
// Seller names come from the users table, which @sis/db shows to a person only for their own row unless they hold users.view.
import { checkExpiryDate } from "./batches.ts";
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
  can(permission: string): boolean;
}
export interface SalesHistoryStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export const SALES_HISTORY_PAGE_MAX = 200;
export type SaleHistoryStatus = "draft" | "completed" | "void";
export type SaleHistoryStatusFilter = SaleHistoryStatus | "all";
export type SaleHistoryPaymentStatus = "paid" | "partial" | "no_records";

export type SaleHistoryErrorCode = "filter_invalid" | "forbidden" | "failed";
export class SaleHistoryError extends Error {
  readonly code: SaleHistoryErrorCode;
  constructor(code: SaleHistoryErrorCode) {
    super(`sale history error: ${code}`);
    this.name = "SaleHistoryError";
    this.code = code;
  }
}
const fail = (code: SaleHistoryErrorCode): SaleHistoryError => new SaleHistoryError(code);
const text = (value: string | number | null | undefined): string => String(value ?? "");
const whole = (value: string | number | null | undefined): number => Number(value ?? 0);
const nullable = (value: string | number | null | undefined): string | null => value === null || value === undefined ? null : String(value);
const PAGE = 1000;

async function everything(reader: Reader, table: string, where?: Record<string, Condition>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { ...(where ? { where } : {}), limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

function readFailure(error: unknown): SaleHistoryError {
  if (error instanceof SaleHistoryError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}

async function readOnly<T>(store: SalesHistoryStore, scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T> {
  let reason: SaleHistoryError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try { return await work(reader); }
      catch (error) { if (error instanceof SaleHistoryError) reason = error; throw error; }
    });
  } catch (error) {
    if (reason) throw reason;
    throw readFailure(error);
  }
}

export interface SaleHistorySummary {
  id: string;
  invoiceNo: string;
  /** YYYY-MM-DD */
  businessDate: string;
  customerId: string | null;
  /** Null when the signed-in person does not have customers.view. */
  customerName: string | null;
  sellerId: string;
  /** Null when the signed-in person cannot read that user's row (the users policy shows other people only with users.view). */
  sellerName: string | null;
  subtotal: number;
  discount: number;
  tax: number;
  total: number;
  status: SaleHistoryStatus;
  lineCount: number;
  /** Net amount retained by the pharmacy: posted incoming payments minus posted refunds. */
  paidAmount: number;
  /** Remaining amount after completed returns and net payments; not a debt ledger or credit-limit decision. */
  remainingAmount: number;
  /** Total amount of completed returns applied to this invoice. */
  returnedAmount: number;
  /** No payment rows is deliberately not labelled as on-account: legacy callers could omit payments. */
  paymentStatus: SaleHistoryPaymentStatus;
  /** Version of the sale row at the time it was read. */
  version: number;
}
export interface SaleHistoryPage {
  items: SaleHistorySummary[];
  total: number;
}
export interface ListSalesOptions {
  query?: string;
  customerId?: string;
  sellerId?: string;
  status?: SaleHistoryStatusFilter;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

/**
 * Reads a paged sales history, newest first. Search matches invoice number, customer name (when permitted) and seller name (when readable).
 * Date bounds are inclusive. `sales.view` is restricted to the current seller by the storage policy; `sales.view_all` sees every seller.
 * The result contains no sale lines or mutation actions; those belong to a later 4.24 task.
 */
export async function listSales(
  store: SalesHistoryStore, scope: Scope, options: ListSalesOptions = {},
): Promise<SaleHistoryPage> {
  const limit = options.limit ?? 50;
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > SALES_HISTORY_PAGE_MAX || !Number.isSafeInteger(offset) || offset < 0) throw fail("filter_invalid");
  const status = options.status ?? "all";
  if (status !== "all" && status !== "draft" && status !== "completed" && status !== "void") throw fail("filter_invalid");
  for (const id of [options.customerId, options.sellerId]) {
    if (id !== undefined && (typeof id !== "string" || id.trim() === "")) throw fail("filter_invalid");
  }
  if (options.query !== undefined && (typeof options.query !== "string" || [...options.query].length > 120)) throw fail("filter_invalid");
  const fromCheck = options.from === undefined ? undefined : checkExpiryDate(options.from);
  const toCheck = options.to === undefined ? undefined : checkExpiryDate(options.to);
  if (fromCheck !== undefined && !fromCheck.ok || toCheck !== undefined && !toCheck.ok) throw fail("filter_invalid");
  const from = fromCheck?.ok ? fromCheck.date : undefined;
  const to = toCheck?.ok ? toCheck.date : undefined;
  if (from !== undefined && to !== undefined && from > to) throw fail("filter_invalid");
  const folded = foldForSearch(options.query ?? "");
  const words = folded === "" ? [] : folded.split(" ");

  try {
    return await readOnly(store, scope, async (reader) => {
      if (!reader.can("sales.view") && !reader.can("sales.view_all")) throw fail("forbidden");
      const where: Record<string, Condition> = {};
      if (status !== "all") where["status"] = status;
      if (options.customerId !== undefined) where["customer_id"] = options.customerId;
      if (options.sellerId !== undefined) where["seller_id"] = options.sellerId;
      // @sis/db applies the per-seller SQL scope to this table for sales.view users.
      const sales = (await everything(reader, "sales", where)).filter((sale) => {
        const day = text(sale["business_date"]);
        return (from === undefined || day >= from) && (to === undefined || day <= to);
      });

      const customerIds = [...new Set(sales.map((sale) => nullable(sale["customer_id"])).filter((id): id is string => id !== null))];
      const sellerIds = [...new Set(sales.map((sale) => text(sale["seller_id"])).filter(Boolean))];
      const customersAllowed = reader.can("customers.view");
      const [customers, users] = await Promise.all([
        customersAllowed && customerIds.length > 0 ? everything(reader, "customers", { id: { op: "in", value: customerIds } }) : Promise.resolve([]),
        sellerIds.length > 0 ? everything(reader, "users", { id: { op: "in", value: sellerIds } }) : Promise.resolve([]),
      ]);
      const customerNames = new Map(customers.map((row) => [text(row["id"]), text(row["name"])]));
      const sellerNames = new Map(users.map((row) => [text(row["id"]), text(row["display_name"])]));
      const matching = sales.filter((sale) => {
        if (words.length === 0) return true;
        const customerName = customersAllowed ? customerNames.get(text(sale["customer_id"])) ?? "" : "";
        const sellerName = sellerNames.get(text(sale["seller_id"])) ?? "";
        const haystack = foldForSearch(`${text(sale["invoice_no"])} ${customerName} ${sellerName}`);
        return words.every((word) => haystack.includes(word));
      });
      matching.sort((a, b) =>
        text(b["business_date"]).localeCompare(text(a["business_date"])) ||
        whole(b["created_at"]) - whole(a["created_at"]) ||
        text(a["invoice_no"]).localeCompare(text(b["invoice_no"])) ||
        text(a["id"]).localeCompare(text(b["id"])),
      );
      const page = matching.slice(offset, offset + limit);
      const ids = page.map((sale) => text(sale["id"]));
      const [lines, payments, returns] = ids.length > 0 ? await Promise.all([
        everything(reader, "sale_items", { sale_id: { op: "in", value: ids } }),
        everything(reader, "payments", { sale_id: { op: "in", value: ids } }),
        everything(reader, "sale_returns", { sale_id: { op: "in", value: ids }, status: "completed" }),
      ]) : [[], [], []];
      const lineCounts = new Map<string, number>();
      for (const line of lines) {
        const id = text(line["sale_id"]);
        lineCounts.set(id, (lineCounts.get(id) ?? 0) + 1);
      }
      const paidBySale = new Map<string, number>();
      const postedCount = new Map<string, number>();
      for (const payment of payments) {
        if (payment["status"] !== "posted") continue;
        const id = text(payment["sale_id"]);
        const amount = whole(payment["amount"]);
        if (!Number.isSafeInteger(amount) || amount < 0) throw fail("failed");
        const signed = payment["direction"] === "in" ? amount : payment["direction"] === "out" ? -amount : undefined;
        if (signed === undefined) throw fail("failed");
        paidBySale.set(id, (paidBySale.get(id) ?? 0) + signed);
        postedCount.set(id, (postedCount.get(id) ?? 0) + 1);
      }
      const returnedBySale = new Map<string, number>();
      for (const header of returns) {
        const id = text(header["sale_id"]);
        const amount = whole(header["total"]);
        if (!Number.isSafeInteger(amount) || amount < 0) throw fail("failed");
        returnedBySale.set(id, (returnedBySale.get(id) ?? 0) + amount);
      }
      return {
        total: matching.length,
        items: page.map((sale): SaleHistorySummary => {
          const id = text(sale["id"]);
          const total = whole(sale["total"]);
          const returnedAmount = returnedBySale.get(id) ?? 0;
          if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(returnedAmount) || returnedAmount < 0 || returnedAmount > total) throw fail("failed");
          const netTotal = total - returnedAmount;
          const paidAmount = paidBySale.get(id) ?? 0;
          if (!Number.isSafeInteger(paidAmount) || paidAmount < 0 || paidAmount > netTotal) throw fail("failed");
          const hasPaymentRows = (postedCount.get(id) ?? 0) > 0;
          const paymentStatus: SaleHistoryPaymentStatus = netTotal === 0 || hasPaymentRows && paidAmount >= netTotal
            ? "paid" : hasPaymentRows ? "partial" : "no_records";
          return {
            id, invoiceNo: text(sale["invoice_no"]), businessDate: text(sale["business_date"]),
            customerId: nullable(sale["customer_id"]),
            customerName: customersAllowed && sale["customer_id"] !== null ? customerNames.get(text(sale["customer_id"])) ?? null : null,
            sellerId: text(sale["seller_id"]), sellerName: sellerNames.get(text(sale["seller_id"])) ?? null,
            subtotal: whole(sale["subtotal"]), discount: whole(sale["discount"]), tax: whole(sale["tax"]), total,
            status: sale["status"] === "void" ? "void" : sale["status"] === "draft" ? "draft" : "completed",
            lineCount: lineCounts.get(id) ?? 0, paidAmount, remainingAmount: Math.max(0, netTotal - paidAmount), returnedAmount, paymentStatus,
            version: whole(sale["row_version"]),
          };
        }),
      };
    });
  } catch (error) {
    throw readFailure(error);
  }
}
