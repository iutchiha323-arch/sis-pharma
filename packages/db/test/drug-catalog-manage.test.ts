// Task 4.7.3. Real storage (in memory), real migrations, real permission checks and the real signed audit log.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG, ROLE_NAMES } from "../../core/src/permissions.ts";
import { buildCatalogSearchText, getDrugCatalogEntry, searchDrugCatalog } from "../../core/src/drug-catalog.ts";
import { createDrugEntry, setDrugEntryStatus, updateDrugEntry, DrugManageError, type NewDrugEntry } from "../../core/src/drug-catalog-manage.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const is = (code: string, field?: string) => (e: unknown) =>
  e instanceof DrugManageError && e.code === code && (field === undefined || e.field === field);
const NOBODY = "00000000-0000-7000-8000-000000000000";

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
  const userWithRole = (username: string, role: string) => store.transaction({ pharmacyId, system: true }, async (tx) => {
    const id = await tx.insert("users", { username, display_name: username, password_hash: HASH });
    const r = (await tx.list("roles", { where: { name: role } }))[0]!;
    await tx.insert("user_roles", { user_id: id, role_id: String(r["id"]) });
    return { pharmacyId, userId: id };
  });
  const rows = () => JSON.stringify(db.prepare("SELECT * FROM medicine_catalog_entries ORDER BY id").all());
  const count = () => Number((db.prepare("SELECT count(*) AS c FROM medicine_catalog_entries").get() as { c: number }).c);
  const audits = (like = "drug_catalog.%") =>
    db.prepare("SELECT action, entity_type, entity_id, metadata, outcome FROM audit_events WHERE action LIKE ? ORDER BY seq").all(like) as
      { action: string; entity_type: string; entity_id: string; metadata: string | null; outcome: string }[];
  const raw = (id: string) => db.prepare("SELECT * FROM medicine_catalog_entries WHERE id = ?").get(id) as Record<string, string | number | null>;
  const documented = (brand: string) => store.transaction(owner, (tx) => tx.insert("medicine_catalog_entries", { brand_name: brand, source: "who-list", strength: "5 mg" }));
  return { db, store, owner, pharmacyId, userWithRole, rows, count, audits, raw, documented };
}

test("a minimal entry: only the brand name, source manual, active, version 1, everything else empty", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "  بنادول   إكسترا " });
  const e = await getDrugCatalogEntry(s.store, s.owner, entryId);
  assert.deepEqual({ ...e, createdAt: 0, updatedAt: 0 }, {
    id: entryId, brandName: "بنادول إكسترا", genericName: null, activeIngredient: null, strength: null, dosageForm: null,
    packageSize: null, manufacturer: null, barcode: null, source: "manual", status: "active", country: null,
    classification: null, sourceUpdatedAt: null, rowVersion: 1, createdAt: 0, updatedAt: 0,
  });
  assert.equal(s.raw(entryId)["search_text"], "بنادول اكسترا");
  const log = s.audits();
  assert.equal(log.length, 1);
  assert.deepEqual([log[0]!.action, log[0]!.entity_type, log[0]!.entity_id, log[0]!.metadata, log[0]!.outcome],
    ["drug_catalog.create", "medicine_catalog_entry", entryId, null, "success"]);
});

test("a full entry is cleaned, blanks become empty, and the search finds it by every field", async () => {
  const s = await setup();
  const input: NewDrugEntry = {
    brandName: "Panadol", genericName: " Paracetamol ", activeIngredient: "   ", strength: "500  mg", dosageForm: "tablet",
    packageSize: "20", manufacturer: "GSK", country: "UK", barcode: " ٦٢٩١٠٠١ ", classification: null,
  };
  const { entryId } = await createDrugEntry(s.store, s.owner, input);
  const e = await getDrugCatalogEntry(s.store, s.owner, entryId);
  assert.deepEqual([e.genericName, e.activeIngredient, e.strength, e.barcode, e.classification, e.country], ["Paracetamol", null, "500 mg", "6291001", null, "UK"]);
  assert.equal(s.raw(entryId)["search_text"], buildCatalogSearchText({ ...input, genericName: "Paracetamol", strength: "500 mg", barcode: "6291001" }));
  for (const q of ["panadol", "paracetamol 500", "6291001", "gsk", "tablet"]) assert.equal((await searchDrugCatalog(s.store, s.owner, { query: q })).total, 1, q);
});

test("the caller cannot choose the source, the status or the version", async () => {
  const s = await setup();
  const sneaky = { brandName: "Sneaky", source: "official-list", status: "inactive", row_version: 9, id: "x".repeat(36), search_text: "zzz" } as unknown as NewDrugEntry;
  const { entryId } = await createDrugEntry(s.store, s.owner, sneaky);
  const e = await getDrugCatalogEntry(s.store, s.owner, entryId);
  assert.deepEqual([e.source, e.status, e.rowVersion, e.id === "x".repeat(36)], ["manual", "active", 1, false]);
  assert.equal(s.raw(entryId)["search_text"], "sneaky");
});

test("bad input is refused before anything is written, and names the field, never its value", async () => {
  const s = await setup();
  const long = (n: number) => "ا".repeat(n);
  const cases: [Record<string, unknown>, string, string][] = [
    [{}, "brand_invalid", "brandName"], [{ brandName: "   " }, "brand_invalid", "brandName"], [{ brandName: 5 }, "brand_invalid", "brandName"],
    [{ brandName: long(121) }, "brand_invalid", "brandName"], [{ brandName: "a\u0000b" }, "brand_invalid", "brandName"],
    [{ brandName: "ok", genericName: long(121) }, "field_invalid", "genericName"], [{ brandName: "ok", strength: 12 }, "field_invalid", "strength"],
    [{ brandName: "ok", country: "a\u202Eb" }, "field_invalid", "country"],
    [{ brandName: "ok", barcode: "12" }, "barcode_invalid", "barcode"], [{ brandName: "ok", barcode: "12 34 56" }, "barcode_invalid", "barcode"],
    [{ brandName: "ok", barcode: "12;DROP" }, "barcode_invalid", "barcode"], [{ brandName: "ok", barcode: 123456 }, "barcode_invalid", "barcode"],
  ];
  for (const [input, code, field] of cases) await assert.rejects(createDrugEntry(s.store, s.owner, input as never), is(code, field));
  assert.equal(s.count(), 0);
  assert.equal(s.audits().length, 0);
  await assert.rejects(createDrugEntry(s.store, s.owner, { brandName: "SeCrEt-VaLuE", barcode: "bad bar" }),
    (e: unknown) => !String((e as Error).message).includes("SeCrEt"));
  assert.equal((await createDrugEntry(s.store, s.owner, { brandName: long(120), genericName: long(120), activeIngredient: long(200), barcode: "A".repeat(64) })).entryId.length, 36);
});

test("only people with drugs.manage can add or edit; reading rights are not enough", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Guarded" });
  const before = s.rows();
  const nobody = { pharmacyId: s.pharmacyId, userId: NOBODY };
  const people = [nobody];
  for (const role of [ROLE_NAMES.cashier, ROLE_NAMES.pharmacist, ROLE_NAMES.storekeeper, ROLE_NAMES.accountant]) people.push(await s.userWithRole(`u-${role}`, role));
  for (const who of people) {
    await assert.rejects(createDrugEntry(s.store, who, { brandName: "Intruder" }), is("forbidden"));
    await assert.rejects(updateDrugEntry(s.store, who, entryId, { brandName: "Hacked", expectedVersion: 1 }), is("forbidden"));
    await assert.rejects(setDrugEntryStatus(s.store, who, entryId, "inactive", 1), is("forbidden"));
  }
  assert.equal(s.rows(), before);
  const boss = await s.userWithRole("boss", ROLE_NAMES.manager);
  assert.equal((await createDrugEntry(s.store, boss, { brandName: "By manager" })).entryId.length, 36);
});

test("an edit saves only what differs, bumps the version, rewrites search_text and audits field NAMES only", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Old Brand", strength: "5 mg", barcode: "1234567" });
  assert.deepEqual(await updateDrugEntry(s.store, s.owner, entryId, { brandName: "New Brand", strength: "5 mg", genericName: "  Gen  ", barcode: null, expectedVersion: 1 }), { changed: true });
  const e = await getDrugCatalogEntry(s.store, s.owner, entryId);
  assert.deepEqual([e.brandName, e.genericName, e.strength, e.barcode, e.rowVersion, e.source], ["New Brand", "Gen", "5 mg", null, 2, "manual"]);
  assert.equal(s.raw(entryId)["search_text"], "new brand gen 5 mg");
  assert.deepEqual(await brandsFor(s, "old"), []);
  assert.deepEqual(await brandsFor(s, "gen"), ["New Brand"]);
  const log = s.audits().filter((a) => a.action === "drug_catalog.update");
  assert.equal(log.length, 1);
  assert.equal(log[0]!.entity_id, entryId);
  assert.deepEqual(JSON.parse(log[0]!.metadata!), { fields: "brand_name,generic_name,barcode" });
  assert.ok(!JSON.stringify(s.audits()).match(/New Brand|Old Brand|Gen\b|1234567/));
});
const brandsFor = async (s: Awaited<ReturnType<typeof setup>>, q: string) =>
  (await searchDrugCatalog(s.store, s.owner, { query: q, status: "all" })).items.map((i) => i.brandName);

test("an edit that changes nothing writes nothing: no version, no audit event, no timestamp", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Same", strength: "5 mg" });
  const before = s.rows();
  const audits = s.audits().length;
  assert.deepEqual(await updateDrugEntry(s.store, s.owner, entryId, { brandName: " Same ", strength: "5  mg", genericName: "", expectedVersion: 1 }), { changed: false });
  assert.deepEqual(await updateDrugEntry(s.store, s.owner, entryId, { status: "active", expectedVersion: 1 }), { changed: false });
  assert.equal(s.rows(), before);
  assert.equal(s.audits().length, audits);
});

test("an edit on a stale copy is refused, and the version is required", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Race" });
  await updateDrugEntry(s.store, s.owner, entryId, { strength: "10 mg", expectedVersion: 1 });
  const before = s.rows();
  await assert.rejects(updateDrugEntry(s.store, s.owner, entryId, { strength: "20 mg", expectedVersion: 1 }), is("conflict"));
  await assert.rejects(setDrugEntryStatus(s.store, s.owner, entryId, "inactive", 1), is("conflict"));
  assert.equal(s.rows(), before);
  for (const v of [0, -1, 1.5, Number.NaN, undefined, "2"]) {
    await assert.rejects(updateDrugEntry(s.store, s.owner, entryId, { strength: "30 mg", expectedVersion: v as never }), is("version_invalid"));
  }
  assert.deepEqual(await updateDrugEntry(s.store, s.owner, entryId, { strength: "30 mg", expectedVersion: 2 }), { changed: true });
});

test("unknown entries, bad fields and bad status are refused", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Real" });
  await assert.rejects(updateDrugEntry(s.store, s.owner, NOBODY, { strength: "1 mg", expectedVersion: 1 }), is("not_found"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, "short", { strength: "1 mg", expectedVersion: 1 }), is("not_found"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, entryId, { brandName: "  ", expectedVersion: 1 }), is("brand_invalid", "brandName"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, entryId, { barcode: "no", expectedVersion: 1 }), is("barcode_invalid", "barcode"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, entryId, { strength: "x".repeat(101), expectedVersion: 1 }), is("field_invalid", "strength"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, entryId, { status: "deleted" as never, expectedVersion: 1 }), is("status_invalid"));
  assert.equal((await getDrugCatalogEntry(s.store, s.owner, entryId)).rowVersion, 1);
});

test("an entry from a documented source keeps its data; only its status can be changed by hand", async () => {
  const s = await setup();
  const id = await s.documented("Documented");
  const before = s.raw(id);
  await assert.rejects(updateDrugEntry(s.store, s.owner, id, { strength: "99 mg", expectedVersion: 1 }), is("not_manual"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, id, { brandName: "Renamed", status: "inactive", expectedVersion: 1 }), is("not_manual"));
  assert.deepEqual(s.raw(id), before);
  assert.deepEqual(await setDrugEntryStatus(s.store, s.owner, id, "inactive", 1), { changed: true });
  const e = await getDrugCatalogEntry(s.store, s.owner, id);
  assert.deepEqual([e.status, e.source, e.strength, e.brandName, e.rowVersion], ["inactive", "who-list", "5 mg", "Documented", 2]);
  assert.deepEqual(JSON.parse(s.audits().at(-1)!.metadata!), { fields: "status" });
});

test("an entry is deactivated and reactivated, never deleted; inactive ones leave the default search", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Toggle" });
  await setDrugEntryStatus(s.store, s.owner, entryId, "inactive", 1);
  assert.equal((await searchDrugCatalog(s.store, s.owner)).total, 0);
  assert.equal((await searchDrugCatalog(s.store, s.owner, { status: "inactive" })).total, 1);
  await setDrugEntryStatus(s.store, s.owner, entryId, "active", 2);
  assert.equal((await searchDrugCatalog(s.store, s.owner)).total, 1);
  assert.equal((await getDrugCatalogEntry(s.store, s.owner, entryId)).rowVersion, 3);
  assert.equal(s.count(), 1);
});

test("the same barcode or the same drug twice is refused, on add and on edit, inactive entries included", async () => {
  const s = await setup();
  const a = await createDrugEntry(s.store, s.owner, { brandName: "Alpha", strength: "5 mg", dosageForm: "tablet", barcode: "1111111" });
  const b = await createDrugEntry(s.store, s.owner, { brandName: "Beta", barcode: "2222222" });
  await assert.rejects(createDrugEntry(s.store, s.owner, { brandName: "Other", barcode: "1111111" }), is("barcode_taken", "barcode"));
  await assert.rejects(createDrugEntry(s.store, s.owner, { brandName: "ALPHA", strength: "5  mg", dosageForm: "Tablet" }), is("duplicate", "brandName"));
  assert.ok((await createDrugEntry(s.store, s.owner, { brandName: "Alpha", strength: "10 mg", dosageForm: "tablet" })).entryId); // another strength is another drug
  await assert.rejects(updateDrugEntry(s.store, s.owner, b.entryId, { barcode: "1111111", expectedVersion: 1 }), is("barcode_taken", "barcode"));
  await assert.rejects(updateDrugEntry(s.store, s.owner, b.entryId, { brandName: "Alpha", strength: "5 mg", dosageForm: "tablet", expectedVersion: 1 }), is("duplicate"));
  await setDrugEntryStatus(s.store, s.owner, a.entryId, "inactive", 1);
  await assert.rejects(createDrugEntry(s.store, s.owner, { brandName: "Gamma", barcode: "1111111" }), is("barcode_taken"));
  // an entry never collides with itself
  assert.deepEqual(await updateDrugEntry(s.store, s.owner, b.entryId, { barcode: "2222222", strength: "1 mg", expectedVersion: 1 }), { changed: true });
  assert.equal(s.count(), 3);
});

test("no hand-made entry can be deleted by this module or by the database", async () => {
  const s = await setup();
  const { entryId } = await createDrugEntry(s.store, s.owner, { brandName: "Forever" });
  assert.throws(() => s.db.prepare("DELETE FROM medicine_catalog_entries WHERE id = ?").run(entryId), /no_physical_delete/);
  assert.equal(s.count(), 1);
});
