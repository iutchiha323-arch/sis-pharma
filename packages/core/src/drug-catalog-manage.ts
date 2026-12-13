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
