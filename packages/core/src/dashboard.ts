// Task 4.27 — real dashboard figures. Read-only, permission-aware and pharmacy-scoped.
// Amounts are whole integers in the smallest currency unit, as stored by the sales/purchases modules.
// Charts and alerts deliberately remain task 4.28.
import { EXPIRY_SOON_DAYS_DEFAULT } from "./batches.ts";
import { stockLevelOf, todayText } from "./stock.ts";

export type DashboardValue = string | number | null;
export type DashboardRow = Record<string, DashboardValue>;
export type DashboardCondition =
  | DashboardValue
  | { op: "ne" | "lt" | "lte" | "gt" | "gte" | "like"; value: string | number }
  | { op: "in"; value: readonly (string | number)[] };
export interface DashboardListOptions {
  where?: Record<string, DashboardCondition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
export interface DashboardReader {
  list(table: string, options?: DashboardListOptions): Promise<DashboardRow[]>;
  can(permission: string): boolean;
}
export interface DashboardScope { pharmacyId: string; userId: string }
/** Structural read-only subset of @sis/db Storage. This service has no write API. */
export interface DashboardStore {
  read<T>(scope: DashboardScope, work: (reader: DashboardReader) => Promise<T>): Promise<T>;
}
export interface DashboardNumbers {
  /** Device-local business date, YYYY-MM-DD. */
  today: string;
  /** Completed sales on today minus completed sale returns recorded on today. Null means no permission. */
  salesToday: number | null;
  /** Completed purchases on today minus completed purchase returns recorded on today. Null means no permission. */
  purchasesToday: number | null;
  /** Active products whose total on-hand quantity is at or below min_stock. Null means no permission. */
  lowStock: number | null;
  /** Active batches expiring within the next 90 days (inclusive) that still have positive stock. */
  expiring: number | null;
}
export type DashboardErrorCode = "date_invalid" | "data_invalid" | "forbidden" | "failed";
export class DashboardError extends Error {
  readonly code: DashboardErrorCode;
  constructor(code: DashboardErrorCode) {
    super(`dashboard error: ${code}`);
    this.name = "DashboardError";
    this.code = code;
  }
}
const fail = (code: DashboardErrorCode): DashboardError => new DashboardError(code);
const PAGE_SIZE = 1000;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function plusDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function wholeNonNegative(value: DashboardValue | undefined): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 0) throw fail("data_invalid");
  return number;
}
function rowId(value: DashboardValue | undefined): string {
  if (typeof value !== "string" || value.length === 0) throw fail("data_invalid");
  return value;
}
function sumColumn(rows: readonly DashboardRow[], column: string): number {
  let sum = 0;
  for (const row of rows) {
    sum += wholeNonNegative(row[column]);
    if (!Number.isSafeInteger(sum)) throw fail("data_invalid");
  }
  return sum;
}
function addToMap(map: Map<string, number>, key: string, amount: number): void {
  const next = (map.get(key) ?? 0) + amount;
  if (!Number.isSafeInteger(next)) throw fail("data_invalid");
  map.set(key, next);
}
async function allRows(reader: DashboardReader, table: string, where?: Record<string, DashboardCondition>): Promise<DashboardRow[]> {
  const rows: DashboardRow[] = [];
  for (;;) {
    const page = await reader.list(table, { ...(where ? { where } : {}), limit: PAGE_SIZE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
  }
}
function readFailure(error: unknown): DashboardError {
  if (error instanceof DashboardError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}

/**
 * Reads the four task-3.14 dashboard tiles in one scoped read.
 * A zero is a real measured zero; null means the signed-in user cannot see that metric.
 * Sales/purchases include completed documents only and subtract completed returns whose business date is today.
 * Low stock includes active products at or below their minimum, including zero stock.
 * Expiring counts active batches with stock, from today through today + 90 calendar days.
 */
export async function getDashboardNumbers(
  store: DashboardStore,
  scope: DashboardScope,
  options: { today?: string } = {},
): Promise<DashboardNumbers> {
  const today = options.today ?? todayText();
  if (!validDate(today)) throw fail("date_invalid");
  const expiryThrough = plusDays(today, EXPIRY_SOON_DAYS_DEFAULT);
  let reason: DashboardError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try {
        let salesToday: number | null = null;
        if (reader.can("sales.view") || reader.can("sales.view_all")) {
          const sales = await allRows(reader, "sales", { business_date: today, status: "completed" });
          const returns = await allRows(reader, "sale_returns", { business_date: today, status: "completed" });
          salesToday = sumColumn(sales, "total") - sumColumn(returns, "total");
          if (!Number.isSafeInteger(salesToday)) throw fail("data_invalid");
        }

        let purchasesToday: number | null = null;
        if (reader.can("purchases.view")) {
          const purchases = await allRows(reader, "purchases", { business_date: today, status: "completed" });
          const returns = await allRows(reader, "purchase_returns", { business_date: today, status: "completed" });
          purchasesToday = sumColumn(purchases, "total") - sumColumn(returns, "total");
          if (!Number.isSafeInteger(purchasesToday)) throw fail("data_invalid");
        }

        const canReadInventory = reader.can("inventory.view");
        const canReadProducts = reader.can("products.view");
        let lowStock: number | null = null;
        let expiring: number | null = null;
        if (canReadInventory) {
          const balances = await allRows(reader, "inventory_balances");
          const quantityByBatch = new Map<string, number>();
          const quantityByProduct = new Map<string, number>();
          for (const balance of balances) {
            const quantity = wholeNonNegative(balance["quantity"]);
            const batchId = balance["batch_id"];
            const productId = balance["product_id"];
            if (batchId !== null && batchId !== undefined && batchId !== "") {
              addToMap(quantityByBatch, rowId(batchId), quantity);
            }
            if (productId !== null && productId !== undefined && productId !== "") {
              addToMap(quantityByProduct, rowId(productId), quantity);
            }
          }

          const batches = await allRows(reader, "batches", {
            status: "active",
            expiry_date: { op: "gte", value: today },
          });
          const expiringIds = new Set<string>();
          for (const batch of batches) {
            const expiryDate = batch["expiry_date"];
            if (typeof expiryDate !== "string" || !validDate(expiryDate)) throw fail("data_invalid");
            if (expiryDate <= expiryThrough && (quantityByBatch.get(rowId(batch["id"])) ?? 0) > 0) {
              expiringIds.add(rowId(batch["id"]));
            }
          }
          expiring = expiringIds.size;

          if (canReadProducts) {
            const products = await allRows(reader, "products", { status: "active" });
            let count = 0;
            for (const product of products) {
              const quantity = quantityByProduct.get(rowId(product["id"])) ?? 0;
              const minimum = wholeNonNegative(product["min_stock"]);
              if (stockLevelOf(quantity, minimum, null) !== "ok") count += 1;
            }
            lowStock = count;
          }
        }

        return { today, salesToday, purchasesToday, lowStock, expiring };
      } catch (error) {
        if (error instanceof DashboardError) reason = error;
        throw error;
      }
    });
  } catch (error) {
    if (reason) throw reason;
    throw readFailure(error);
  }
}
