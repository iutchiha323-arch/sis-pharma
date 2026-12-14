// Who may touch which table (task 2.7.2). Data only: the storage layer applies it to every call made on behalf of a user.
// Permission codes are the stable codes of @sis/core (packages/core/src/permissions.ts). This package must not import core,
// so a test checks that every code used here exists in the default catalog and that every table has an entry.
// A table with NO entry is refused to every user (default deny). Only `system` scopes (setup, tests, internal steps) skip all of this.

export type PermissionList = readonly string[];

export interface WriteRule {
  insert?: PermissionList;
  update?: PermissionList;
  remove?: PermissionList;
}

/** Extra condition on one column of an insert or update. */
export interface ValueGuard {
  column: string;
  /** Checked on the new value. Without `when`, any value for this column needs the permission. */
  when?: (value: unknown) => boolean;
  permission: string;
}

export interface TablePolicy {
  /** Any one of these lets the user read. "authenticated" = every active user of the pharmacy. Absent or empty = system only. */
  read?: PermissionList | "authenticated";
  /** A list applies to insert, update and remove alike. Absent or empty = system only. */
  write?: PermissionList | WriteRule;
  /**
   * Row limit: a reader who holds none of `all` sees only the rows `sql` selects.
   * `sql` is a fixed fragment written here (never user input) with exactly two `?`: pharmacy id, then user id.
   */
  own?: { all: PermissionList; sql: string };
  /** Columns that are not returned, and cannot be filtered or sorted on, without the permission. */
  hide?: { permission: string; columns: PermissionList };
  guards?: readonly ValueGuard[];
}

const SALE_OF_SELLER = `SELECT "id" FROM "sales" WHERE "pharmacy_id" = ? AND "seller_id" = ?`;
const own = {
  sales: `("pharmacy_id" = ? AND "seller_id" = ?)`,
  bySale: `"sale_id" IN (${SALE_OF_SELLER})`,
  bySaleItem:
    `"sale_item_id" IN (SELECT i."id" FROM "sale_items" i JOIN "sales" s ON s."pharmacy_id" = i."pharmacy_id" AND s."id" = i."sale_id" ` +
    `WHERE i."pharmacy_id" = ? AND s."seller_id" = ?)`,
  byReturn:
    `"sale_return_id" IN (SELECT r."id" FROM "sale_returns" r JOIN "sales" s ON s."pharmacy_id" = r."pharmacy_id" AND s."id" = r."sale_id" ` +
    `WHERE r."pharmacy_id" = ? AND s."seller_id" = ?)`,
  byShift: `"shift_id" IN (SELECT "id" FROM "shifts" WHERE "pharmacy_id" = ? AND "user_id" = ?)`,
  user: `("pharmacy_id" = ? AND "id" = ?)`,
  userLinks: `("pharmacy_id" = ? AND "user_id" = ?)`,
} as const;

/** Operations that move stock or cash as a side effect, so their tables are writable by each of them. */
const STOCK_WRITERS = [
  "purchases.receive", "purchases.return", "inventory.adjust", "inventory.writeoff", "inventory.count",
  "inventory.transfer", "sales.create", "sales.return", "sales.void",
] as const;
const nonZero = (v: unknown) => v !== 0 && v !== null && v !== undefined;
const isVoid = (v: unknown) => v === "void";

export const ACCESS_POLICY: ReadonlyMap<string, TablePolicy> = new Map<string, TablePolicy>([
  // System and security
  ["pharmacies", { read: "authenticated", write: ["settings.manage"] }],
  ["devices", { read: ["settings.view"] }],
  ["users", {
    read: "authenticated",
    own: { all: ["users.view"], sql: own.user },
    write: { insert: ["users.create"], update: ["users.update"] },
    guards: [{ column: "status", permission: "users.disable" }],
  }],
  ["roles", { read: ["roles.view"], write: ["roles.manage"] }],
  ["permissions", { read: ["roles.view"] }],
  ["role_permissions", { read: ["roles.view"], write: ["roles.manage"] }],
  ["user_roles", { read: "authenticated", own: { all: ["users.view", "roles.view"], sql: own.userLinks }, write: ["users.assign_roles"] }],
  ["user_sessions", {}],
  ["login_attempts", {}],
  ["audit_events", { read: ["audit.view"] }],
  ["settings", { read: "authenticated", write: ["settings.manage"] }],
  // Catalog and stock
  ["medicine_catalog_entries", { read: ["drugs.view", "products.view"], write: ["drugs.manage"] }],
  ["categories", { read: ["products.view", "categories.manage"], write: ["categories.manage"] }],
  ["products", { read: ["products.view"], write: ["products.manage"], hide: { permission: "products.view_cost", columns: ["purchase_price"] } }],
  ["product_units", { read: ["products.view"], write: ["products.manage"] }],
  ["product_barcodes", { read: ["products.view"], write: ["products.manage"] }],
  ["storage_locations", { read: ["inventory.view"], write: ["inventory.adjust", "inventory.transfer"] }],
  ["batches", { read: ["inventory.view"], write: STOCK_WRITERS, hide: { permission: "products.view_cost", columns: ["unit_cost"] } }],
  ["inventory_balances", { read: ["inventory.view"], write: STOCK_WRITERS }],
  ["inventory_movements", { read: ["inventory.view"], write: STOCK_WRITERS }],
  // Parties
  ["suppliers", { read: ["suppliers.view", "purchases.view"], write: ["suppliers.manage", "purchases.create", "purchases.receive", "purchases.return", "finance.manage"] }],
  ["customers", { read: ["customers.view"], write: ["customers.manage", "sales.create", "sales.return", "finance.manage"] }],
  // Cash and sales
  // A cashier has no `settings.manage`, so `shifts.open` may INSERT the default register at the first shift (4.18.2); only settings change or remove one.
  ["cash_registers", {
    read: ["shifts.open", "shifts.close", "cash.movements", "finance.view"],
    write: { insert: ["settings.manage", "shifts.open"], update: ["settings.manage"], remove: ["settings.manage"] },
  }],
  ["shifts", {
    read: ["shifts.open", "shifts.close", "finance.view", "sales.view_all"],
    own: { all: ["finance.view", "sales.view_all"], sql: own.userLinks },
    write: ["shifts.open", "shifts.close"],
  }],
  // 4.19.2: a person who can close a shift reads the movements of HER OWN shifts only (to see the expected cash at the close). `cash.movements`
  // and `finance.view` still read every shift. Writing is unchanged: a cashier still cannot record a deposit or a withdrawal (core checks it).
  ["cash_movements", {
    read: ["cash.movements", "finance.view", "shifts.close"],
    own: { all: ["cash.movements", "finance.view"], sql: own.byShift },
    write: ["cash.movements", "shifts.open", "shifts.close", "sales.create", "sales.return"],
  }],
  ["sales", {
    read: ["sales.view", "sales.view_all"], own: { all: ["sales.view_all"], sql: own.sales },
    write: ["sales.create", "sales.void"],
    guards: [{ column: "status", when: isVoid, permission: "sales.void" }, { column: "discount", when: nonZero, permission: "sales.discount" }],
  }],
  ["sale_items", {
    read: ["sales.view", "sales.view_all"], own: { all: ["sales.view_all"], sql: own.bySale },
    write: ["sales.create", "sales.return", "sales.void"],
    guards: [{ column: "discount", when: nonZero, permission: "sales.discount" }],
  }],
  ["sale_item_batches", {
    read: ["sales.view", "sales.view_all"], own: { all: ["sales.view_all"], sql: own.bySaleItem },
    write: ["sales.create", "sales.return", "sales.void"],
  }],
  ["sale_returns", { read: ["sales.view", "sales.view_all", "sales.return"], own: { all: ["sales.view_all"], sql: own.bySale }, write: ["sales.return"] }],
  ["sale_return_items", { read: ["sales.view", "sales.view_all", "sales.return"], own: { all: ["sales.view_all"], sql: own.byReturn }, write: ["sales.return"] }],
  ["payments", {
    read: ["sales.view", "sales.view_all", "finance.view"], own: { all: ["sales.view_all", "finance.view"], sql: own.bySale },
    write: ["sales.create", "sales.return", "sales.void", "purchases.create", "purchases.return", "finance.manage", "cash.movements"],
  }],
  // Purchasing
  ["purchases", {
    read: ["purchases.view"], write: ["purchases.create", "purchases.receive", "purchases.void"],
    guards: [{ column: "status", when: isVoid, permission: "purchases.void" }],
  }],
  ["purchase_items", { read: ["purchases.view"], write: ["purchases.create", "purchases.receive", "purchases.void"] }],
  ["purchase_returns", { read: ["purchases.view", "purchases.return"], write: ["purchases.return"] }],
  ["purchase_return_items", { read: ["purchases.view", "purchases.return"], write: ["purchases.return"] }],
  // Purchase requests and orders (4.16.2)
  ["purchase_requests", {
    read: ["purchases.view"], write: { insert: ["purchases.create"], update: ["purchases.create", "purchases.void"] },
    guards: [{ column: "status", when: (v) => v === "cancelled", permission: "purchases.void" }],
  }],
  ["purchase_request_items", { read: ["purchases.view"], write: ["purchases.create"] }],
  ["purchase_orders", {
    read: ["purchases.view"], write: { insert: ["purchases.create"], update: ["purchases.create", "purchases.void", "purchases.receive"] },
    guards: [
      { column: "status", when: (v) => v === "cancelled", permission: "purchases.void" },
      { column: "status", when: (v) => v === "received" || v === "partially_received", permission: "purchases.receive" },
    ],
  }],
  ["purchase_order_items", { read: ["purchases.view"], write: ["purchases.create"] }],
]);

export const isList = (rule: PermissionList | WriteRule): rule is PermissionList => Array.isArray(rule);

/** The permission codes a policy uses (for the test that compares them with the catalog). */
export function policyPermissionCodes(): Set<string> {
  const codes = new Set<string>();
  const add = (list: PermissionList | undefined) => list?.forEach((c) => codes.add(c));
  for (const p of ACCESS_POLICY.values()) {
    if (p.read !== undefined && p.read !== "authenticated") add(p.read);
    const w = p.write;
    if (w === undefined) { /* system only */ } else if (isList(w)) add(w);
    else for (const l of [w.insert, w.update, w.remove]) add(l);
    add(p.own?.all);
    if (p.hide) codes.add(p.hide.permission);
    p.guards?.forEach((g) => codes.add(g.permission));
  }
  return codes;
}
