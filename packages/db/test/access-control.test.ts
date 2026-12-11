import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type AccessCatalog, type SqlDriver } from "../src/index.ts";
// Test only: the real catalog of @sis/core, to prove the storage layer accepts it. Nothing in src/ imports core.
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "صيدلية الأمل", currency_code: "YER" };

const small: AccessCatalog = {
  permissions: [
    { code: "sales.create", description: "بيع" },
    { code: "sales.void", description: "إلغاء" },
    { code: "users.create", description: "مستخدم" },
  ],
  roles: [
    { name: "owner", description: "مالك", permissions: ["sales.create", "sales.void", "users.create"], alwaysComplete: true },
    { name: "cashier", description: "كاشير", permissions: ["sales.create"] },
  ],
};

function open() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  /** Permission codes linked to a role of a pharmacy, read straight from the database. */
  const codesOf = (pharmacyId: string, roleName: string): string[] =>
    db.prepare(
      "SELECT p.code AS code FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id " +
      "WHERE rp.pharmacy_id = ? AND r.name = ? ORDER BY p.code",
    ).all(pharmacyId, roleName).map((r) => String((r as { code: string }).code));
  return { driver, count, codesOf };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
const allCodes = (catalog: AccessCatalog) => catalog.permissions.map((p) => p.code).sort();

test("installs permissions, roles and links for a pharmacy", async () => {
  const { driver, count, codesOf } = open();
  const storage = await openStorage(driver);
  const pharmacyId = await storage.createPharmacy(pharmacy);
  const result = await storage.installAccessControl(pharmacyId, small);
  assert.deepEqual(result, { permissionsAdded: 3, rolesAdded: 2, linksAdded: 4 });
  assert.equal(count("permissions"), 3);
  assert.equal(count("roles"), 2);
  assert.deepEqual(codesOf(pharmacyId, "owner"), ["sales.create", "sales.void", "users.create"]);
  assert.deepEqual(codesOf(pharmacyId, "cashier"), ["sales.create"]);
  const listed = await storage.read({ pharmacyId, system: true }, (r) => r.list("permissions"));
  assert.equal(listed.length, 3);
});

test("running it again changes nothing", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  const pharmacyId = await storage.createPharmacy(pharmacy);
  await storage.installAccessControl(pharmacyId, small);
  const again = await storage.installAccessControl(pharmacyId, small);
  assert.deepEqual(again, { permissionsAdded: 0, rolesAdded: 0, linksAdded: 0 });
  assert.equal(count("permissions"), 3);
  assert.equal(count("roles"), 2);
  assert.equal(count("role_permissions"), 4);
});

test("a new permission reaches the owner, but an existing role keeps what the owner chose", async () => {
  const { driver, codesOf } = open();
  const storage = await openStorage(driver);
  const pharmacyId = await storage.createPharmacy(pharmacy);
  await storage.installAccessControl(pharmacyId, small);
  // The owner removes a permission from the cashier.
  const links = await storage.read({ pharmacyId, system: true }, (r) => r.list("role_permissions"));
  const cashierRole = (await storage.read({ pharmacyId, system: true }, (r) => r.list("roles", { where: { name: "cashier" } })))[0];
  const cashierLink = links.find((l) => l["role_id"] === cashierRole?.["id"]);
  assert.ok(cashierLink);
  await storage.transaction({ pharmacyId, system: true }, (tx) => tx.remove("role_permissions", String(cashierLink["id"])));
  assert.deepEqual(codesOf(pharmacyId, "cashier"), []);

  const next: AccessCatalog = {
    permissions: [...small.permissions, { code: "reports.sales", description: "تقارير" }],
    roles: [
      { ...small.roles[0]!, permissions: [...small.roles[0]!.permissions, "reports.sales"] },
      { ...small.roles[1]!, permissions: ["sales.create", "reports.sales"] },
    ],
  };
  const result = await storage.installAccessControl(pharmacyId, next);
  assert.deepEqual(result, { permissionsAdded: 1, rolesAdded: 0, linksAdded: 1 });
  assert.deepEqual(codesOf(pharmacyId, "owner"), ["reports.sales", "sales.create", "sales.void", "users.create"]);
  assert.deepEqual(codesOf(pharmacyId, "cashier"), []); // not given back, not extended
});

test("an owner role that exists without permissions is completed (databases from before 2.7.1)", async () => {
  const { driver, codesOf } = open();
  const storage = await openStorage(driver);
  const { pharmacyId } = await storage.setupFirstOwner({ pharmacy, owner }); // no access: the old behavior
  assert.deepEqual(codesOf(pharmacyId, "owner"), []);
  const result = await storage.installAccessControl(pharmacyId, small);
  assert.deepEqual(result, { permissionsAdded: 3, rolesAdded: 1, linksAdded: 4 });
  assert.deepEqual(codesOf(pharmacyId, "owner"), ["sales.create", "sales.void", "users.create"]);
});

test("first owner setup installs everything in the same transaction", async () => {
  const { driver, count, codesOf } = open();
  const storage = await openStorage(driver);
  const { pharmacyId } = await storage.setupFirstOwner({ pharmacy, owner, access: small });
  assert.deepEqual(codesOf(pharmacyId, "owner"), ["sales.create", "sales.void", "users.create"]);
  assert.deepEqual(codesOf(pharmacyId, "cashier"), ["sales.create"]);
  assert.equal(count("roles"), 2);
  assert.equal(count("user_roles"), 1);
});

test("first owner setup refuses a catalog without a complete owner role, and writes nothing", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  const noOwner: AccessCatalog = { permissions: small.permissions, roles: [small.roles[1]!] };
  const notComplete: AccessCatalog = { permissions: small.permissions, roles: [{ ...small.roles[0]!, alwaysComplete: false }] };
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner, access: noOwner }), code("invalid"));
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner, access: notComplete }), code("invalid"));
  for (const table of ["pharmacies", "users", "roles", "permissions", "role_permissions"]) assert.equal(count(table), 0);
  assert.equal(await storage.hasAnyUser(), false);
});

test("a failure in the middle of the install rolls everything back, including the owner setup", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  // The permission text is valid for the catalog check but a CHECK on the table can still refuse it: use a too-short id source.
  let calls = 0;
  const failing = await openStorage(driver, { newId: () => (++calls > 6 ? "short" : `00000000-0000-7000-8000-${String(calls).padStart(12, "0")}`) });
  await assert.rejects(failing.setupFirstOwner({ pharmacy, owner, access: small }), code("check"));
  for (const table of ["pharmacies", "users", "roles", "permissions", "role_permissions", "user_roles"]) assert.equal(count(table), 0);
  assert.equal(await storage.hasAnyUser(), false);
  await storage.setupFirstOwner({ pharmacy, owner, access: small }); // can be retried
  assert.equal(count("users"), 1);
});

test("refuses a bad catalog and writes nothing", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  const pharmacyId = await storage.createPharmacy(pharmacy);
  const bad: AccessCatalog[] = [
    { permissions: [{ code: "Sales.Create", description: "x" }], roles: [] },
    { permissions: [{ code: "sales", description: "x" }], roles: [] },
    { permissions: [{ code: "sales.create", description: "x" }, { code: "sales.create", description: "y" }], roles: [] },
    { permissions: small.permissions, roles: [{ name: "r", description: "d", permissions: ["sales.unknown"] }] },
    { permissions: small.permissions, roles: [{ name: "r", description: "d", permissions: [] }, { name: "r", description: "d", permissions: [] }] },
    { permissions: small.permissions, roles: [{ name: "  ", description: "d", permissions: [] }] },
    { permissions: [{ code: 5 as unknown as string, description: "x" }], roles: [] },
  ];
  for (const catalog of bad) await assert.rejects(storage.installAccessControl(pharmacyId, catalog), code("invalid"));
  for (const table of ["permissions", "roles", "role_permissions"]) assert.equal(count(table), 0);
});

test("an unknown pharmacy is refused and nothing is written", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  await assert.rejects(storage.installAccessControl("00000000-0000-7000-8000-000000000000", small), code("not_found"));
  assert.equal(count("permissions"), 0);
});

test("two pharmacies share the permission list but never roles or links", async () => {
  const { driver, count, codesOf } = open();
  const storage = await openStorage(driver);
  const a = await storage.createPharmacy(pharmacy);
  const b = await storage.createPharmacy({ ...pharmacy, name: "صيدلية ثانية" });
  await storage.installAccessControl(a, small);
  const second = await storage.installAccessControl(b, small);
  assert.deepEqual(second, { permissionsAdded: 0, rolesAdded: 2, linksAdded: 4 });
  assert.equal(count("permissions"), 3);
  assert.equal(count("roles"), 4);
  const rolesOfA = await storage.read({ pharmacyId: a, system: true }, (r) => r.list("roles"));
  const linksOfA = await storage.read({ pharmacyId: a, system: true }, (r) => r.list("role_permissions"));
  assert.equal(rolesOfA.length, 2);
  assert.equal(linksOfA.length, 4);
  assert.ok(rolesOfA.every((r) => r["pharmacy_id"] === a));
  assert.deepEqual(codesOf(b, "cashier"), ["sales.create"]);
});

test("the real default catalog installs: the owner gets every permission and no other role gets the owner-only ones", async () => {
  const { driver, count, codesOf } = open();
  const storage = await openStorage(driver);
  const { pharmacyId } = await storage.setupFirstOwner({ pharmacy, owner, access: DEFAULT_ACCESS_CATALOG });
  assert.equal(count("permissions"), DEFAULT_ACCESS_CATALOG.permissions.length);
  assert.equal(count("roles"), DEFAULT_ACCESS_CATALOG.roles.length);
  assert.deepEqual(codesOf(pharmacyId, "owner"), allCodes(DEFAULT_ACCESS_CATALOG));
  for (const role of DEFAULT_ACCESS_CATALOG.roles) {
    assert.deepEqual(codesOf(pharmacyId, role.name), [...role.permissions].sort(), role.name);
  }
  for (const name of ["manager", "pharmacist", "cashier", "storekeeper", "accountant"]) {
    const codes = codesOf(pharmacyId, name);
    for (const sensitive of ["roles.manage", "users.assign_roles", "backup.restore", "license.manage"]) {
      assert.equal(codes.includes(sensitive), false, `${name} must not have ${sensitive}`);
    }
  }
  const again = await storage.installAccessControl(pharmacyId, DEFAULT_ACCESS_CATALOG);
  assert.deepEqual(again, { permissionsAdded: 0, rolesAdded: 0, linksAdded: 0 });
});
