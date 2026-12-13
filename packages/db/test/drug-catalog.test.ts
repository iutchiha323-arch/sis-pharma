// Task 4.7.2. Real storage (in memory), real migrations and real permission checks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG, ROLE_NAMES } from "../../core/src/permissions.ts";
import {
  buildCatalogSearchText, getDrugCatalogEntry, searchDrugCatalog, DrugCatalogError,
} from "../../core/src/drug-catalog.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const code = (e: unknown) => (e as { code?: string }).code;
const is = (c: string) => (e: unknown) => e instanceof DrugCatalogError && code(e) === c;

type Entry = {
  brand_name: string; source?: string; generic_name?: string; active_ingredient?: string; strength?: string; dosage_form?: string;
  package_size?: string; manufacturer?: string; country?: string; barcode?: string; classification?: string; search_text?: string;
  status?: string; source_updated_at?: number;
};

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
  const add = (e: Entry) => store.transaction(owner, (tx) => tx.insert("medicine_catalog_entries", { source: "manual", ...e }));
  const addMany = (entries: Entry[]) => store.transaction(owner, async (tx) => {
    for (const e of entries) await tx.insert("medicine_catalog_entries", { source: "manual", ...e });
  });
  const userWithRole = (username: string, role: string) => store.transaction({ pharmacyId, system: true }, async (tx) => {
    const id = await tx.insert("users", { username, display_name: username, password_hash: HASH });
    const r = (await tx.list("roles", { where: { name: role } }))[0]!;
    await tx.insert("user_roles", { user_id: id, role_id: String(r["id"]) });
    return { pharmacyId, userId: id };
  });
  const count = (table: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${table}`).get() as { c: number }).c);
  return { db, store, owner, pharmacyId, add, addMany, userWithRole, count };
}
const brands = async (store: Awaited<ReturnType<typeof setup>>["store"], owner: { pharmacyId: string; userId: string }, query: string, extra = {}) =>
  (await searchDrugCatalog(store, owner, { query, ...extra })).items.map((i) => i.brandName);

test("an empty catalog gives an empty page, and nothing is invented", async () => {
  const { store, owner } = await setup();
  assert.deepEqual(await searchDrugCatalog(store, owner), { items: [], total: 0 });
  assert.deepEqual(await searchDrugCatalog(store, owner, { query: "اي شيء" }), { items: [], total: 0 });
});

test("search by brand, generic, ingredient, maker, strength, spelling variants and barcode", async () => {
  const { store, owner, add } = await setup();
  await add({ brand_name: "بنادول", generic_name: "باراسيتامول", active_ingredient: "Paracetamol", strength: "500 mg", manufacturer: "شركة الحياة", barcode: "6291001" });
  await add({ brand_name: "Amoxil", generic_name: "Amoxicillin", strength: "250 mg", dosage_form: "كبسولة" });
  assert.equal((await searchDrugCatalog(store, owner)).total, 2);
  assert.deepEqual(await brands(store, owner, "بنادول"), ["بنادول"]);
  assert.deepEqual(await brands(store, owner, "باراسيتامول 500"), ["بنادول"]);
  assert.deepEqual(await brands(store, owner, "PARACETAMOL"), ["بنادول"]);
  assert.deepEqual(await brands(store, owner, "الحيات"), []);
  assert.deepEqual(await brands(store, owner, "شركه الحياه"), ["بنادول"]); // ة / ه
  assert.deepEqual(await brands(store, owner, "٦٢٩١"), ["بنادول"]);     // Arabic digits in a barcode
  assert.deepEqual(await brands(store, owner, "amox 250"), ["Amoxil"]);
  assert.deepEqual(await brands(store, owner, "كبسوله"), ["Amoxil"]);
  assert.deepEqual(await brands(store, owner, "zzz"), []);
  assert.deepEqual(await brands(store, owner, "%"), []);
  assert.deepEqual(await brands(store, owner, "   "), ["Amoxil", "بنادول"]);
});

test("inactive entries are hidden by default, shown on request, and always reachable by id", async () => {
  const { store, owner, add } = await setup();
  await add({ brand_name: "A active" });
  const off = await add({ brand_name: "B inactive", status: "inactive" });
  assert.deepEqual(await brands(store, owner, ""), ["A active"]);
  assert.deepEqual(await brands(store, owner, "", { status: "inactive" }), ["B inactive"]);
  assert.deepEqual(await brands(store, owner, "", { status: "all" }), ["A active", "B inactive"]);
  assert.equal((await searchDrugCatalog(store, owner, { status: "all" })).total, 2);
  assert.equal((await getDrugCatalogEntry(store, owner, off)).status, "inactive");
});

test("the search reads the fields, so an empty or old search_text does not hide an entry", async () => {
  const { store, owner, add } = await setup();
  await add({ brand_name: "Brandx", generic_name: "Genericx", search_text: "" });
  await add({ brand_name: "Other", search_text: "completely different old text" });
  assert.deepEqual(await brands(store, owner, "genericx"), ["Brandx"]);
  assert.deepEqual(await brands(store, owner, "old text"), ["Other"]); // the stored text is searched too
});

test("pages: ordered by brand name, limit and offset, total counts every match, past one storage page", async () => {
  const { store, owner, addMany } = await setup();
  await addMany(Array.from({ length: 1005 }, (_, i) => ({ brand_name: `item ${String(i).padStart(4, "0")}` })));
  const first = await searchDrugCatalog(store, owner, { query: "item", limit: 50 });
  assert.equal(first.total, 1005);
  assert.equal(first.items.length, 50);
  assert.equal(first.items[0]!.brandName, "item 0000");
  const last = await searchDrugCatalog(store, owner, { query: "item", limit: 50, offset: 1000 });
  assert.deepEqual(last.items.map((i) => i.brandName), ["item 1000", "item 1001", "item 1002", "item 1003", "item 1004"]);
  assert.equal((await searchDrugCatalog(store, owner, { query: "1004" })).total, 1);
  assert.equal((await searchDrugCatalog(store, owner, { offset: 5000 })).items.length, 0);
});

test("details return every field, with nulls where the entry holds nothing", async () => {
  const { store, owner, add } = await setup();
  const full = await add({
    brand_name: "Full", generic_name: "G", active_ingredient: "I", strength: "5 mg", dosage_form: "tablet", package_size: "20",
    manufacturer: "M", country: "YE", barcode: "123", classification: "C", source: "manual", source_updated_at: 1700000000,
  });
  const bare = await add({ brand_name: "Bare" });
  const a = await getDrugCatalogEntry(store, owner, full);
  assert.deepEqual({ ...a, createdAt: 0, updatedAt: 0 }, {
    id: full, brandName: "Full", genericName: "G", activeIngredient: "I", strength: "5 mg", dosageForm: "tablet", packageSize: "20",
    manufacturer: "M", barcode: "123", source: "manual", status: "active", country: "YE", classification: "C",
    sourceUpdatedAt: 1700000000, rowVersion: 1, createdAt: 0, updatedAt: 0,
  });
  assert.ok(a.createdAt > 0 && a.updatedAt >= a.createdAt);
  const b = await getDrugCatalogEntry(store, owner, bare);
  assert.deepEqual([b.genericName, b.activeIngredient, b.strength, b.country, b.classification, b.sourceUpdatedAt, b.barcode],
    [null, null, null, null, null, null, null]);
  await assert.rejects(getDrugCatalogEntry(store, owner, "00000000-0000-7000-8000-000000000000"), is("not_found"));
  await assert.rejects(getDrugCatalogEntry(store, owner, "short"), is("invalid"));
  await assert.rejects(getDrugCatalogEntry(store, owner, 5 as unknown as string), is("invalid"));
});

test("permissions: nobody and people without a role are refused; roles that may see medicines can read", async () => {
  const { store, owner, pharmacyId, add, userWithRole } = await setup();
  const id = await add({ brand_name: "Secret-ish" });
  for (const who of [{ pharmacyId, userId: "nobody" }, { pharmacyId, userId: "" }]) {
    await assert.rejects(searchDrugCatalog(store, who), is("forbidden"));
    await assert.rejects(getDrugCatalogEntry(store, who, id), is("forbidden"));
  }
  const cashier = await userWithRole("cash", ROLE_NAMES.cashier);
  const accountant = await userWithRole("acc", ROLE_NAMES.accountant); // has products.view, not drugs.view: the policy accepts either
  for (const who of [cashier, accountant, owner]) {
    assert.equal((await searchDrugCatalog(store, who)).total, 1);
    assert.equal((await getDrugCatalogEntry(store, who, id)).brandName, "Secret-ish");
  }
});

test("bad arguments are refused with `invalid`, and no error carries the search text or the id", async () => {
  const { store, owner, add } = await setup();
  await add({ brand_name: "X" });
  const bad: Record<string, unknown>[] = [
    { limit: 0 }, { limit: 201 }, { limit: 1.5 }, { limit: Number.NaN }, { offset: -1 }, { offset: 0.5 },
    { status: "deleted" }, { query: 42 },
  ];
  for (const o of bad) await assert.rejects(searchDrugCatalog(store, owner, o as never), is("invalid"));
  assert.equal((await searchDrugCatalog(store, owner, { limit: 200 })).total, 1);
  const secret = "SeCrEt-QuErY";
  const denied = { pharmacyId: owner.pharmacyId, userId: "nobody" };
  await assert.rejects(searchDrugCatalog(store, denied, { query: secret }), (e: unknown) => !String((e as Error).message).includes(secret));
  await assert.rejects(getDrugCatalogEntry(store, denied, secret.padEnd(36, "x")), (e: unknown) => !String((e as Error).message).includes(secret));
  await assert.rejects(getDrugCatalogEntry(store, owner, secret.padEnd(36, "x")), (e: unknown) => !String((e as Error).message).includes(secret));
});

test("reading changes nothing: no catalog row, no audit event, no version", async () => {
  const { db, store, owner, add, count } = await setup();
  const id = await add({ brand_name: "Stay" });
  const snapshot = () => JSON.stringify(db.prepare("SELECT * FROM medicine_catalog_entries ORDER BY id").all());
  const before = snapshot();
  const audits = count("audit_events");
  await searchDrugCatalog(store, owner, { query: "stay", status: "all" });
  await getDrugCatalogEntry(store, owner, id);
  assert.equal(snapshot(), before);
  assert.equal(count("audit_events"), audits);
});

test("buildCatalogSearchText folds the searchable fields and skips empty ones", () => {
  assert.equal(buildCatalogSearchText({ brandName: "  بنادول ", genericName: "أباراسيتامول", strength: "500 MG", barcode: "٦٢٩١", manufacturer: "  " }),
    "بنادول اباراسيتامول 500 mg 6291");
  assert.equal(buildCatalogSearchText({ brandName: "X", genericName: null, activeIngredient: undefined }), "x");
});
