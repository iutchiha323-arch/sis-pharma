// Task 2.7.3: attempts to reach what a user must not reach. Each test plays the attacker and checks that
// (a) the attempt is refused with a stable code, (b) nothing was written, (c) nothing leaked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, ACCESS_POLICY, isList, type SqlDriver, type Storage, type Scope } from "../src/index.ts";
import { DEFAULT_ACCESS_CATALOG, ALL_PERMISSION_CODES, OWNER_ONLY_PERMISSIONS } from "../../core/src/permissions.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const NOBODY = "00000000-0000-7000-8000-000000000000";
const codeOf = (e: unknown) => (e as { code?: string }).code;
const forbidden = (permission?: string) => (e: unknown) =>
  codeOf(e) === "forbidden" && (permission === undefined || (e as { permission?: string }).permission === permission);
const refused = (codes: string[]) => (e: unknown) => codes.includes(String(codeOf(e)));

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage: Storage = await openStorage(driver);
  const { pharmacyId, userId: ownerId } = await storage.setupFirstOwner({
    pharmacy: { name: "صيدلية الأمل", currency_code: "YER" },
    owner: { username: "owner", display_name: "المالك", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const sys = { pharmacyId, system: true as const };
  const as = (userId: string, pid = pharmacyId): Scope => ({ pharmacyId: pid, userId });
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const tableCount = () => Number((db.prepare("SELECT count(*) AS c FROM sqlite_schema WHERE type = 'table'").get() as { c: number }).c);
  const addUser = (username: string, role?: string, pid = pharmacyId) =>
    storage.transaction({ pharmacyId: pid, system: true }, async (tx) => {
      const id = await tx.insert("users", { username, display_name: username, password_hash: HASH });
      if (role) {
        const r = (await tx.list("roles", { where: { name: role } }))[0]!;
        await tx.insert("user_roles", { user_id: id, role_id: String(r["id"]) });
      }
      return id;
    });
  const sale = (sellerId: string, invoice: string, extra: Record<string, number | string> = {}) =>
    storage.transaction(sys, (tx) => tx.insert("sales", { invoice_no: invoice, business_date: "2026-01-01", seller_id: sellerId, ...extra }));
  /** A second, separate pharmacy with its own owner, cashier and some data. */
  const second = async () => {
    const pid = await storage.createPharmacy({ name: "صيدلية أخرى", currency_code: "YER" });
    await storage.installAccessControl(pid, DEFAULT_ACCESS_CATALOG);
    const other = { pharmacyId: pid, system: true as const };
    const owner = await addUser("other_owner", "owner", pid);
    const cashier = await addUser("other_cashier", "cashier", pid);
    const supplier = await storage.transaction(other, (tx) => tx.insert("suppliers", { name: "مورد الجار" }));
    const product = await storage.transaction(other, (tx) => tx.insert("products", { sku: "X1", name: "منتج الجار", base_unit: "u", purchase_price: 7, selling_price: 10 }));
    return { pid, other, owner, cashier, supplier, product };
  };
  return { db, storage, pharmacyId, ownerId, sys, as, count, tableCount, addUser, sale, second };
}

test("forged or odd scopes get nothing, and a scope changed during the work cannot raise itself", async () => {
  const { storage, pharmacyId, as, addUser, count } = await setup();
  const cashier = await addUser("c", "cashier");
  const odd: unknown[] = [5, {}, [cashier], true, null, undefined, ""];
  for (const userId of odd) {
    await assert.rejects(storage.read({ pharmacyId, userId } as never, (r) => r.list("products")), forbidden());
    await assert.rejects(storage.transaction({ pharmacyId, userId } as never, (tx) => tx.insert("categories", { name: "x" })), forbidden());
  }
  for (const system of ["true", 1, "yes", false, {}, []]) {
    await assert.rejects(storage.read({ pharmacyId, system } as never, (r) => r.list("products")), forbidden());
    await assert.rejects(storage.read({ pharmacyId, userId: cashier, system } as never, (r) => r.list("suppliers")), forbidden("suppliers.view"));
  }
  for (const pid of [null, {}, 7, [pharmacyId], NOBODY]) {
    await assert.rejects(storage.read({ pharmacyId: pid, userId: cashier } as never, (r) => r.list("products")));
  }
  const scope: Scope = as(cashier);
  await assert.rejects(storage.transaction(scope, async (tx) => {
    (scope as { system?: boolean }).system = true;
    (scope as { userId?: string }).userId = undefined;
    await tx.insert("roles", { name: "hacker" });
  }), forbidden("roles.manage"));
  assert.equal(count("roles"), 6);
  assert.equal(count("categories"), 0);
});

test("a user of one pharmacy can neither see, change nor delete the rows of another", async () => {
  const { storage, pharmacyId, ownerId, as, addUser, second, db } = await setup();
  const manager = await addUser("m", "manager");
  const b = await second();
  const own = await storage.transaction(as(ownerId), (tx) => tx.insert("suppliers", { name: "مورد خاص" }));
  assert.equal(await storage.read(as(manager), (r) => r.get("suppliers", b.supplier)), undefined);
  assert.equal(await storage.read(as(ownerId), (r) => r.get("products", b.product)), undefined);
  assert.deepEqual((await storage.read(as(manager), (r) => r.list("suppliers"))).map((s) => s["id"]), [own]);
  // asking for the other pharmacy by filter, by id list or by search still finds nothing
  assert.equal((await storage.read(as(manager), (r) => r.list("suppliers", { where: { id: b.supplier } }))).length, 0);
  assert.equal((await storage.read(as(manager), (r) => r.list("suppliers", { where: { id: { op: "in", value: [b.supplier, own] } } }))).length, 1);
  assert.equal((await storage.read(as(manager), (r) => r.list("suppliers", { where: { pharmacy_id: b.pid } }))).length, 0);
  assert.equal((await storage.read(as(manager), (r) => r.list("suppliers", { where: { name: { op: "like", value: "%الجار%" } } }))).length, 0);
  // writes: the row of the other pharmacy answers exactly like a row that does not exist
  const missing = async (id: string) => storage.transaction(as(manager), (tx) => tx.update("suppliers", id, { name: "hack" })).catch((e: unknown) => e as Error);
  const e1 = (await missing(b.supplier)) as Error & { code?: string };
  const e2 = (await missing(NOBODY)) as Error & { code?: string };
  assert.equal(e1.code, "not_found");
  assert.equal(e1.code, e2.code);
  assert.equal(e1.message, e2.message);
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.remove("user_roles", b.owner)), refused(["not_found"]));
  assert.equal((db.prepare("SELECT name FROM suppliers WHERE id = ?").get(b.supplier) as { name: string }).name, "مورد الجار");
  // an owner of A cannot name the other pharmacy as the one to act in; the managed fields cannot be forged either
  await assert.rejects(storage.read(as(ownerId, b.pid), (r) => r.list("suppliers")), forbidden());
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.insert("suppliers", { name: "x", pharmacy_id: b.pid })), refused(["invalid"]));
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("suppliers", own, { pharmacy_id: b.pid })), refused(["invalid"]));
  assert.equal((db.prepare("SELECT pharmacy_id FROM suppliers WHERE id = ?").get(own) as { pharmacy_id: string }).pharmacy_id, pharmacyId);
  // a row of A cannot point at a row of B
  const keeper = await addUser("k", "storekeeper");
  await assert.rejects(storage.transaction(as(keeper), (tx) => tx.insert("batches", { product_id: b.product, batch_no: "B", expiry_date: "2030-01-01", unit_cost: 1 })), refused(["foreign_key"]));
});

test("a role or role link that belongs to another pharmacy grants nothing", async () => {
  const { storage, pharmacyId, sys, addUser, second, db } = await setup();
  const b = await second();
  const plain = await addUser("plain");
  const foreignOwnerRole = String((db.prepare("SELECT id FROM roles WHERE pharmacy_id = ? AND name = 'owner'").get(b.pid) as { id: string }).id);
  await storage.transaction(sys, (tx) => tx.insert("user_roles", { user_id: plain, role_id: foreignOwnerRole })).catch(() => undefined);
  assert.equal((await storage.permissionsOf(pharmacyId, plain)).size, 0);
  assert.equal((await storage.permissionsOf(b.pid, plain)).size, 0);
  assert.equal((await storage.permissionsOf(b.pid, b.owner)).size, ALL_PERMISSION_CODES.length);
  assert.equal((await storage.permissionsOf(pharmacyId, b.owner)).size, 0); // the user of B is nobody in A
});

test("odd table names, column names, operators and values are refused and never reach the SQL", async () => {
  const { storage, ownerId, as, addUser, count, tableCount } = await setup();
  const cashier = await addUser("c", "cashier");
  const before = { users: count("users"), tables: tableCount() };
  const badTables = ["sqlite_schema", "sqlite_master", "schema_migrations", "users; DROP TABLE users", 'users"', "", "__proto__", "constructor", "../users", "USERS", " users"];
  for (const who of [cashier, ownerId]) {
    for (const table of badTables) {
      await assert.rejects(storage.read(as(who), (r) => r.list(table)), refused(["forbidden", "invalid"]), table);
      await assert.rejects(storage.read(as(who), (r) => r.get(table, "x")), refused(["forbidden", "invalid"]), table);
      await assert.rejects(storage.transaction(as(who), (tx) => tx.insert(table, { a: 1 })), refused(["forbidden", "invalid"]), table);
      await assert.rejects(storage.transaction(as(who), (tx) => tx.update(table, "x", { a: 1 })), refused(["forbidden", "invalid"]), table);
      await assert.rejects(storage.transaction(as(who), (tx) => tx.remove(table, "x")), refused(["forbidden", "invalid"]), table);
    }
  }
  const badColumns = ['id" OR 1=1 --', "id; DROP TABLE products", "PRODUCTS.id", "ID", "__proto__", "constructor", "rowid", "*", "(select 1)", ""];
  for (const column of badColumns) {
    const where = { [column]: 1 } as never;
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { where })), refused(["invalid", "forbidden"]), column);
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { orderBy: [{ column }] })), refused(["invalid", "forbidden"]), column);
    await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.insert("categories", { [column]: "x" } as never)), refused(["invalid"]), column);
    await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("categories", NOBODY, { [column]: "x" } as never)), refused(["invalid"]), column);
  }
  for (const op of ["ne; DROP TABLE users", "like OR 1=1", "__proto__", "IN", "=", "", "toString"]) {
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { where: { name: { op, value: "x" } as never } })), refused(["invalid"]), op);
  }
  const badValues: unknown[] = [1.5, NaN, Infinity, 2 ** 60, true, {}, [], undefined, BigInt(1), () => 1];
  for (const value of badValues) {
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { where: { name: value as never } })), refused(["invalid"]));
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { where: { name: { op: "in", value: [value] } as never } })), refused(["invalid"]));
  }
  for (const limit of ["1; DROP TABLE users", "5", -1, 0, 1001, 1.5, NaN]) {
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { limit: limit as never })), refused(["invalid"]), String(limit));
  }
  for (const offset of ["0; DROP TABLE users", -1, 1.5, NaN]) {
    await assert.rejects(storage.read(as(cashier), (r) => r.list("products", { offset: offset as never })), refused(["invalid"]), String(offset));
  }
  // text that looks like SQL is only text
  const sneaky = "x' OR '1'='1";
  assert.equal((await storage.read(as(cashier), (r) => r.list("products", { where: { name: sneaky } }))).length, 0);
  assert.equal((await storage.read(as(cashier), (r) => r.get("products", sneaky))), undefined);
  assert.equal(count("users"), before.users);
  assert.equal(tableCount(), before.tables);
});

test("password hashes and session tokens cannot be read, searched or sorted, even by the owner", async () => {
  const { storage, ownerId, pharmacyId, as, addUser } = await setup();
  const cashier = await addUser("c", "cashier");
  await storage.createSession({ pharmacyId, userId: cashier, tokenHash: "f".repeat(64), expiresAt: Date.now() + 60_000 });
  for (const who of [ownerId, cashier]) {
    for (const row of await storage.read(as(who), (r) => r.list("users"))) assert.equal(Object.hasOwn(row, "password_hash"), false);
    assert.equal(Object.hasOwn((await storage.read(as(who), (r) => r.get("users", ownerId))) ?? {}, "password_hash"), false);
    await assert.rejects(storage.read(as(who), (r) => r.list("users", { where: { password_hash: HASH } })), refused(["invalid"]));
    await assert.rejects(storage.read(as(who), (r) => r.list("users", { where: { password_hash: { op: "like", value: "$argon2id%" } } })), refused(["invalid"]));
    await assert.rejects(storage.read(as(who), (r) => r.list("users", { orderBy: [{ column: "password_hash" }] })), refused(["invalid"]));
  }
  for (const who of [ownerId, cashier]) {
    await assert.rejects(storage.read(as(who), (r) => r.list("user_sessions")), forbidden());
    await assert.rejects(storage.read(as(who), (r) => r.list("user_sessions", { where: { token_hash: "f".repeat(64) } })), refused(["forbidden", "invalid"]));
    await assert.rejects(storage.read(as(who), (r) => r.list("login_attempts")), forbidden());
    await assert.rejects(storage.transaction(as(who), (tx) => tx.insert("user_sessions", { user_id: who, token_hash: "a".repeat(64), expires_at: Date.now() + 9e6 })), forbidden());
  }
  // a user who may edit other users still cannot read the hash back; refusing is the only answer the layer gives
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("users", cashier, { password_hash: HASH })), forbidden("users.update"));
});

test("no way to raise your own rights: roles, role links, status, other people's accounts", async () => {
  const { storage, pharmacyId, ownerId, as, addUser, count, db } = await setup();
  const cashier = await addUser("c", "cashier");
  const manager = await addUser("m", "manager");
  const ownerRole = String((db.prepare("SELECT id FROM roles WHERE name = 'owner'").get() as { id: string }).id);
  const cashierRole = String((db.prepare("SELECT id FROM roles WHERE name = 'cashier'").get() as { id: string }).id);
  const anyPermission = String((db.prepare("SELECT id FROM permissions WHERE code = 'users.create'").get() as { id: string }).id);
  const snapshot = () => [count("roles"), count("user_roles"), count("role_permissions"), count("permissions"), count("users")];
  const before = snapshot();
  const attempts: [string, Scope, (tx: Parameters<Parameters<Storage["transaction"]>[1]>[0]) => Promise<unknown>, string][] = [
    ["cashier makes herself owner", as(cashier), (tx) => tx.insert("user_roles", { user_id: cashier, role_id: ownerRole }), "users.assign_roles"],
    ["manager makes himself owner", as(manager), (tx) => tx.insert("user_roles", { user_id: manager, role_id: ownerRole }), "users.assign_roles"],
    ["cashier adds a permission to her role", as(cashier), (tx) => tx.insert("role_permissions", { role_id: cashierRole, permission_id: anyPermission }), "roles.manage"],
    ["manager adds a permission to his role", as(manager), (tx) => tx.insert("role_permissions", { role_id: cashierRole, permission_id: anyPermission }), "roles.manage"],
    ["cashier creates a role", as(cashier), (tx) => tx.insert("roles", { name: "god" }), "roles.manage"],
    ["manager renames the owner role", as(manager), (tx) => tx.update("roles", ownerRole, { name: "x" }), "roles.manage"],
    ["manager activates a role", as(manager), (tx) => tx.update("roles", cashierRole, { status: "active" }), "roles.manage"],
    ["cashier invents a permission", as(cashier), (tx) => tx.insert("permissions", { code: "god.mode", description: "x" }), ""],
    ["manager invents a permission", as(manager), (tx) => tx.insert("permissions", { code: "god.mode", description: "x" }), ""],
    ["manager creates a user", as(manager), (tx) => tx.insert("users", { username: "ghost", display_name: "g", password_hash: HASH }), "users.create"],
    ["manager edits the owner", as(manager), (tx) => tx.update("users", ownerId, { display_name: "x" }), "users.update"],
    ["manager disables the owner", as(manager), (tx) => tx.update("users", ownerId, { status: "disabled" }), "users.update"],
    ["cashier re-enables herself", as(cashier), (tx) => tx.update("users", cashier, { status: "active" }), "users.update"],
    ["cashier changes her own password hash", as(cashier), (tx) => tx.update("users", cashier, { password_hash: HASH }), "users.update"],
    ["cashier takes the owner's password hash", as(cashier), (tx) => tx.update("users", ownerId, { password_hash: HASH }), "users.update"],
    ["manager removes a role link", as(manager), (tx) => tx.remove("user_roles", cashier), "users.assign_roles"],
    ["manager removes a role permission", as(manager), (tx) => tx.remove("role_permissions", anyPermission), "roles.manage"],
    ["cashier changes the pharmacy", as(cashier), (tx) => tx.update("pharmacies", pharmacyId, { name: "x" }), "settings.manage"],
    ["manager creates a pharmacy row", as(manager), (tx) => tx.insert("pharmacies", { name: "x", currency_code: "YER" }), ""],
  ];
  for (const [name, scope, work, permission] of attempts) {
    await assert.rejects(storage.transaction(scope, work), permission === "" ? refused(["forbidden", "invalid"]) : forbidden(permission), name);
  }
  assert.deepEqual(snapshot(), before);
  assert.equal((await storage.permissionsOf(pharmacyId, cashier)).has("users.create"), false);
  assert.equal((await storage.permissionsOf(pharmacyId, manager)).size, ALL_PERMISSION_CODES.length - OWNER_ONLY_PERMISSIONS.length);
  assert.equal((db.prepare("SELECT status FROM users WHERE id = ?").get(ownerId) as { status: string }).status, "active");
});

test("matrix: for every default role and every table, reads and writes are allowed exactly when the role holds a listed permission", async () => {
  const { storage, pharmacyId, as, addUser } = await setup();
  const users = new Map<string, string>();
  for (const role of DEFAULT_ACCESS_CATALOG.roles) {
    users.set(role.name, role.name === "owner" ? (await storage.read({ pharmacyId, system: true }, (r) => r.list("users")))[0]!["id"] as string : await addUser(`u_${role.name}`, role.name));
  }
  assert.equal(users.size, DEFAULT_ACCESS_CATALOG.roles.length);
  const listFor = (table: string, op: "insert" | "update" | "remove"): readonly string[] | undefined => {
    const w = ACCESS_POLICY.get(table)?.write;
    return w === undefined ? undefined : isList(w) ? w : w[op];
  };
  let checked = 0;
  for (const role of DEFAULT_ACCESS_CATALOG.roles) {
    const held = new Set(role.permissions);
    const who = as(users.get(role.name)!);
    for (const [table, policy] of ACCESS_POLICY) {
      const readList = policy.read;
      const mayRead = readList === "authenticated" ? true : readList !== undefined && readList.length > 0 && readList.some((c) => held.has(c));
      const read = storage.read(who, (r) => r.list(table, { limit: 1 }));
      if (mayRead) await read; else await assert.rejects(read, forbidden(), `${role.name} reads ${table}`);
      for (const op of ["insert", "update", "remove"] as const) {
        const list = listFor(table, op);
        const mayWrite = list !== undefined && list.length > 0 && list.some((c) => held.has(c));
        const attempt = storage.transaction(who, (tx) =>
          op === "insert" ? tx.insert(table, {}) : op === "update" ? tx.update(table, NOBODY, {}) : tx.remove(table, NOBODY));
        // An allowed caller gets past the permission check and fails later for another reason (empty values, unknown row, no delete).
        if (mayWrite) await assert.rejects(attempt, (e: unknown) => codeOf(e) !== "forbidden", `${role.name} ${op} ${table} should pass the permission check`);
        else await assert.rejects(attempt, forbidden(), `${role.name} ${op} ${table} must be refused`);
        checked++;
      }
    }
  }
  assert.ok(checked > 600, `only ${checked} combinations were checked`);
});

test("guarded values: discount and void need their permission however the value is spelled", async () => {
  const { storage, as, addUser, sale, count } = await setup();
  const cashier = await addUser("c", "cashier");
  const keeper = await addUser("k", "storekeeper");
  const own = await sale(cashier, "S-1");
  for (const discount of [1, 5, -1, "5", "0", "1", " 0"]) {
    await assert.rejects(storage.transaction(as(cashier), (tx) => tx.insert("sales", { invoice_no: `D-${String(discount)}`, business_date: "2026-01-01", seller_id: cashier, discount: discount as never })), forbidden("sales.discount"), String(discount));
    await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("sales", own, { discount: discount as never })), forbidden("sales.discount"), String(discount));
  }
  for (const column of ["Discount", "DISCOUNT", "status ", " status", "STATUS", "Status"]) {
    await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("sales", own, { [column]: "void" } as never)), refused(["invalid"]), column);
  }
  for (const status of ["VOID", "Void", " void", "void ", "voided", ""]) {
    await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("sales", own, { status, void_reason: "x" })), refused(["check", "rule", "forbidden"]), status);
  }
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("sales", own, { status: "void", void_reason: "x" })), forbidden("sales.void"));
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.insert("sales", { invoice_no: "V-1", business_date: "2026-01-01", seller_id: cashier, status: "void", void_reason: "x" })), forbidden("sales.void"));
  await assert.rejects(storage.transaction(as(keeper), (tx) => tx.insert("sales", { invoice_no: "K-1", business_date: "2026-01-01", seller_id: keeper })), forbidden());
  assert.equal(count("sales"), 1);
  const row = (await storage.read(as(cashier), (r) => r.get("sales", own)))!;
  assert.equal(row["status"], "draft");
  assert.equal(row["discount"], 0);
});

test("nobody, the owner included, can delete history or rewrite what is append-only", async () => {
  const { storage, ownerId, as, count, sale, sys, addUser } = await setup();
  const seller = await addUser("s", "cashier");
  const saleId = await sale(seller, "H-1");
  const pay = await storage.transaction(sys, (tx) => tx.insert("payments", { direction: "in", method: "cash", amount: 5, sale_id: saleId }));
  const tables = ["users", "roles", "permissions", "sales", "payments", "products", "batches", "inventory_movements", "inventory_balances", "audit_events", "cash_movements", "shifts", "purchases", "purchase_returns", "sale_returns", "customers", "suppliers", "categories", "settings", "pharmacies", "login_attempts", "user_sessions", "devices"];
  const before = new Map(tables.map((t) => [t, count(t)]));
  for (const table of tables) {
    for (const id of [saleId, pay, ownerId, NOBODY]) {
      await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.remove(table, id)), refused(["forbidden", "invalid"]), table);
    }
  }
  for (const table of tables) assert.equal(count(table), before.get(table), table);
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("audit_events", NOBODY, { action: "x" })), forbidden());
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("login_attempts", NOBODY, { succeeded: 1 })), forbidden());
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("payments", pay, { amount: 1 })), refused(["rule"])); // a recorded payment is frozen
});

test("a refused step cannot be hidden: not by catching it, not by forgetting to await it, not by a late call", async () => {
  const { storage, as, addUser, count } = await setup();
  const cashier = await addUser("c", "cashier");
  await assert.rejects(storage.transaction(as(cashier), async (tx) => {
    void tx.insert("suppliers", { name: "q" }).catch(() => undefined); // not awaited, error swallowed
    return "looks fine";
  }), forbidden());
  await assert.rejects(storage.transaction(as(cashier), async (tx) => {
    try { await tx.insert("roles", { name: "r" }); } catch { /* swallowed */ }
    try { await tx.insert("suppliers", { name: "s" }); } catch { /* swallowed */ }
    return "looks fine";
  }), forbidden());
  assert.equal(count("suppliers"), 0);
  assert.equal(count("roles"), 6);
  // a transaction handed outside keeps no power after it ends
  let leaked: Parameters<Parameters<Storage["transaction"]>[1]>[0] | undefined;
  await storage.transaction(as(cashier), async (tx) => { leaked = tx; });
  await assert.rejects(leaked!.insert("categories", { name: "late" }), refused(["closed"]));
  await assert.rejects(leaked!.list("products"), refused(["closed"]));
  assert.equal(count("categories"), 0);
});

test("a reader cannot write, and a leaked owner transaction is useless to someone else", async () => {
  const { storage, ownerId, as, addUser, count } = await setup();
  const cashier = await addUser("c", "cashier");
  await storage.read(as(ownerId), async (reader) => {
    const r = reader as unknown as Record<string, unknown>;
    for (const name of ["insert", "update", "remove"]) assert.equal(r[name], undefined, name);
    assert.deepEqual(Object.keys(r).sort(), ["can", "get", "list", "require"]);
  });
  let leaked: Parameters<Parameters<Storage["transaction"]>[1]>[0] | undefined;
  await storage.transaction(as(ownerId), async (tx) => { leaked = tx; });
  await assert.rejects(storage.transaction(as(cashier), async () => { await leaked!.insert("roles", { name: "stolen" }); }), refused(["closed"]));
  assert.equal(count("roles"), 6);
});

test("rights are re-read on every call: disabling a user or taking a role away stops them at once, even calls already queued", async () => {
  const { storage, pharmacyId, ownerId, as, addUser, db } = await setup();
  const cashier = await addUser("c", "cashier");
  await storage.read(as(cashier), (r) => r.list("products")); // works now
  // queued behind the owner's change, so it starts only after it commits
  const disable = storage.transaction(as(ownerId), (tx) => tx.update("users", cashier, { status: "disabled" }));
  const late = storage.read(as(cashier), (r) => r.list("products"));
  await disable;
  await assert.rejects(late, forbidden());
  await storage.transaction(as(ownerId), (tx) => tx.update("users", cashier, { status: "active" }));
  await storage.read(as(cashier), (r) => r.list("products")); // back
  const link = db.prepare("SELECT ur.id AS id FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ? AND r.name = 'cashier'").get(cashier) as { id: string };
  await storage.transaction(as(ownerId), (tx) => tx.remove("user_roles", link.id));
  await assert.rejects(storage.read(as(cashier), (r) => r.list("products")), forbidden("products.view"));
  assert.equal((await storage.permissionsOf(pharmacyId, cashier)).size, 0);
  // the same for a locked user
  db.exec(`UPDATE users SET status = 'locked' WHERE id = '${ownerId}'`);
  await assert.rejects(storage.read(as(ownerId), (r) => r.list("products")), forbidden());
});

test("what a refusal says: a permission code and nothing else", async () => {
  const { storage, as, addUser, sale, sys, ownerId } = await setup();
  const cashier = await addUser("c", "cashier");
  const other = await addUser("other-cashier", "cashier");
  await sale(other, "SECRET-INVOICE-77", { subtotal: 4242, total: 4242 });
  const errors: Error[] = [];
  const grab = async (work: Promise<unknown>) => { try { await work; } catch (e) { errors.push(e as Error); } };
  await grab(storage.read(as(cashier), (r) => r.list("suppliers")));
  await grab(storage.read(as(cashier), (r) => r.list("products", { where: { purchase_price: 1 } })));
  await grab(storage.transaction(as(cashier), (tx) => tx.insert("suppliers", { name: "SECRET-NAME" })));
  await grab(storage.transaction(as(cashier), (tx) => tx.update("users", ownerId, { display_name: "SECRET-NAME" })));
  await grab(storage.read({ pharmacyId: "p", userId: "u" }, (r) => r.list("products")));
  assert.equal(errors.length, 5);
  for (const e of errors) {
    assert.equal(codeOf(e), "forbidden");
    assert.equal(e.message, "permission denied");
    for (const secret of [HASH, "SECRET", "4242", "owner", "other-cashier", "argon2"]) assert.equal(String(e.stack).includes(secret) && e.message.includes(secret), false, secret);
    assert.equal(e.cause, undefined);
  }
  assert.equal(sys.system, true);
});

test("one pharmacy's row in a shared table is not a way into another's data; shared tables are closed to writes", async () => {
  const { storage, ownerId, as, addUser, count, second } = await setup();
  const cashier = await addUser("c", "cashier");
  const b = await second();
  // the pharmacies table shows each caller only their own pharmacy
  assert.equal((await storage.read(as(cashier), (r) => r.list("pharmacies"))).length, 1);
  assert.equal((await storage.read(as(ownerId), (r) => r.get("pharmacies", b.pid))), undefined);
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("pharmacies", b.pid, { name: "x" })), refused(["not_found"]));
  // the global catalogs: the cashier may read the drug guide, not change it; nobody changes the permission list
  await storage.read(as(cashier), (r) => r.list("medicine_catalog_entries", { limit: 1 }));
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.insert("medicine_catalog_entries", {})), forbidden("drugs.manage"));
  await assert.rejects(storage.transaction(as(cashier), (tx) => tx.update("medicine_catalog_entries", NOBODY, { name: "x" })), forbidden("drugs.manage"));
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.update("permissions", NOBODY, { description: "x" })), forbidden());
  await assert.rejects(storage.transaction(as(ownerId), (tx) => tx.remove("permissions", NOBODY)), forbidden());
  assert.equal(count("permissions"), ALL_PERMISSION_CODES.length);
});

// KNOWN GAPS found while writing these tests (reported to the owner, not hidden). They are marked `todo`, so they do not fail
// the run today, and they start to count as real failures to fix the day someone makes them pass: remove `todo` then.
test("KNOWN GAP: a seller must not change another seller's sale", { todo: "update has no row limit; decide the rule before task 4.21" }, async () => {
  const { storage, as, addUser, sale } = await setup();
  const a = await addUser("a", "cashier");
  const b = await addUser("b", "cashier");
  const saleB = await sale(b, "B-1", { subtotal: 100, total: 100 });
  await assert.rejects(storage.transaction(as(a), (tx) => tx.update("sales", saleB, { void_reason: "tampered" })), forbidden());
});

test("KNOWN GAP: a seller must not record a sale under another seller's name", { todo: "insert does not compare seller_id with the caller; decide the rule before task 4.21" }, async () => {
  const { storage, as, addUser } = await setup();
  const a = await addUser("a", "cashier");
  const b = await addUser("b", "cashier");
  await assert.rejects(storage.transaction(as(a), (tx) => tx.insert("sales", { invoice_no: "X-1", business_date: "2026-01-01", seller_id: b })), forbidden());
});
