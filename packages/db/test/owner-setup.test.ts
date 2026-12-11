import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "صيدلية الأمل", currency_code: "YER" };

function open() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  return { driver, count };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

test("creates pharmacy, first user, owner role and link in one go", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  assert.equal(await storage.hasAnyUser(), false);
  const { pharmacyId, userId, roleId } = await storage.setupFirstOwner({ pharmacy, owner });
  assert.equal(await storage.hasAnyUser(), true);
  const scope = { pharmacyId, userId, system: true as const }; // this owner has no permissions (no catalog installed), so read as the system
  const user = await storage.read(scope, (r) => r.get("users", userId));
  assert.equal(user?.["username"], "Ahmed");
  assert.equal(user?.["status"], "active");
  assert.equal(Object.hasOwn(user ?? {}, "password_hash"), false); // never readable
  const role = await storage.read(scope, (r) => r.get("roles", roleId));
  assert.equal(role?.["name"], "owner");
  const links = await storage.read(scope, (r) => r.list("user_roles"));
  assert.equal(links.length, 1);
  assert.equal(links[0]?.["user_id"], userId);
  assert.equal(links[0]?.["role_id"], roleId);
  assert.equal(count("pharmacies"), 1);
});

test("refuses a second setup and changes nothing", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  await storage.setupFirstOwner({ pharmacy, owner });
  await assert.rejects(storage.setupFirstOwner({ pharmacy: { ...pharmacy, name: "Other" }, owner: { ...owner, username: "second" } }), code("already_setup"));
  assert.equal(count("pharmacies"), 1);
  assert.equal(count("users"), 1);
});

test("two simultaneous setups: exactly one wins", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  const results = await Promise.allSettled([
    storage.setupFirstOwner({ pharmacy, owner }),
    storage.setupFirstOwner({ pharmacy, owner: { ...owner, username: "second" } }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(results.filter((r) => r.status === "rejected" && code("already_setup")(r.reason)).length, 1);
  assert.equal(count("users"), 1);
});

test("a failure rolls everything back, so setup can be retried", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner: { ...owner, password_hash: "plain-text" } }), code("check"));
  await assert.rejects(storage.setupFirstOwner({ pharmacy: { ...pharmacy, currency_code: "yer" }, owner }), code("check"));
  assert.equal(count("pharmacies"), 0);
  assert.equal(count("users"), 0);
  assert.equal(count("roles"), 0);
  assert.equal(await storage.hasAnyUser(), false);
  await storage.setupFirstOwner({ pharmacy, owner });
  assert.equal(count("users"), 1);
});

test("rejects values that are not text", async () => {
  const { driver } = open();
  const storage = await openStorage(driver);
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner: { ...owner, username: 1.5 as unknown as string } }), code("invalid"));
});

// ---- Task 2.8.2.5.2: the setup writes its own audit event inside its own transaction ----
import { canonicalAuditText, type AccessCatalog, type AuditRowFields, type AuditSigner } from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";

const KEY = "0123456789abcdef".repeat(4);
const signer: AuditSigner = { version: 1, sign: createHmacSigner(KEY) };
const catalog: AccessCatalog = {
  permissions: [
    { code: "sales.create", description: "بيع" },
    { code: "users.create", description: "مستخدم" },
  ],
  roles: [
    { name: "owner", description: "مالك", permissions: ["sales.create", "users.create"], alwaysComplete: true },
    { name: "cashier", description: "كاشير", permissions: ["sales.create"] },
  ],
};

async function openSigned(failOnAuditInsert = false) {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => {
      if (failOnAuditInsert && sql.startsWith("INSERT INTO audit_events")) throw new Error("disk full");
      return { changes: Number(db.prepare(sql).run(...p).changes) };
    },
    close: async () => db.close(),
  };
  const storage = await openStorage(driver, { audit: signer });
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  const events = () => db.prepare("SELECT * FROM audit_events ORDER BY seq").all() as Record<string, string | number | null>[];
  return { storage, count, events };
}

function assertSigned(r: Record<string, string | number | null>): void {
  const fields: AuditRowFields = {
    id: r["id"] as string, pharmacyId: r["pharmacy_id"] as string, seq: r["seq"] as number, userId: r["user_id"] as string | null,
    action: r["action"] as string, entityType: r["entity_type"] as string | null, entityId: r["entity_id"] as string | null,
    outcome: r["outcome"] as "success", metadata: r["metadata"] as string | null, createdAt: r["created_at"] as number,
    createdBy: r["created_by"] as string | null, originDeviceId: r["origin_device_id"] as string | null,
    prevHmac: r["prev_hmac"] as string | null, hmacVersion: r["hmac_version"] as number,
  };
  assert.equal(r["hmac"], createHmacSigner(KEY)(canonicalAuditText(fields)));
}

test("audit: setup writes exactly one signed owner.setup event, with the new owner as actor", async () => {
  const { storage, count, events } = await openSigned();
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const rows = events();
  assert.equal(rows.length, 1);
  const r = rows[0]!;
  assert.equal(r["action"], "owner.setup");
  assert.equal(r["outcome"], "success");
  assert.equal(r["entity_type"], "user");
  assert.equal(r["entity_id"], userId);
  assert.equal(r["pharmacy_id"], pharmacyId);
  assert.equal(r["user_id"], userId);
  assert.equal(r["created_by"], userId);
  assert.equal(r["seq"], 1);
  assert.equal(r["prev_hmac"], null);
  assert.equal(r["metadata"], '{"access_installed":false}');
  assertSigned(r);
  assert.equal(count("users"), 1);
});

test("audit: with an access catalog the same event carries the counts", async () => {
  const { storage, events } = await openSigned();
  const { userId } = await storage.setupFirstOwner({ pharmacy, owner, access: catalog });
  const rows = events();
  assert.equal(rows.length, 1); // one event, not one more for the access install
  assert.equal(rows[0]!["entity_id"], userId);
  assert.deepEqual(JSON.parse(String(rows[0]!["metadata"])), {
    access_installed: true, permissions_added: 2, roles_added: 1, links_added: 3, // the owner role already exists from setup
  });
  assertSigned(rows[0]!);
});

test("audit: no secret reaches the stored event", async () => {
  const { storage, events } = await openSigned();
  await storage.setupFirstOwner({ pharmacy, owner, access: catalog });
  const text = JSON.stringify(events());
  for (const secret of [HASH, owner.username, owner.display_name, pharmacy.name, "argon2"]) assert.ok(!text.includes(secret), secret);
});

test("audit: if the event cannot be written, the whole setup is rolled back and can be retried", async () => {
  const { storage, count, events } = await openSigned(true);
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner, access: catalog }));
  for (const t of ["pharmacies", "users", "roles", "user_roles", "role_permissions", "permissions", "audit_events"]) assert.equal(count(t), 0, t);
  assert.equal(await storage.hasAnyUser(), false);
  assert.equal(events().length, 0);
});

test("audit: a failed signature rolls the setup back too", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const broken: AuditSigner = { version: 1, sign: () => { throw new Error("key lost"); } };
  const storage = await openStorage(driver, { audit: broken });
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner }), code("invalid"));
  for (const t of ["pharmacies", "users", "roles", "audit_events"]) {
    assert.equal(Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c), 0, t);
  }
});

test("audit: a refused second setup writes no event and leaves the first one alone", async () => {
  const { storage, events } = await openSigned();
  await storage.setupFirstOwner({ pharmacy, owner });
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner: { ...owner, username: "second" } }), code("already_setup"));
  assert.equal(events().length, 1);
});

test("audit: a rejected setup (bad hash) writes no event", async () => {
  const { storage, events } = await openSigned();
  await assert.rejects(storage.setupFirstOwner({ pharmacy, owner: { ...owner, password_hash: "plain-text" } }), code("check"));
  assert.equal(events().length, 0);
  await storage.setupFirstOwner({ pharmacy, owner }); // retry works and starts the chain at 1
  assert.equal(events()[0]!["seq"], 1);
});

test("audit: installAccessControl writes access.install in its own transaction and rolls back with it", async () => {
  const { storage, count, events } = await openSigned();
  const pharmacyId = await storage.createPharmacy(pharmacy);
  const result = await storage.installAccessControl(pharmacyId, catalog);
  const rows = events();
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!["action"], "access.install");
  assert.equal(rows[0]!["entity_id"], pharmacyId);
  assert.equal(rows[0]!["user_id"], null);
  assert.deepEqual(JSON.parse(String(rows[0]!["metadata"])), {
    permissions_added: result.permissionsAdded, roles_added: result.rolesAdded, links_added: result.linksAdded,
  });
  assertSigned(rows[0]!);
  const again = await storage.installAccessControl(pharmacyId, catalog); // idempotent: counts are 0, the event is still recorded
  assert.equal(again.linksAdded, 0);
  const two = events();
  assert.equal(two.length, 2);
  assert.equal(two[1]!["prev_hmac"], two[0]!["hmac"]);
  assert.equal(count("roles"), 2);

  const failing = await openSigned(true);
  const id = await failing.storage.createPharmacy(pharmacy);
  await assert.rejects(failing.storage.installAccessControl(id, catalog));
  for (const t of ["permissions", "roles", "role_permissions", "audit_events"]) assert.equal(failing.count(t), 0, t);
});

test("audit: without a signer nothing is written and setup works as before", async () => {
  const { driver, count } = open();
  const storage = await openStorage(driver);
  await storage.setupFirstOwner({ pharmacy, owner, access: catalog });
  assert.equal(count("audit_events"), 0);
  assert.equal(count("users"), 1);
});
