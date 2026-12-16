import { describe, expect, it } from "vitest";
import { DashboardError, type DashboardCondition, type DashboardListOptions, type DashboardReader, type DashboardRow, type DashboardScope, type DashboardStore } from "../src/dashboard.ts";
import { DASHBOARD_ALERTS_LIMIT, getDashboardActivity } from "../src/dashboard-activity.ts";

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
          return selected.slice(offset, options.limit === undefined ? undefined : offset + options.limit);
        },
      });
    },
  };
}
const scope = { pharmacyId: "pharmacy-1", userId: "user-1" };
const all = ["sales.view_all", "inventory.view", "products.view"] as const;

describe("getDashboardActivity (task 4.28)", () => {
  it("returns seven local business days of completed net sales, oldest first", async () => {
    const store = fakeStore({
      sales: [
        { id: "s1", business_date: "2026-12-10", status: "completed", total: 100 },
        { id: "s2", business_date: "2026-12-12", status: "completed", total: 200 },
        { id: "s3", business_date: TODAY, status: "completed", total: 300 },
        { id: "draft", business_date: TODAY, status: "draft", total: 9000 },
        { id: "old", business_date: "2026-12-08", status: "completed", total: 9000 },
        { id: "future", business_date: "2026-12-20", status: "completed", total: 8000 },
      ],
      sale_returns: [
        { id: "r1", business_date: "2026-12-12", status: "completed", total: 50 },
        { id: "r2", business_date: TODAY, status: "completed", total: 400 },
        { id: "draft-return", business_date: TODAY, status: "draft", total: 9000 },
      ],
      inventory_balances: [], batches: [], products: [],
    }, all);
    const result = await getDashboardActivity(store, scope, { today: TODAY });
    expect(result.salesDays?.map((day) => day.date)).toEqual([
      "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", TODAY,
    ]);
    expect(result.salesDays?.map((day) => day.netSales)).toEqual([0, 100, 0, 150, 0, 0, -100]);
    expect(result.salesDays?.[3]).toMatchObject({ grossSales: 200, returnedSales: 50, netSales: 150 });
  });

  it("uses the sales.view permission while leaving row ownership to Storage", async () => {
    // The fixture represents the already-filtered rows returned by Storage for this user's own sales.
    const store = fakeStore({
      sales: [{ id: "own", business_date: TODAY, status: "completed", total: 125 }],
      sale_returns: [], inventory_balances: [], batches: [], products: [],
    }, ["sales.view"]);
    const result = await getDashboardActivity(store, scope, { today: TODAY });
    expect(result.salesDays?.[6]?.netSales).toBe(125);
    expect(result.alerts).toBeNull();
  });

  it("creates actionable low-stock and expiring-batch alerts, sorted by urgency", async () => {
    const store = fakeStore({
      sales: [], sale_returns: [],
      products: [
        { id: "p-low", name: "دواء منخفض", status: "active", min_stock: 5 },
        { id: "p-out", name: "دواء نفد", status: "active", min_stock: 0 },
        { id: "p-ok", name: "دواء كافٍ", status: "active", min_stock: 2 },
        { id: "p-inactive", name: "غير نشط", status: "inactive", min_stock: 10 },
      ],
      batches: [
        { id: "b-today", product_id: "p-low", status: "active", expiry_date: TODAY },
        { id: "b-90", product_id: "p-ok", status: "active", expiry_date: "2027-03-15" },
        { id: "b-91", product_id: "p-ok", status: "active", expiry_date: "2027-03-16" },
        { id: "b-zero", product_id: "p-ok", status: "active", expiry_date: "2027-01-01" },
        { id: "b-inactive", product_id: "p-ok", status: "inactive", expiry_date: "2027-01-01" },
      ],
      inventory_balances: [
        { id: "i1", product_id: "p-low", batch_id: "b-today", quantity: 2 },
        { id: "i2", product_id: "p-ok", batch_id: "b-90", quantity: 6 },
        { id: "i3", product_id: "p-ok", batch_id: "b-zero", quantity: 0 },
        { id: "i4", product_id: "p-inactive", batch_id: "b-inactive", quantity: 5 },
      ],
    }, all);
    const result = await getDashboardActivity(store, scope, { today: TODAY });
    expect(result.alerts?.total).toBe(4);
    expect(result.alerts?.items.map((item) => item.kind)).toEqual(["out_of_stock", "expiring", "low_stock", "expiring"]);
    expect(result.alerts?.items[0]).toMatchObject({ productName: "دواء نفد", quantity: 0, severity: "danger" });
    expect(result.alerts?.items[1]).toMatchObject({ productName: "دواء منخفض", expiryDate: TODAY, daysRemaining: 0 });
    expect(result.alerts?.items[2]).toMatchObject({ productName: "دواء منخفض", quantity: 2, minimum: 5 });
    expect(result.alerts?.items[3]).toMatchObject({ productName: "دواء كافٍ", expiryDate: "2027-03-15", daysRemaining: 90 });
  });

  it("keeps product names hidden when inventory permission exists without products permission", async () => {
    const store = fakeStore({
      sales: [], sale_returns: [], products: [{ id: "p1", name: "سرّي", status: "active", min_stock: 5 }],
      batches: [{ id: "b1", product_id: "p1", status: "active", expiry_date: "2026-12-20" }],
      inventory_balances: [{ id: "i1", product_id: "p1", batch_id: "b1", quantity: 3 }],
    }, ["inventory.view"]);
    const result = await getDashboardActivity(store, scope, { today: TODAY });
    expect(result.salesDays).toBeNull();
    expect(result.alerts?.items).toHaveLength(1);
    expect(result.alerts?.items[0]).toMatchObject({ kind: "expiring", productName: null, quantity: 3 });
  });

  it("returns null rather than invented empty arrays when permissions are absent", async () => {
    const result = await getDashboardActivity(fakeStore({}), scope, { today: TODAY });
    expect(result).toEqual({ today: TODAY, salesDays: null, alerts: null });
  });

  it("limits displayed alerts but preserves the full count", async () => {
    const products = Array.from({ length: DASHBOARD_ALERTS_LIMIT + 4 }, (_, index) => ({
      id: `p${index}`, name: `Product ${index}`, status: "active", min_stock: 3,
    }));
    const result = await getDashboardActivity(fakeStore({
      products, inventory_balances: [], batches: [], sales: [], sale_returns: [],
    }, all), scope, { today: TODAY });
    expect(result.alerts?.total).toBe(DASHBOARD_ALERTS_LIMIT + 4);
    expect(result.alerts?.items).toHaveLength(DASHBOARD_ALERTS_LIMIT);
  });

  it("reads more than one page and rejects invalid dates or damaged amounts", async () => {
    const sales = Array.from({ length: 1002 }, (_, index) => ({
      id: `s${index}`, business_date: TODAY, status: "completed", total: 1,
    }));
    const paged = await getDashboardActivity(fakeStore({ sales, sale_returns: [], inventory_balances: [], batches: [], products: [] }, all), scope, { today: TODAY });
    expect(paged.salesDays?.[6]?.netSales).toBe(1002);
    await expect(getDashboardActivity(fakeStore({}), scope, { today: "2026-02-30" })).rejects.toMatchObject({ code: "date_invalid" });
    const damaged = fakeStore({ sales: [{ id: "bad", business_date: TODAY, status: "completed", total: -1 }] }, ["sales.view_all"]);
    await expect(getDashboardActivity(damaged, scope, { today: TODAY })).rejects.toBeInstanceOf(DashboardError);
    await expect(getDashboardActivity(damaged, scope, { today: TODAY })).rejects.toMatchObject({ code: "data_invalid" });
  });
});
