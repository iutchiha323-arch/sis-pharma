// Task 4.8. Real storage (in memory), real permission checks and audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createSupplier, listSuppliers, updateSupplier } from "../../core/src/suppliers.ts";
import { createUser } from "../../core/src/user-management.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (expected: string) => (e: unknown) => (e as { code?: string }).code === expected;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner = { pharmacyId, userId };
  const events = () => Number((db.prepare("SELECT count(*) AS c FROM audit_events WHERE action LIKE 'supplier.%' AND outcome = 'success'").get() as { c: number }).c);
  const auditText = () => (db.prepare("SELECT * FROM audit_events WHERE action LIKE 'supplier.%'").all() as Record<string, unknown>[]).map((r) => JSON.stringify(r)).join("\n");
  const userWith = async (role: string, username: string) => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  return { store, pharmacyId, owner, events, auditText, userWith };
}

test("the owner adds, edits and deactivates a supplier, with signed events and no typed values in them", async () => {
  const { store, owner, pharmacyId, events, auditText } = await setup();
  const { supplierId } = await createSupplier(store, owner, { name: "  شركة   الأمل  للأدوية ", phone: " ٠٧٧٧ ١٢٣ ٤٥٦ ", address: "صنعاء، شارع الزبيري", notes: "  يوصل يوم السبت \n\n  الدفع آجل  " });
  const first = (await listSuppliers(store, owner)).items;
  assert.equal(first.length, 1);
  assert.deepEqual({ ...first[0], version: 0 }, {
    id: supplierId, name: "شركة الأمل للأدوية", phone: "0777 123 456", address: "صنعاء، شارع الزبيري", notes: "يوصل يوم السبت\n\nالدفع آجل", status: "active", version: 0,
  });
  assert.deepEqual(await updateSupplier(store, owner, supplierId, { name: "الأمل", phone: null, notes: "" }), { changed: true });
  assert.deepEqual(await updateSupplier(store, owner, supplierId, { status: "inactive" }), { changed: true });
  assert.deepEqual(await updateSupplier(store, owner, supplierId, { status: "inactive", name: "الأمل" }), { changed: false });
  const [after] = (await listSuppliers(store, owner)).items;
  assert.equal(after?.name, "الأمل");
  assert.equal(after?.phone, null);
  assert.equal(after?.notes, null);
  assert.equal(after?.address, "صنعاء، شارع الزبيري");
  assert.equal(after?.status, "inactive");
  assert.equal(events(), 3);
  const audit = auditText();
  for (const typed of ["الأمل", "0777", "الزبيري", "السبت"]) assert.equal(audit.includes(typed), false, typed);
  assert.deepEqual((await store.verifyAuditChain({ pharmacyId, system: true })).issues, []);
});

test("bad values are refused and nothing is written", async () => {
  const { store, owner, events } = await setup();
  await createSupplier(store, owner, { name: "Vitamins Co" });
  const { supplierId } = await createSupplier(store, owner, { name: "Creams Co" });
  await assert.rejects(createSupplier(store, owner, { name: "vitamins co" }), code("name_taken"));
  await assert.rejects(updateSupplier(store, owner, supplierId, { name: "VITAMINS CO" }), code("name_taken"));
  await assert.rejects(createSupplier(store, owner, { name: "   " }), code("name_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "x".repeat(121) }), code("name_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "a\u0000b" }), code("name_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "A", phone: "call me" }), code("phone_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "A", phone: "12" }), code("phone_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "A", phone: "1".repeat(31) }), code("phone_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "A", address: "x".repeat(201) }), code("address_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "A", notes: "x".repeat(501) }), code("notes_invalid"));
  await assert.rejects(createSupplier(store, owner, { name: "A", notes: "a\u0007b" }), code("notes_invalid"));
  await assert.rejects(updateSupplier(store, owner, supplierId, { status: "deleted" as never }), code("status_invalid"));
  await assert.rejects(updateSupplier(store, owner, "missing", { name: "A" }), code("not_found"));
  assert.equal((await listSuppliers(store, owner)).total, 2);
  assert.equal(events(), 2);
});

test("an edit made on a stale copy is refused and the newer edit stays", async () => {
  const { store, owner } = await setup();
  const { supplierId } = await createSupplier(store, owner, { name: "Old" });
  const seen = (await listSuppliers(store, owner)).items[0]!;
  await updateSupplier(store, owner, supplierId, { name: "Newer", expectedVersion: seen.version });
  await assert.rejects(updateSupplier(store, owner, supplierId, { name: "Stale", expectedVersion: seen.version }), code("conflict"));
  assert.equal((await listSuppliers(store, owner)).items[0]?.name, "Newer");
});

test("search by name words, Arabic spellings and phone digits; filter by status", async () => {
  const { store, owner } = await setup();
  await createSupplier(store, owner, { name: "شركة الأمل للأدوية", phone: "+967 777-123-456" });
  const b = await createSupplier(store, owner, { name: "Alpha Pharma", phone: "01 234 567" });
  await createSupplier(store, owner, { name: "Beta Medical" });
  await updateSupplier(store, owner, b.supplierId, { status: "inactive" });
  const names = async (o: Parameters<typeof listSuppliers>[2]) => (await listSuppliers(store, owner, o)).items.map((s) => s.name);
  assert.deepEqual(await names({ query: "الامل" }), ["شركة الأمل للأدوية"]);
  assert.deepEqual(await names({ query: "شركه ادويه" }), ["شركة الأمل للأدوية"]);
  assert.deepEqual(await names({ query: "777123" }), ["شركة الأمل للأدوية"]);
  assert.deepEqual(await names({ query: "٠١٢٣٤" }), ["Alpha Pharma"]);
  assert.deepEqual(await names({ query: "ALPHA pharma" }), ["Alpha Pharma"]);
  assert.deepEqual(await names({ query: "nothing" }), []);
  assert.deepEqual(await names({ status: "active" }), ["Beta Medical", "شركة الأمل للأدوية"]);
  assert.deepEqual(await names({ status: "inactive" }), ["Alpha Pharma"]);
  assert.equal((await listSuppliers(store, owner, { limit: 1 })).items.length, 1);
  assert.equal((await listSuppliers(store, owner, { limit: 1 })).total, 3);
});

test("a storekeeper reads suppliers but cannot change them; a cashier cannot even read", async () => {
  const { store, owner, userWith, events } = await setup();
  const { supplierId } = await createSupplier(store, owner, { name: "Vitamins Co" });
  const storekeeper = await userWith("storekeeper", "kamal");
  assert.equal((await listSuppliers(store, storekeeper)).total, 1);
  await assert.rejects(createSupplier(store, storekeeper, { name: "Other" }), code("forbidden"));
  await assert.rejects(updateSupplier(store, storekeeper, supplierId, { status: "inactive" }), code("forbidden"));
  const cashier = await userWith("cashier", "sami");
  await assert.rejects(listSuppliers(store, cashier), code("forbidden"));
  await assert.rejects(createSupplier(store, cashier, { name: "Other" }), code("forbidden"));
  const accountant = await userWith("accountant", "huda");
  assert.equal((await createSupplier(store, accountant, { name: "From accountant" })).supplierId.length, 36);
  assert.equal((await listSuppliers(store, owner)).total, 2);
  assert.equal(events(), 2);
});
