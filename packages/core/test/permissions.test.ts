import { describe, expect, it } from "vitest";
import {
  ALL_PERMISSION_CODES, DEFAULT_ACCESS_CATALOG, OWNER_ONLY_PERMISSIONS, PERMISSIONS, ROLE_DEFINITIONS, ROLE_NAMES,
  defaultPermissionsOfRole, hasPermission, isPermissionCode,
} from "../src/permissions.ts";
import { OWNER_ROLE_NAME } from "../src/owner-setup.ts";

const role = (name: string) => ROLE_DEFINITIONS.find((r) => r.name === name);

describe("permission catalog", () => {
  it("has unique codes in module.action form and a description for each", () => {
    const codes = PERMISSIONS.map((p) => p.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const p of PERMISSIONS) {
      expect(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(p.code)).toBe(true);
      expect(p.description.trim().length).toBeGreaterThan(0);
    }
  });

  it("recognizes only real codes", () => {
    expect(isPermissionCode("sales.create")).toBe(true);
    expect(isPermissionCode("sales.create ")).toBe(false);
    expect(isPermissionCode("SALES.CREATE")).toBe(false);
    expect(isPermissionCode("admin")).toBe(false);
    expect(isPermissionCode(undefined)).toBe(false);
  });
});

describe("default roles", () => {
  it("have unique names and only use codes from the catalog", () => {
    const names = ROLE_DEFINITIONS.map((r) => r.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.sort()).toEqual(Object.values(ROLE_NAMES).sort());
    for (const r of ROLE_DEFINITIONS) {
      expect(new Set(r.permissions).size).toBe(r.permissions.length);
      expect(r.description.trim().length).toBeGreaterThan(0);
      for (const code of r.permissions) expect(isPermissionCode(code)).toBe(true);
    }
  });

  it("give the owner every permission, marked to stay complete, under the name owner-setup uses", () => {
    expect(ROLE_NAMES.owner).toBe(OWNER_ROLE_NAME);
    const owner = role("owner");
    expect(owner?.alwaysComplete).toBe(true);
    expect([...(owner?.permissions ?? [])].sort()).toEqual([...ALL_PERMISSION_CODES].sort());
    expect(ROLE_DEFINITIONS.filter((r) => r.alwaysComplete === true).length).toBe(1);
  });

  it("keep the sensitive permissions with the owner alone", () => {
    for (const r of ROLE_DEFINITIONS.filter((x) => x.name !== "owner")) {
      for (const code of OWNER_ONLY_PERMISSIONS) expect(r.permissions).not.toContain(code);
    }
    expect(OWNER_ONLY_PERMISSIONS).toContain("roles.manage");
    expect(OWNER_ONLY_PERMISSIONS).toContain("users.assign_roles");
    expect(OWNER_ONLY_PERMISSIONS).toContain("backup.restore");
    expect(OWNER_ONLY_PERMISSIONS).toContain("license.manage");
  });

  it("give the manager everything else", () => {
    const manager = role("manager")?.permissions ?? [];
    expect(manager.length).toBe(ALL_PERMISSION_CODES.length - OWNER_ONLY_PERMISSIONS.length);
    for (const code of ALL_PERMISSION_CODES) {
      expect(manager.includes(code)).toBe(!OWNER_ONLY_PERMISSIONS.includes(code));
    }
  });

  it("keep the cashier to selling and the shift", () => {
    const cashier = role("cashier")?.permissions ?? [];
    expect(cashier).toContain("sales.create");
    expect(cashier).toContain("shifts.open");
    for (const code of [
      "sales.discount", "sales.return", "sales.void", "sales.view_all", "products.manage", "products.view_cost",
      "inventory.adjust", "inventory.writeoff", "purchases.create", "finance.view", "finance.manage",
      "reports.sales", "audit.view", "data.export", "data.import", "backup.create", "ai.manage", "settings.manage",
    ] as const) {
      expect(cashier).not.toContain(code);
    }
    expect(cashier.some((c) => c.startsWith("users.") || c.startsWith("roles."))).toBe(false);
  });

  it("do not let the accountant change stock or sell, nor close periods", () => {
    const accountant = role("accountant")?.permissions ?? [];
    for (const code of ["sales.create", "inventory.adjust", "inventory.writeoff", "finance.close_period"] as const) {
      expect(accountant).not.toContain(code);
    }
  });

  it("let only the storekeeper receive goods and write off stock", () => {
    const holders = (code: string) => ROLE_DEFINITIONS.filter((r) => (r.permissions as readonly string[]).includes(code)).map((r) => r.name).sort();
    expect(holders("purchases.receive")).toEqual(["manager", "owner", "storekeeper"]);
    expect(holders("inventory.writeoff")).toEqual(["manager", "owner", "storekeeper"]);
  });
});

describe("helpers", () => {
  it("lists the default permissions of a role, and nothing for an unknown role", () => {
    expect(defaultPermissionsOfRole("cashier")).toEqual(role("cashier")?.permissions);
    expect(defaultPermissionsOfRole("nobody")).toEqual([]);
  });

  it("checks a permission in a set or a list", () => {
    expect(hasPermission(new Set(["sales.create"]), "sales.create")).toBe(true);
    expect(hasPermission(["sales.create"], "sales.create")).toBe(true);
    expect(hasPermission(new Set(["sales.create"]), "sales.void")).toBe(false);
    expect(hasPermission([], "sales.void")).toBe(false);
  });

  it("exposes the catalog in the shape the storage layer takes", () => {
    expect(DEFAULT_ACCESS_CATALOG.permissions.length).toBe(PERMISSIONS.length);
    expect(DEFAULT_ACCESS_CATALOG.roles.length).toBe(ROLE_DEFINITIONS.length);
  });
});
