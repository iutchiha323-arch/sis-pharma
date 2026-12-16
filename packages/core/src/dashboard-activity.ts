// Task 4.28 — read-only dashboard sales chart and stock/expiry alerts.
// This service deliberately does not recalculate or replace task 4.27's KPI figures.
import { EXPIRY_SOON_DAYS_DEFAULT } from "./batches.ts";
import { DashboardError, type DashboardCondition, type DashboardReader, type DashboardRow, type DashboardScope, type DashboardStore } from "./dashboard.ts";
import { stockLevelOf, todayText } from "./stock.ts";

export const DASHBOARD_CHART_DAYS = 7;
export const DASHBOARD_ALERTS_LIMIT = 10;

type DaySales = { readonly date: string; readonly grossSales: number; readonly returnedSales: number; readonly netSales: number };
export type DashboardAlertKind = "out_of_stock" | "low_stock" | "expiring";
export interface DashboardAlert {
  readonly id: string;
  readonly kind: DashboardAlertKind;
  readonly severity: "danger" | "warning";
  /** Null when the caller may read inventory but may not read product names. */
  readonly productName: string | null;
  readonly quantity: number;
  readonly minimum: number | null;
  readonly expiryDate: string | null;
  readonly daysRemaining: number | null;
}
export interface DashboardAlerts {
  readonly total: number;
  /** Highest-priority alerts first. At most DASHBOARD_ALERTS_LIMIT items are returned. */
  readonly items: readonly DashboardAlert[];
}
export interface DashboardActivity {
  readonly today: string;
  /** Seven local business dates, oldest first. Null means the caller cannot read sales. */
  readonly salesDays: readonly DaySales[] | null;
  /** Null means the caller cannot read inventory. */
  readonly alerts: DashboardAlerts | null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const fail = (code: "date_invalid" | "data_invalid" | "forbidden" | "failed") => new DashboardError(code);
function validDate(value: string): boolean {
  if (!DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}
function shiftDays(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
function whole(value: DashboardRow[string] | undefined): number {
  const result = Number(value);
  if (!Number.isSafeInteger(result) || result < 0) throw fail("data_invalid");
  return result;
}
function requiredId(value: DashboardRow[string] | undefined): string {
  if (typeof value !== "string" || value.length === 0) throw fail("data_invalid");
  return value;
}
function optionalName(value: DashboardRow[string] | undefined): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}
function add(map: Map<string, number>, key: string, amount: number): void {
  const next = (map.get(key) ?? 0) + amount;
  if (!Number.isSafeInteger(next)) throw fail("data_invalid");
  map.set(key, next);
}
async function allRows(reader: DashboardReader, table: string, where?: Record<string, DashboardCondition>): Promise<DashboardRow[]> {
  const rows: DashboardRow[] = [];
  for (;;) {
    const page = await reader.list(table, { ...(where ? { where } : {}), limit: 1000, offset: rows.length });
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000);
}
function readFailure(error: unknown): DashboardError {
  if (error instanceof DashboardError) return error;
  return fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
}
function alertOrder(alert: DashboardAlert): number {
  if (alert.kind === "out_of_stock") return 0;
  if (alert.kind === "expiring" && (alert.daysRemaining ?? 91) <= 7) return 1;
  if (alert.kind === "low_stock") return 2;
  return 3;
}

/**
 * Reads the last seven days of net sales and up to ten actionable inventory alerts in one scoped read.
 * Each chart point is completed sales recorded on that business date minus completed returns recorded on that date.
 * Sales row visibility remains enforced by Storage (sales.view = own rows; sales.view_all = all sellers).
 * Low-stock details need products.view + inventory.view; expiry details need inventory.view and never expose costs.
 */
export async function getDashboardActivity(
  store: DashboardStore,
  scope: DashboardScope,
  options: { readonly today?: string } = {},
): Promise<DashboardActivity> {
  const today = options.today ?? todayText();
  if (!validDate(today)) throw fail("date_invalid");
  const from = shiftDays(today, -(DASHBOARD_CHART_DAYS - 1));
  const expiryThrough = shiftDays(today, EXPIRY_SOON_DAYS_DEFAULT);
  let reason: DashboardError | undefined;
  try {
    return await store.read(scope, async (reader) => {
      try {
        let salesDays: DaySales[] | null = null;
        if (reader.can("sales.view") || reader.can("sales.view_all")) {
          const range = {
            business_date: { op: "gte", value: from } as const,
            status: "completed",
          };
          const [sales, returns] = await Promise.all([
            allRows(reader, "sales", { ...range, business_date: { op: "gte", value: from } }),
            allRows(reader, "sale_returns", { ...range, business_date: { op: "gte", value: from } }),
          ]);
          // Storage supports one condition per column; bound the upper end in memory as well as by the date window.
          const grossByDay = new Map<string, number>();
          const returnsByDay = new Map<string, number>();
          const allowedDays = new Set<string>();
          for (let offset = 0; offset < DASHBOARD_CHART_DAYS; offset += 1) allowedDays.add(shiftDays(from, offset));
          const fill = (rows: readonly DashboardRow[], target: Map<string, number>) => {
            for (const row of rows) {
              const date = row["business_date"];
              if (typeof date !== "string" || !validDate(date)) throw fail("data_invalid");
              if (!allowedDays.has(date)) continue;
              add(target, date, whole(row["total"]));
            }
          };
          fill(sales, grossByDay);
          fill(returns, returnsByDay);
          salesDays = [...allowedDays].map((date) => {
            const grossSales = grossByDay.get(date) ?? 0;
            const returnedSales = returnsByDay.get(date) ?? 0;
            const netSales = grossSales - returnedSales;
            if (!Number.isSafeInteger(netSales)) throw fail("data_invalid");
            return { date, grossSales, returnedSales, netSales };
          });
        }

        let alerts: DashboardAlerts | null = null;
        if (reader.can("inventory.view")) {
          const balances = await allRows(reader, "inventory_balances");
          const quantityByBatch = new Map<string, number>();
          const quantityByProduct = new Map<string, number>();
          for (const balance of balances) {
            const quantity = whole(balance["quantity"]);
            const batchId = balance["batch_id"];
            const productId = balance["product_id"];
            if (typeof batchId === "string" && batchId !== "") add(quantityByBatch, batchId, quantity);
            if (typeof productId === "string" && productId !== "") add(quantityByProduct, productId, quantity);
          }

          const canReadProducts = reader.can("products.view");
          const products = canReadProducts ? await allRows(reader, "products") : [];
          const productNames = new Map<string, string | null>();
          const collected: DashboardAlert[] = [];
          if (canReadProducts) {
            for (const product of products) {
              const id = requiredId(product["id"]);
              productNames.set(id, optionalName(product["name"]));
              if (product["status"] !== "active") continue;
              const quantity = quantityByProduct.get(id) ?? 0;
              const minimum = whole(product["min_stock"]);
              const level = stockLevelOf(quantity, minimum, null);
              if (level === "out" || level === "low") {
                collected.push({
                  id: `stock:${id}`,
                  kind: level === "out" ? "out_of_stock" : "low_stock",
                  severity: level === "out" ? "danger" : "warning",
                  productName: optionalName(product["name"]),
                  quantity,
                  minimum,
                  expiryDate: null,
                  daysRemaining: null,
                });
              }
            }
          }

          const batches = await allRows(reader, "batches", {
            status: "active",
            expiry_date: { op: "gte", value: today },
          });
          for (const batch of batches) {
            const expiryDate = batch["expiry_date"];
            if (typeof expiryDate !== "string" || !validDate(expiryDate)) throw fail("data_invalid");
            if (expiryDate > expiryThrough) continue;
            const batchId = requiredId(batch["id"]);
            const quantity = quantityByBatch.get(batchId) ?? 0;
            if (quantity <= 0) continue;
            const productId = requiredId(batch["product_id"]);
            const remaining = daysBetween(today, expiryDate);
            collected.push({
              id: `expiry:${batchId}`,
              kind: "expiring",
              severity: remaining <= 7 ? "danger" : "warning",
              productName: canReadProducts ? (productNames.get(productId) ?? null) : null,
              quantity,
              minimum: null,
              expiryDate,
              daysRemaining: remaining,
            });
          }

          collected.sort((a, b) => alertOrder(a) - alertOrder(b)
            || (a.daysRemaining ?? 0) - (b.daysRemaining ?? 0)
            || a.id.localeCompare(b.id));
          alerts = { total: collected.length, items: collected.slice(0, DASHBOARD_ALERTS_LIMIT) };
        }
        return { today, salesDays, alerts };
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
