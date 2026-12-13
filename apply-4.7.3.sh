#!/usr/bin/env bash
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
[ -f packages/core/src/drug-catalog.ts ] || { echo "ERROR: 4.7.2 not found. Finish and commit 4.7.2 first."; exit 1; }
[ -f packages/db/schema/0005_catalog_columns.sql ] || { echo "ERROR: 0005 not found. Finish 4.7.1 first."; exit 1; }

cat > packages/core/src/drug-catalog-manage.ts <<'EOF'
// Task 4.7.3. Add and edit a medicine catalog entry BY HAND. Reading is task 4.7.2; importing documented data is task 6.7.
// Rules:
//  - the permission `drugs.manage` is checked inside the transaction;
//  - nothing is invented or filled in: only what the person typed is saved, a blank optional field is saved as empty (NULL);
//  - the source of a hand-made entry is always "manual", set here, never taken from the input;
//  - an entry whose source is not "manual" (documented data, task 6.7) keeps its data: only its status can be changed by hand;
//  - an entry is never deleted, only made inactive (and active again);
//  - an edit must quote the version the person saw; if the entry changed since, nothing is saved (`conflict`);
//  - the same barcode, or the same brand + strength + form + pack + maker, is refused instead of silently duplicated;
//  - every change writes a signed audit event with the NAMES of the changed fields only, never their values;
//  - `search_text` is rewritten on every change of a searchable field (same folding as the product search).
import { buildCatalogSearchText, type CatalogSearchFields } from "./drug-catalog.ts";
import { foldForSearch } from "./products.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Writer {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: { where?: Record<string, string>; limit?: number; offset?: number }): Promise<Row[]>;
  require(permission: string): void;
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface DrugCatalogManageStore {
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const MANUAL_SOURCE = "manual";
export const DRUG_FIELD_MAX = {
  brandName: 120, genericName: 120, activeIngredient: 200, strength: 100, dosageForm: 60,
  packageSize: 60, manufacturer: 120, country: 60, classification: 120, barcode: 64,
} as const;

export type DrugField = keyof typeof DRUG_FIELD_MAX;
export type DrugManageErrorCode =
  | "brand_invalid" | "field_invalid" | "barcode_invalid" | "status_invalid" | "version_invalid"
  | "not_found" | "not_manual" | "duplicate" | "barcode_taken" | "conflict" | "forbidden" | "failed";

export class DrugManageError extends Error {
  readonly code: DrugManageErrorCode;
  /** The NAME of the field a refusal is about (never its value), so a form can mark it. */
  readonly field: DrugField | undefined;
  constructor(code: DrugManageErrorCode, field?: DrugField) {
    super(`drug catalog error: ${code}`); // never include typed values
    this.name = "DrugManageError";
    this.code = code;
    this.field = field;
  }
}

export interface NewDrugEntry {
  brandName: string;
  genericName?: string | null | undefined;
  activeIngredient?: string | null | undefined;
  strength?: string | null | undefined;
  dosageForm?: string | null | undefined;
  packageSize?: string | null | undefined;
  manufacturer?: string | null | undefined;
  country?: string | null | undefined;
  barcode?: string | null | undefined;
  classification?: string | null | undefined;
}
/** `undefined` leaves a field as it is; `null` (or blank text) empties it. The brand name can be changed but not emptied. */
export interface DrugChanges {
  brandName?: string | undefined;
  genericName?: string | null | undefined;
  activeIngredient?: string | null | undefined;
  strength?: string | null | undefined;
  dosageForm?: string | null | undefined;
  packageSize?: string | null | undefined;
  manufacturer?: string | null | undefined;
  country?: string | null | undefined;
  barcode?: string | null | undefined;
  classification?: string | null | undefined;
  status?: "active" | "inactive" | undefined;
  /** The `rowVersion` the person saw (from getDrugCatalogEntry). Required. */
  expectedVersion: number;
}

const COLUMN: Record<DrugField, string> = {
  brandName: "brand_name", genericName: "generic_name", activeIngredient: "active_ingredient", strength: "strength",
  dosageForm: "dosage_form", packageSize: "package_size", manufacturer: "manufacturer", country: "country",
  barcode: "barcode", classification: "classification",
};
const FIELDS = Object.keys(COLUMN) as DrugField[];

const fail = (code: DrugManageErrorCode, field?: DrugField): DrugManageError => new DrugManageError(code, field);

function cleanText(value: unknown, field: DrugField, code: DrugManageErrorCode): string {
  if (typeof value !== "string") throw fail(code, field);
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (text === "" || [...text].length > DRUG_FIELD_MAX[field] || /[\p{Cc}\p{Cf}]/u.test(text)) throw fail(code, field);
  return text;
}

/** Arabic digits become ordinary digits; letters, digits, dot, dash, underscore and slash only. */
function cleanBarcode(value: string): string {
  const text = value.normalize("NFKC").replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0)).trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(text) || text.length < 4 || text.length > DRUG_FIELD_MAX.barcode) throw fail("barcode_invalid", "barcode");
  return text;
}

/** Optional text: `undefined` = not given; `null` or blank = empty; anything else is cleaned. */
function cleanOptional(value: unknown, field: DrugField): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw fail(field === "barcode" ? "barcode_invalid" : "field_invalid", field);
  if (value.trim() === "") return null;
  return field === "barcode" ? cleanBarcode(value) : cleanText(value, field, "field_invalid");
}

type Values = Record<DrugField, string | null>;

function identity(v: Values): string {
  return [v.brandName, v.strength, v.dosageForm, v.packageSize, v.manufacturer].map((x) => foldForSearch(x ?? "")).join("|");
}
const searchFields = (v: Values): CatalogSearchFields => ({
  brandName: v.brandName ?? "", genericName: v.genericName, activeIngredient: v.activeIngredient, strength: v.strength,
  dosageForm: v.dosageForm, packageSize: v.packageSize, manufacturer: v.manufacturer, barcode: v.barcode,
});
function valuesOf(row: Row): Values {
  const out = {} as Values;
  for (const f of FIELDS) out[f] = typeof row[COLUMN[f]] === "string" ? String(row[COLUMN[f]]) : null;
  return out;
}

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(store: DrugCatalogManageStore, scope: Scope, action: string, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: DrugManageError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("drugs.manage");
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof DrugManageError) reason = error;
        throw error;
      }
    }, { action, entityType: "medicine_catalog_entry" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "conflict" ? "conflict" : code === "not_found" ? "not_found" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/** Refuses a second entry with the same barcode, or with the same brand + strength + form + pack + maker (inactive ones count too).
 *  The second check reads the whole catalog a page at a time: adding by hand is rare, and a wrong "no duplicate" is worse than a slow one. */
async function checkUnique(tx: Writer, v: Values, exceptId: string | null): Promise<void> {
  if (v.barcode !== null) {
    const same = await tx.list("medicine_catalog_entries", { where: { barcode: v.barcode }, limit: 5 });
    if (same.some((r) => String(r["id"]) !== exceptId)) throw fail("barcode_taken", "barcode");
  }
  const mine = identity(v);
  for (let offset = 0; ; offset += 1000) { // compares the folded text, so ALPHA / Alpha and 5 mg / 5  mg are the same drug
    const page = await tx.list("medicine_catalog_entries", { limit: 1000, offset });
    if (page.some((r) => String(r["id"]) !== exceptId && identity(valuesOf(r)) === mine)) throw fail("duplicate", "brandName");
    if (page.length < 1000) return;
  }
}

export async function createDrugEntry(store: DrugCatalogManageStore, scope: Scope, input: NewDrugEntry): Promise<{ entryId: string }> {
  const v = {} as Values;
  v.brandName = cleanText(input.brandName, "brandName", "brand_invalid");
  for (const f of FIELDS) if (f !== "brandName") v[f] = cleanOptional(input[f], f) ?? null;
  return write(store, scope, "drug_catalog.create", async (tx) => {
    await checkUnique(tx, v, null);
    const values: Row = { source: MANUAL_SOURCE, status: "active", search_text: buildCatalogSearchText(searchFields(v)) };
    for (const f of FIELDS) values[COLUMN[f]] = v[f];
    const entryId = await tx.insert("medicine_catalog_entries", values);
    await tx.audit({ action: "drug_catalog.create", entityType: "medicine_catalog_entry", entityId: entryId });
    return { entryId };
  });
}

/** Saves only what differs. Returns `changed: false` (and writes nothing) if nothing differed. */
export async function updateDrugEntry(store: DrugCatalogManageStore, scope: Scope, entryId: string, changes: DrugChanges): Promise<{ changed: boolean }> {
  if (!Number.isSafeInteger(changes.expectedVersion) || changes.expectedVersion < 1) throw fail("version_invalid");
  if (changes.status !== undefined && changes.status !== "active" && changes.status !== "inactive") throw fail("status_invalid");
  const given: Partial<Record<DrugField, string | null>> = {};
  for (const f of FIELDS) {
    const value = f === "brandName" && changes.brandName !== undefined
      ? cleanText(changes.brandName, "brandName", "brand_invalid")
      : f === "brandName" ? undefined : cleanOptional(changes[f], f);
    if (value !== undefined) given[f] = value;
  }
  const expected = changes.expectedVersion;
  return write(store, scope, "drug_catalog.update", async (tx) => {
    const current = typeof entryId === "string" ? await tx.get("medicine_catalog_entries", entryId) : undefined;
    if (current === undefined) throw fail("not_found");
    const before = valuesOf(current);
    const dataPatch: Row = {};
    const after: Values = { ...before };
    for (const f of FIELDS) {
      const value = given[f];
      if (value !== undefined && value !== before[f]) { dataPatch[COLUMN[f]] = value; after[f] = value; }
    }
    const patch: Row = { ...dataPatch };
    const dataFields = Object.keys(dataPatch);
    if (dataFields.length > 0 && current["source"] !== MANUAL_SOURCE) throw fail("not_manual");
    if (changes.status !== undefined && changes.status !== current["status"]) patch["status"] = changes.status;
    if (Object.keys(patch).length === 0) return { changed: false };
    if (dataFields.length > 0) {
      await checkUnique(tx, after, entryId);
      patch["search_text"] = buildCatalogSearchText(searchFields(after));
    }
    await tx.update("medicine_catalog_entries", entryId, patch, expected);
    const names = [...dataFields, ...(patch["status"] !== undefined ? ["status"] : [])];
    await tx.audit({ action: "drug_catalog.update", entityType: "medicine_catalog_entry", entityId: entryId, metadata: { fields: names.join(",") } });
    return { changed: true };
  });
}

/** Makes an entry inactive or active again (the only way to "remove" one). Allowed for every entry, whatever its source. */
export function setDrugEntryStatus(
  store: DrugCatalogManageStore, scope: Scope, entryId: string, status: "active" | "inactive", expectedVersion: number,
): Promise<{ changed: boolean }> {
  return updateDrugEntry(store, scope, entryId, { status, expectedVersion });
}
EOF

grep -q 'drug-catalog-manage.ts' packages/core/src/index.ts || echo 'export * from "./drug-catalog-manage.ts";' >> packages/core/src/index.ts

cat > packages/db/test/drug-catalog-manage.test.ts <<'EOF'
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
EOF

echo "== 1/3 new tests"
( cd packages/db && timeout 150 node --experimental-strip-types --test test/drug-catalog-manage.test.ts > /tmp/drug-manage-test.log 2>&1; echo "exit: $?" ; grep -E "(tests|pass|fail|todo) [0-9]+" /tmp/drug-manage-test.log | tail -n 5 ) || true
echo "== 2/3 all @sis/db tests"
( cd packages/db && timeout 280 node --experimental-strip-types --test test/*.test.mjs test/*.test.ts > /tmp/db-test.log 2>&1; echo "exit: $?"; grep -E "(tests|pass|fail|todo) [0-9]+" /tmp/db-test.log | tail -n 5 ) || true
echo "== 3/3 typecheck"
if [ -d node_modules ]; then timeout 250 pnpm --filter @sis/core typecheck && echo "typecheck OK" || echo "typecheck FAILED"; else echo "SKIPPED: run pnpm install, then pnpm typecheck"; fi
echo
echo "DONE 4.7.3. Success = exit: 0 twice, fail 0 twice, typecheck OK. Then save with:"
echo '  git add -A && git commit -m "4.7.3: add and edit a medicine catalog entry by hand (core)"'
