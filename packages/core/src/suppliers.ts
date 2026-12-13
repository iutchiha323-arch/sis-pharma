// Task 4.8. Suppliers: list, search, add, edit, deactivate. A supplier is never deleted (purchase invoices will point at it in 4.14).
// Nothing here touches purchases, balances or accounts (4.14, 5.9). The permission `suppliers.manage` is checked inside the same
// transaction as the write, and the storage layer checks `suppliers.view` on every read. Edits made on a stale copy are refused
// (`conflict`). Every change writes a signed audit event with the NAMES of the changed fields only, never the typed values.
import { foldForSearch } from "./products.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  list(table: string, options?: { orderBy?: readonly { column: string }[]; limit?: number; offset?: number }): Promise<Row[]>;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface SupplierStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const SUPPLIER_NAME_MAX = 120;
export const SUPPLIER_PHONE_MAX = 30;
export const SUPPLIER_ADDRESS_MAX = 200;
export const SUPPLIER_NOTES_MAX = 500;

export type SupplierStatus = "active" | "inactive";
export type SupplierFilter = SupplierStatus | "all";
export type SupplierErrorCode =
  | "name_invalid" | "name_taken" | "phone_invalid" | "address_invalid" | "notes_invalid" | "status_invalid"
  | "not_found" | "conflict" | "forbidden" | "failed";

export class SupplierError extends Error {
  readonly code: SupplierErrorCode;
  constructor(code: SupplierErrorCode) {
    super(`supplier error: ${code}`); // never include typed values
    this.name = "SupplierError";
    this.code = code;
  }
}

export interface Supplier {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: SupplierStatus;
  /** The `version` the person saw; give it back as `expectedVersion` when saving. */
  version: number;
}
export interface SupplierPage { items: Supplier[]; total: number }

export interface NewSupplier {
  name: string;
  phone?: string | null | undefined;
  address?: string | null | undefined;
  notes?: string | null | undefined;
}
export interface SupplierChanges {
  name?: string | undefined;
  /** `null` (or empty text) clears the field; left out: not touched. */
  phone?: string | null | undefined;
  address?: string | null | undefined;
  notes?: string | null | undefined;
  status?: SupplierStatus | undefined;
  expectedVersion?: number | undefined;
}

const fail = (code: SupplierErrorCode): SupplierError => new SupplierError(code);

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw fail("name_invalid");
  const name = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const length = [...name].length;
  if (length < 1 || length > SUPPLIER_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(name)) throw fail("name_invalid");
  return name;
}

/** Arabic-Indic and Persian digits become 0-9 (a phone is kept in Latin digits). */
const latinDigits = (text: string): string => text
  .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
  .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

function cleanPhone(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw fail("phone_invalid");
  const phone = latinDigits(value.normalize("NFKC")).replace(/\s+/gu, " ").trim();
  if (phone === "") return null;
  const digits = phone.replace(/\D/gu, "").length;
  if (phone.length > SUPPLIER_PHONE_MAX || digits < 3 || digits > 20 || !/^\+?[0-9][0-9 ()\-.]*$/u.test(phone)) throw fail("phone_invalid");
  return phone;
}

function cleanAddress(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw fail("address_invalid");
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (text === "") return null;
  if ([...text].length > SUPPLIER_ADDRESS_MAX || /[\p{Cc}\p{Cf}]/u.test(text)) throw fail("address_invalid");
  return text;
}

/** Notes may have several lines; each line is cleaned, empty lines at the ends are dropped. */
function cleanNotes(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw fail("notes_invalid");
  const text = value.normalize("NFC").replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n").trim();
  if (text === "") return null;
  if ([...text].length > SUPPLIER_NOTES_MAX || /[\p{Cc}\p{Cf}]/u.test(text.replace(/\n/g, ""))) throw fail("notes_invalid");
  return text;
}

const toSupplier = (r: Row): Supplier => ({
  id: String(r["id"]),
  name: String(r["name"]),
  phone: r["phone"] === null ? null : String(r["phone"]),
  address: r["address"] === null ? null : String(r["address"]),
  notes: r["notes"] === null ? null : String(r["notes"]),
  status: r["status"] === "inactive" ? "inactive" : "active",
  version: Number(r["row_version"]),
});

const PAGE = 1000;
/** Reads every supplier, a page at a time: the storage layer returns at most 1000 per call. */
async function everything(reader: Reader): Promise<Supplier[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list("suppliers", { orderBy: [{ column: "name" }], limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows.map(toSupplier);
  }
}

/** The same name in another letter case is the same supplier (the database alone compares exact text). */
const taken = (list: readonly Supplier[], name: string, except?: string): boolean =>
  list.some((s) => s.id !== except && s.name.toLowerCase() === name.toLowerCase());

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(store: SupplierStore, scope: Scope, action: string, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: SupplierError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("suppliers.manage");
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof SupplierError) reason = error;
        throw error;
      }
    }, { action, entityType: "supplier" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "conflict" ? "conflict" : code === "not_found" ? "not_found" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/**
 * Suppliers by name. Every word of the search must appear in the name or the phone (digits only also match a phone written
 * with spaces or dashes). Letter case, Arabic marks and the usual spellings do not matter. `total` counts all matches;
 * `items` holds the first `limit` of them. `status` defaults to every supplier.
 */
export async function listSuppliers(
  store: SupplierStore, scope: Scope, options: { query?: string; status?: SupplierFilter; limit?: number } = {},
): Promise<SupplierPage> {
  const text = foldForSearch(options.query ?? "");
  const words = text === "" ? [] : text.split(" ");
  const status = options.status ?? "all";
  const limit = options.limit ?? 200;
  try {
    const list = await store.read(scope, everything);
    const found = list.filter((s) => {
      if (status !== "all" && s.status !== status) return false;
      if (words.length === 0) return true;
      const phone = s.phone ?? "";
      const haystack = `${foldForSearch(s.name)} ${foldForSearch(phone)} ${phone.replace(/\D/gu, "")}`;
      return words.every((w) => haystack.includes(w));
    });
    return { total: found.length, items: found.slice(0, limit) };
  } catch (error) {
    throw fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}

export async function createSupplier(store: SupplierStore, scope: Scope, input: NewSupplier): Promise<{ supplierId: string }> {
  const name = cleanName(input.name);
  const phone = cleanPhone(input.phone ?? null);
  const address = cleanAddress(input.address ?? null);
  const notes = cleanNotes(input.notes ?? null);
  return write(store, scope, "supplier.create", async (tx) => {
    if (taken(await everything(tx), name)) throw fail("name_taken");
    const supplierId = await tx.insert("suppliers", { name, phone, address, notes, status: "active" });
    await tx.audit({ action: "supplier.create", entityType: "supplier", entityId: supplierId });
    return { supplierId };
  });
}

/** Saves only what differs. Returns `changed: false` if nothing differed. */
export async function updateSupplier(store: SupplierStore, scope: Scope, supplierId: string, changes: SupplierChanges): Promise<{ changed: boolean }> {
  const name = changes.name === undefined ? undefined : cleanName(changes.name);
  const phone = changes.phone === undefined ? undefined : cleanPhone(changes.phone);
  const address = changes.address === undefined ? undefined : cleanAddress(changes.address);
  const notes = changes.notes === undefined ? undefined : cleanNotes(changes.notes);
  if (changes.status !== undefined && changes.status !== "active" && changes.status !== "inactive") throw fail("status_invalid");
  if (changes.expectedVersion !== undefined && !Number.isSafeInteger(changes.expectedVersion)) throw fail("conflict");
  return write(store, scope, "supplier.update", async (tx) => {
    const list = await everything(tx);
    const current = list.find((s) => s.id === supplierId);
    if (current === undefined) throw fail("not_found");
    const patch: Row = {};
    if (name !== undefined && name !== current.name) {
      if (taken(list, name, supplierId)) throw fail("name_taken");
      patch["name"] = name;
    }
    if (phone !== undefined && phone !== current.phone) patch["phone"] = phone;
    if (address !== undefined && address !== current.address) patch["address"] = address;
    if (notes !== undefined && notes !== current.notes) patch["notes"] = notes;
    if (changes.status !== undefined && changes.status !== current.status) patch["status"] = changes.status;
    const fields = Object.keys(patch);
    if (fields.length === 0) return { changed: false };
    await tx.update("suppliers", supplierId, patch, changes.expectedVersion);
    const metadata: Record<string, string> = { fields: fields.join(",") };
    if (typeof patch["status"] === "string") metadata["status"] = patch["status"];
    await tx.audit({ action: "supplier.update", entityType: "supplier", entityId: supplierId, metadata });
    return { changed: true };
  });
}
