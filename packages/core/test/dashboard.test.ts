import { describe, expect, it } from "vitest";
import {
  DashboardError,
  getDashboardNumbers,
  type DashboardCondition,
  type DashboardListOptions,
  type DashboardReader,
  type DashboardRow,
  type DashboardScope,
  type DashboardStore,
} from "../src/dashboard.ts";

const TODAY = "2026-12-15";
type Tables = Record<string, DashboardRow[]>;

function matches(row: DashboardRow, where: Record<string, DashboardCondition> | undefined): boolean {
  if (!where) return true;
  return Object.entries(where).every(([key, expected]) => {
    const actual = row[key];
    if (expected !== null && typeof expected === "object") {
      const left = String(actual ?? "");
      const right = String(expected.value);
      switch (expected.op) {
        case "gte": return left >= right;
        case "gt": return left > right;
        case "lte": return left <= right;
        case "lt": return left < right;
        case "ne": return actual !== expected.value;
        case "like": return left.includes(right);
        case "in": return expected.value.some((value) => String(value) === String(actual));
      }
    }
    return actual === expected;
  });
}
function fakeStore(tables: Tables, granted: readonly string[] = []): DashboardStore {
  const allowed = new Set(granted);
  return {
    async read<T>(_scope: DashboardScope, work: (reader: DashboardReader) => Promise<T>): Promise<T> {
      return work({
        can: (permission: string) => allowed.has(permission),
        list: async (table: string, options: DashboardListOptions = {}): Promise<DashboardRow[]> => {
          const selected = (tables[table] ?? []).filter((row) => matches(row, options.where));
          const offset = options.offset ?? 0;
          const end = options.limit === undefined ? undefined : offset + options.limit;
          return selected.slice(offset, end);
        },
      });
    },
  };
}

const allPermissions = ["sales.view_all", "purchases.view", "products.view", "inventory.view"] as const;

 describe("getDashboardNumbers", () => {
  it("calculates today's completed net sales and purchases, not drafts or other dates", async () => {
    const store = fakeStore({
      sales: [
        { id: "s1", business_date: TODAY, status: "completed", total: 1000 },
        { id: "s2", business_date: TODAY, status: "completed", total: 200 },
        { id: "s3", business_date: TODAY, status: "draft", total: 9000 },
        { id: "s4", business_date: "2026-12-14", status: "completed", total: 8000 },
      ],
      sale_returns: [
        { id: "sr1", business_date: TODAY, status: "completed", total: 150 },
        { id: "sr2", business_date: TODAY, status: "draft", total: 700 },
        { id: "sr3", business_date: "2026-12-14", status: "completed", total: 600 },
      ],
      purchases: [
        { id: "p1", business_date: TODAY, status: "completed", total: 2000 },
        { id: "p2", business_date: TODAY, status: "draft", total: 5000 },
      ],
      purchase_returns: [
        { id: "pr1", business_date: TODAY, status: "completed", total: 300 },
        { id: "pr2", business_date: "2026-12-14", status: "completed", total: 600 },
      ],
      products: [], inventory_balances: [], batches: [],
    }, allPermissions);

    await expect(getDashboardNumbers(store, { pharmacyId: "pharmacy-1", userId: "user-1" }, { today: TODAY }))
      .resolves.toEqual({ today: TODAY, salesToday: 1050, purchasesToday: 1700, lowStock: 0, expiring: 0 });
  });

  it("counts active low-stock products and stocked active batches expiring within 90 days", async () => {
    const store = fakeStore({
      sales: [], sale_returns: [], purchases: [], purchase_returns: [],
      products: [
        { id: "product-low", status: "active", min_stock: 5 },
        { id: "product-out", status: "active", min_stock: 0 },
        { id: "product-ok", status: "active", min_stock: 2 },
        { id: "product-inactive", status: "inactive", min_stock: 10 },
      ],
      batches: [
        { id: "batch-today", status: "active", expiry_date: TODAY },
        { id: "batch-day-90", status: "active", expiry_date: "2027-03-15" },
        { id: "batch-day-91", status: "active", expiry_date: "2027-03-16" },
        { id: "batch-inactive", status: "inactive", expiry_date: "2027-01-01" },
        { id: "batch-zero", status: "active", expiry_date: "2027-01-01" },
      ],
      inventory_balances: [
        { id: "b1", product_id: "product-low", batch_id: "batch-today", quantity: 5 },
        { id: "b2", product_id: "product-out", batch_id: "batch-zero", quantity: 0 },
        { id: "b3", product_id: "product-ok", batch_id: "batch-day-90", quantity: 6 },
        { id: "b4", product_id: "product-inactive", batch_id: "batch-inactive", quantity: 4 },
      ],
    }, allPermissions);

    const result = await getDashboardNumbers(store, { pharmacyId: "pharmacy-1", userId: "user-1" }, { today: TODAY });
    expect(result.lowStock).toBe(2);
    expect(result.expiring).toBe(2);
  });

  it("returns null rather than invented zeroes when permissions are absent", async () => {
    const result = await getDashboardNumbers(fakeStore({}), { pharmacyId: "pharmacy-1", userId: "user-1" }, { today: TODAY });
    expect(result).toEqual({ today: TODAY, salesToday: null, purchasesToday: null, lowStock: null, expiring: null });
  });

  it("exposes only the metrics allowed by the caller's permissions", async () => {
    const store = fakeStore({
      sales: [{ id: "s1", business_date: TODAY, status: "completed", total: 350 }],
      sale_returns: [], purchases: [], purchase_returns: [], products: [], inventory_balances: [], batches: [],
    }, ["sales.view"]);
    const result = await getDashboardNumbers(store, { pharmacyId: "pharmacy-1", userId: "seller-1" }, { today: TODAY });
    expect(result.salesToday).toBe(350);
    expect(result.purchasesToday).toBeNull();
    expect(result.lowStock).toBeNull();
    expect(result.expiring).toBeNull();
  });

  it("reads all pages when a table has more than 1000 rows", async () => {
    const sales = Array.from({ length: 1002 }, (_, index) => ({
      id: `sale-${index}`, business_date: TODAY, status: "completed", total: 1,
    }));
    const result = await getDashboardNumbers(
      fakeStore({ sales, sale_returns: [] }, ["sales.view_all"]),
      { pharmacyId: "pharmacy-1", userId: "user-1" },
      { today: TODAY },
    );
    expect(result.salesToday).toBe(1002);
  });

  it("rejects invalid dates and damaged monetary values", async () => {
    await expect(getDashboardNumbers(fakeStore({}), { pharmacyId: "p", userId: "u" }, { today: "2026-02-30" }))
      .rejects.toMatchObject({ code: "date_invalid" });
    const damaged = fakeStore({
      sales: [{ id: "s1", business_date: TODAY, status: "completed", total: -1 }],
    }, ["sales.view_all"]);
    await expect(getDashboardNumbers(damaged, { pharmacyId: "p", userId: "u" }, { today: TODAY }))
      .rejects.toBeInstanceOf(DashboardError);
    await expect(getDashboardNumbers(damaged, { pharmacyId: "p", userId: "u" }, { today: TODAY }))
      .rejects.toMatchObject({ code: "data_invalid" });
  });
});
