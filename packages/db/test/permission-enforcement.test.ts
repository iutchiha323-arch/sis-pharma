import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, ACCESS_POLICY, policyPermissionCodes, type SqlDriver, type Storage } from "../src/index.ts";
// Test only: the real catalog of @sis/core. Nothing in src/ imports core.
import { DEFAULT_ACCESS_CATALOG, ALL_PERMISSION_CODES } from "../../core/src/permissions.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const pharmacy = { name: "صيدلية الأمل", currency_code: "YER" };
const forbidden = (permission?: string) => (e: unknown) => {
  const err = e as { code?: string; permission?: string };
  return err.code === "forbidden" && (permission === undefined || err.permission === permission);
};

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage = await openStorage(driver);
  const { pharmacyId, userId: ownerId } = await storage.setupFirstOwner({
    pharmacy, owner: { username: "owner", display_name: "المالك", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  const sys = { pharmacyId, system: true as const };
  const as = (userId: string, pid = pharmacyId) => ({ pharmacyId: pid, userId });
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const addUser = (username: string, role?: string) =>
    storage.transaction(sys, async (tx) => {
      const id = await tx.insert("users", { username, display_name: username, password_hash: HASH });
      if (role) {
        const r = (await tx.list("roles", { where: { name: role } }))[0]!;
        await tx.insert("user_roles", { user_id: id, role_id: String(r["id"]) });
      }
      return id;
    });
  const sale = (sellerId: string, invoice: string, extra: Record<string, number | string> = {}) =>
    storage.transaction(sys, (tx) => tx.insert("sales", { invoice_no: invoice, business_date: "2026-01-01", seller_id: sellerId, ...extra }));
  return { db, storage, pharmacyId, ownerId, sys, as, count, addUser, sale };
}

test("a call with no user and no system flag is refused before anything is opened", async () => {
  const { storage, pharmacyId, count } = await setup();
  await assert.rejects(storage.read({ pharmacyId }, (r) => r.list("products")), forbidden());
  await assert.rejects(storage.transaction({ pharmacyId }, (tx) => tx.insert("categories", { name: "x" })), forbidden());
  await assert.rejects(storage.read({ pharmacyId, userId: "" }, (r) => r.list("products")), forbidden());
  assert.equal(count("categories"), 0);
});

test("an unknown, foreign, disabled or locked user gets nothing; so does a user without a role", async () => {
  const { storage, pharmacyId, db, as, addUser } = await setup();
  const other = await storage.createPharmacy({ name: "ثانية", currency_code: "YER" });
  const cashier = await addUser("cashier1", "cashier");
  const nobody = await addUser("nobody");
  await storage.read(as(cashier), (r) => r.list("products")); // allowed
  await assert.rejects(storage.read(as("00000000-0000-7000-8000-000000000000"), (r) => r.list("products")), forbidden());
  await assert.rejects(storage.read(as(cashier, other), (r) => r.list("products")), forbidden()); // a user of pharmacy A cannot act in pharmacy B
  await assert.rejects(storage.read(as(nobody), (r) => r.list("products")), forbidden("products.view"));
  for (const status of ["disabled", "locked"]) {
    db.exec(`UPDATE users SET status = '${status}' WHERE id = '${cashier}'`);
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products")), forbidden());
    assert.equal((await storage.permissionsOf(pharmacyId, cashier)).size, 0);
  }
});

test("reads need a read permission; the error names it", async () => {
  const { storage, as, addUser } = await setup();
  const cashier = await addUser("c", "cashier");
  await storage.read(as(cashier), (r) => r.list("products"));
  await storage.read(as(cashier), (r) => r.list("customers"));
  await assert.rejects(storage.read(as(cashier), (r) => r.list("suppliers")), forbidden("suppliers.view"));
  await assert.rejects(storage.read(as(cashier), (r) => r.list("roles")), forbidden("roles.view"));
  await assert.rejects(storage.read(as(cashier), (r) => r.list("audit_events")), forbidden("audit.view"));
  await assert.rejects(storage.read(as(cashier), (r) => r.get("purchases", "00000000-0000-7000-8000-000000000000")), forbidden("purchases.view"));
});

test("writes need a write permission, and a refused write changes nothing", async () => {
  const { storage, as, addUser, count } = await setup();
  const cashier = await addUser("c", "cashier");
  const keeper = await addUser("k", "storekeeper");
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.insert("categories", { name: "x" })), forbidden("categories.manage"));
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.insert("products", { sku: "1", name: "n", base_unit: "u" })), forbidden("products.manage"));
  await storage.transaction(as(keeper), (tx) => tx.insert("categories", { name: "x" }));
  const id = await storage.transaction(as(keeper), (tx) => tx.insert("products", { sku: "1", name: "n", base_unit: "u" }));
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("products", id, { name: "hack" })), forbidden("products.manage"));
  assert.equal((await storage.read(as(cashier), (r) => r.get("products", id)))?.["name"], "n");
  assert.equal(count("categories"), 1);
  // a step refused in the middle rolls back the steps before it
  await assert.rejects(storage.transaction(as(keeper), async (tx) => {
    await tx.insert("categories", { name: "second" });
    await tx.insert("customers", { name: "c" }); // the storekeeper may not write customers
  }), forbidden());
  assert.equal(count("categories"), 1);
  assert.equal(count("customers"), 0);
});

test("a refusal is final even when the callback catches it", async () => {
  const { storage, as, addUser, count } = await setup();
  const cashier = await addUser("c", "cashier");
  await assert.rejects(storage.transaction(as(cashier), async (tx) => {
    await tx.insert("customers", { name: "Ali" }).catch(() => undefined); // customers.manage is not the cashier's, but sales.create writes customers
    await tx.insert("suppliers", { name: "s" }).catch(() => undefined);
  }), forbidden());
  assert.equal(count("suppliers"), 0);
  assert.equal(count("customers"), 0);
});

test("the owner holds every permission; the manager lacks the owner-only ones", async () => {
  const { storage, pharmacyId, ownerId, as, addUser, count } = await setup();
  const manager = await addUser("m", "manager");
  const ownerSet = await storage.permissionsOf(pharmacyId, ownerId);
  assert.deepEqual([...ownerSet].sort(), [...ALL_PERMISSION_CODES].sort());
  const newUser = await storage.transaction(as(ownerId), (tx) => tx.insert("users", { username: "n", display_name: "N", password_hash: HASH }));
  await storage.transaction(as(ownerId), (tx) => tx.update("users", newUser, { display_name: "N2" }));
  await assert.rejects(storage.transaction(as(manager), (tx) => tx.insert("users", { username: "x", display_name: "X", password_hash: HASH })), forbidden("users.create"));
  await assert.rejects(storage.transaction(as(manager), (tx) => tx.update("users", newUser, { display_name: "z" })), forbidden("users.update"));
  await assert.rejects(storage.transaction(as(manager), (tx) => tx.insert("roles", { name: "mine" })), forbidden("roles.manage"));
  assert.equal(count("users"), 3); // owner, manager, the one the owner added
  await storage.transaction(as(manager), (tx) => tx.insert("suppliers", { name: "s" })); // everything else is allowed
});

test("only users.assign_roles may link roles, and only users.disable may change a user's status", async () => {
  const { storage, ownerId, as, addUser, db } = await setup();
  const manager = await addUser("m", "manager");
  const target = await addUser("t");
  const ownerRole = String((db.prepare("SELECT id FROM roles WHERE name = 'owner'").get() as { id: string }).id);
  await assert.rejects(storage.transaction(as(manager), (tx) => tx.insert("user_roles", { user_id: target, role_id: ownerRole })), forbidden("users.assign_roles"));
  await assert.rejects(storage.transaction(as(manager), (tx) => tx.insert("role_permissions", { role_id: ownerRole, permission_id: "x".repeat(36) })), forbidden("roles.manage"));
  await storage.transaction(as(ownerId), (tx) => tx.insert("user_roles", { user_id: target, role_id: ownerRole }));
  await storage.transaction(as(ownerId), (tx) => tx.update("users", target, { status: "disabled" }));
  assert.equal(db.prepare("SELECT status FROM users WHERE id = ?").get(target)?.["status"], "disabled");
  // a user who may edit users but not disable them: build the role by hand
  const editorRole = await storage.transaction(as(ownerId), (tx) => tx.insert("roles", { name: "editor" }));
  const perm = (await storage.read(as(ownerId), (r) => r.list("permissions", { where: { code: "users.update" } })))[0]!;
  await storage.transaction(as(ownerId), (tx) => tx.insert("role_permissions", { role_id: editorRole, permission_id: String(perm["id"]) }));
  const editor = await addUser("e");
  await storage.transaction(as(ownerId), (tx) => tx.insert("user_roles", { user_id: editor, role_id: editorRole }));
  await storage.transaction(as(editor), (tx) => tx.update("users", target, { display_name: "ok" }));
  await assert.rejects(storage.transaction(as(editor), (tx) => tx.update("users", target, { status: "active" })), forbidden("users.disable"));
});

test("without a read permission on users, a user sees only their own row and own role links", async () => {
  const { storage, as, addUser, ownerId } = await setup();
  const cashier = await addUser("c", "cashier");
  await addUser("d", "cashier");
  const mine = await storage.read(as(cashier), (r) => r.list("users"));
  assert.deepEqual(mine.map((u) => u["id"]), [cashier]);
  assert.equal((await storage.read(as(cashier), (r) => r.get("users", ownerId))), undefined);
  assert.equal((await storage.read(as(cashier), (r) => r.list("user_roles"))).length, 1);
  assert.equal((await storage.read(as(ownerId), (r) => r.list("users"))).length, 3);
  assert.equal(Object.hasOwn(mine[0]!, "password_hash"), false);
});

test("purchase price and batch cost are hidden without products.view_cost", async () => {
  const { storage, as, addUser, sys } = await setup();
  const cashier = await addUser("c", "cashier");
  const keeper = await addUser("k", "storekeeper");
  const productId = await storage.transaction(sys, (tx) => tx.insert("products", { sku: "1", name: "n", base_unit: "u", purchase_price: 70, selling_price: 100 }));
  await storage.transaction(sys, (tx) => tx.insert("batches", { product_id: productId, batch_no: "B1", expiry_date: "2030-01-01", unit_cost: 60 }));
  const seen = (await storage.read(as(cashier), (r) => r.list("products")))[0]!;
  assert.equal(seen["selling_price"], 100);
  assert.equal(Object.hasOwn(seen, "purchase_price"), false);
  assert.equal(Object.hasOwn((await storage.read(as(cashier), (r) => r.get("products", productId)))!, "purchase_price"), false);
  assert.equal(Object.hasOwn((await storage.read(as(cashier), (r) => r.list("batches")))[0]!, "unit_cost"), false);
  // it cannot be learned by filtering or sorting either
  await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { where: { purchase_price: { op: "gt", value: 50 } } })), forbidden("products.view_cost"));
  await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { orderBy: [{ column: "purchase_price" }] })), forbidden("products.view_cost"));
  await assert.rejects(storage.read(as(cashier), (r) => r.list("batches", { where: { unit_cost: 60 } })), forbidden("products.view_cost"));
  assert.equal((await storage.read(as(keeper), (r) => r.list("products")))[0]!["purchase_price"], 70);
  assert.equal((await storage.read(as(keeper), (r) => r.list("batches")))[0]!["unit_cost"], 60);
});

test("a seller sees only their own sales and what belongs to them; sales.view_all sees every seller's", async () => {
  const { storage, as, addUser, sys, sale } = await setup();
  const a = await addUser("a", "cashier");
  const b = await addUser("b", "cashier");
  const accountant = await addUser("acc", "accountant");
  const saleA = await sale(a, "A-1");
  const saleB = await sale(b, "B-1");
  const pay = (saleId: string) => storage.transaction(sys, (tx) => tx.insert("payments", { direction: "in", method: "cash", amount: 5, sale_id: saleId }));
  await pay(saleA);
  await pay(saleB);
  assert.deepEqual((await storage.read(as(a), (r) => r.list("sales"))).map((s) => s["id"]), [saleA]);
  assert.equal(await storage.read(as(a), (r) => r.get("sales", saleB)), undefined);
  assert.deepEqual((await storage.read(as(b), (r) => r.list("sales"))).map((s) => s["id"]), [saleB]);
  assert.deepEqual((await storage.read(as(a), (r) => r.list("payments"))).map((p) => p["sale_id"]), [saleA]);
  assert.equal((await storage.read(as(accountant), (r) => r.list("sales"))).length, 2);
  assert.equal((await storage.read(as(accountant), (r) => r.list("payments"))).length, 2);
  // a filter by the other seller's id finds nothing instead of leaking
  assert.equal((await storage.read(as(a), (r) => r.list("sales", { where: { seller_id: b } }))).length, 0);
});

test("discount and void need their own permissions", async () => {
  const { storage, as, addUser, sale, count } = await setup();
  const cashier = await addUser("c", "cashier");
  const pharmacist = await addUser("p", "pharmacist");
  const manager = await addUser("m", "manager");
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.insert("sales", { invoice_no: "1", business_date: "2026-01-01", seller_id: cashier, discount: 5 })), forbidden("sales.discount"));
  assert.equal(count("sales"), 0);
  const plain = await storage.transaction(as(cashier), (tx) => tx.insert("sales", { invoice_no: "1", business_date: "2026-01-01", seller_id: cashier, discount: 0 }));
  await storage.transaction(as(pharmacist), (tx) => tx.insert("sales", { invoice_no: "2", business_date: "2026-01-01", seller_id: pharmacist, subtotal: 100, discount: 5, total: 95 }));
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("sales", plain, { status: "void", void_reason: "x" })), forbidden("sales.void"));
  await assert.rejects(storage.transaction(as(pharmacist), (tx) => tx.update("sales", plain, { status: "void", void_reason: "x" })), forbidden());
  await storage.transaction(as(manager), (tx) => tx.update("sales", plain, { status: "void", void_reason: "mistake" }));
  const other = await sale(cashier, "3");
  assert.equal((await storage.read(as(manager), (r) => r.get("sales", other)))?.["status"], "draft");
});

test("tables with no policy entry, and system-only tables, are closed to every user, the owner included", async () => {
  const { storage, ownerId, as, db } = await setup();
  for (const table of ["user_sessions", "login_attempts"]) {
    await assert.rejects(storage.read(as(ownerId), (r) => r.list(table)), forbidden());
  }
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.insert("audit_events", { seq: 1, action: "x", outcome: "success" })), forbidden());
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.insert("permissions", { code: "a.b", description: "x" })), forbidden());
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.insert("devices", { name: "d", platform: "android" })), forbidden());
  db.exec("CREATE TABLE brand_new (id TEXT PRIMARY KEY, pharmacy_id TEXT) STRICT");
  const reopened = await openStorage({
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => undefined,
  });
  await assert.rejects(reopened.read(as(ownerId), (r) => r.list("brand_new")), forbidden()); // default deny
  assert.deepEqual(await reopened.read({ pharmacyId: as(ownerId).pharmacyId, system: true }, (r) => r.list("brand_new")), []);
});

test("permission and role changes apply at once; an inactive role gives nothing", async () => {
  const { storage, pharmacyId, ownerId, as, addUser, db } = await setup();
  const cashier = await addUser("c", "cashier");
  const make = (n: string) => storage.transaction(as(cashier), (tx) => tx.insert("sales", { invoice_no: n, business_date: "2026-01-01", seller_id: cashier }));
  await make("1");
  const link = db.prepare(
    "SELECT rp.id AS id FROM role_permissions rp JOIN roles r ON r.id = rp.role_id JOIN permissions p ON p.id = rp.permission_id WHERE r.name = 'cashier' AND p.code = 'sales.create'",
  ).get() as { id: string };
  await storage.transaction(as(ownerId), (tx) => tx.remove("role_permissions", link.id));
  assert.equal((await storage.permissionsOf(pharmacyId, cashier)).has("sales.create"), false);
  await assert.rejects(make("2"), forbidden());
  db.exec("UPDATE roles SET status = 'inactive' WHERE name = 'cashier'");
  assert.equal((await storage.permissionsOf(pharmacyId, cashier)).size, 0);
  await assert.rejects(storage.read(as(cashier), (r) => r.list("products")), forbidden("products.view"));
});

test("can() and require() tell a business operation what it may do", async () => {
  const { storage, as, addUser, ownerId, pharmacyId } = await setup();
  const cashier = await addUser("c", "cashier");
  await storage.read(as(cashier), async (r) => {
    assert.equal(r.can("sales.create"), true);
    assert.equal(r.can("finance.close_period"), false);
    assert.doesNotThrow(() => r.require("sales.create"));
    assert.throws(() => r.require("finance.close_period"), forbidden("finance.close_period"));
  });
  await storage.transaction(as(ownerId), async (tx) => { assert.equal(tx.can("finance.close_period"), true); });
  await storage.read({ pharmacyId, system: true }, async (r) => { assert.equal(r.can("anything.at_all"), true); });
  await assert.rejects(storage.transaction(as(cashier), async (tx) => tx.require("sales.void")), forbidden("sales.void"));
});

test("permissionsOf returns the role's permissions for an active user, and nothing otherwise", async () => {
  const { storage, pharmacyId, addUser } = await setup();
  const cashier = await addUser("c", "cashier");
  const role = DEFAULT_ACCESS_CATALOG.roles.find((r) => r.name === "cashier")!;
  assert.deepEqual([...(await storage.permissionsOf(pharmacyId, cashier))].sort(), [...role.permissions].sort());
  assert.equal((await storage.permissionsOf(pharmacyId, "00000000-0000-7000-8000-000000000000")).size, 0);
  assert.equal((await storage.permissionsOf("00000000-0000-7000-8000-000000000000", cashier)).size, 0);
});

test("the pharmacy scope still applies on top of permissions", async () => {
  const { storage, ownerId, pharmacyId, as, sys } = await setup();
  const second = await storage.createPharmacy({ name: "ثانية", currency_code: "YER" });
  const id = await storage.transaction(sys, (tx) => tx.insert("suppliers", { name: "s" }));
  assert.equal((await storage.read(as(ownerId), (r) => r.get("suppliers", id)))?.["name"], "s");
  assert.equal(await storage.read({ pharmacyId: second, system: true }, (r) => r.get("suppliers", id)), undefined);
  await assert.rejects(storage.read({ pharmacyId: second, userId: ownerId }, (r) => r.get("suppliers", id)), forbidden()); // owner of A is nobody in B
  assert.ok(pharmacyId !== second);
});

test("password replacement and the login helpers still work: they are named methods, not user calls", async () => {
  const { storage, pharmacyId, ownerId } = await setup();
  await storage.replacePasswordHash(pharmacyId, ownerId, HASH);
  assert.equal((await storage.findUserForLogin("owner"))?.id, ownerId);
});

test("every table has a policy entry and every code used exists in the default catalog", async () => {
  const { db } = await setup();
  const tables = (db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'").all() as { name: string }[]).map((t) => t.name);
  for (const table of tables) assert.ok(ACCESS_POLICY.has(table), `no access policy for table ${table}`);
  for (const name of ACCESS_POLICY.keys()) assert.ok(tables.includes(name), `policy for a table that does not exist: ${name}`);
  const known = new Set<string>(ALL_PERMISSION_CODES);
  for (const code of policyPermissionCodes()) assert.ok(known.has(code), `unknown permission code in the policy: ${code}`);
  // every policy line that needs a row filter has exactly the two parameters the layer binds
  for (const [name, policy] of ACCESS_POLICY) {
    if (policy.own) assert.equal(policy.own.sql.split("?").length - 1, 2, `${name}: own.sql needs two placeholders`);
  }
});
