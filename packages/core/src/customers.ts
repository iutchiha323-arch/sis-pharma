// Task 4.9. Customers: list, search, add, edit, deactivate. A customer is never deleted (sales will point at it in 4.20 and later).
// Nothing here touches sales, debts, credit limits or accounts (4.20, 5.9). Two customers MAY share a name (people do): unlike a supplier, a repeated name is not refused. The permission `customers.manage` is checked inside the same
// transaction as the write, and the storage layer checks `customers.view` on every read. Edits made on a stale copy are refused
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
export interface CustomerStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const CUSTOMER_NAME_MAX = 120;
export const CUSTOMER_PHONE_MAX = 30;
export const CUSTOMER_ADDRESS_MAX = 200;
export const CUSTOMER_NOTES_MAX = 500;

export type CustomerStatus = "active" | "inactive";
export type CustomerFilter = CustomerStatus | "all";
export type CustomerErrorCode =
  | "name_invalid" | "phone_invalid" | "address_invalid" | "notes_invalid" | "status_invalid"
  | "not_found" | "conflict" | "forbidden" | "failed";

export class CustomerError extends Error {
  readonly code: CustomerErrorCode;
  constructor(code: CustomerErrorCode) {
    super(`customer error: ${code}`); // never include typed values
    this.name = "CustomerError";
    this.code = code;
  }
}

export interface Customer {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  notes: string | null;
  status: CustomerStatus;
  /** The `version` the person saw; give it back as `expectedVersion` when saving. */
  version: number;
}
export interface CustomerPage { items: Customer[]; total: number }

export interface NewCustomer {
  name: string;
  phone?: string | null | undefined;
  address?: string | null | undefined;
  notes?: string | null | undefined;
}
export interface CustomerChanges {
  name?: string | undefined;
  /** `null` (or empty text) clears the field; left out: not touched. */
  phone?: string | null | undefined;
  address?: string | null | undefined;
  notes?: string | null | undefined;
  status?: CustomerStatus | undefined;
  expectedVersion?: number | undefined;
}

const fail = (code: CustomerErrorCode): CustomerError => new CustomerError(code);

function cleanName(value: unknown): string {
  if (typeof value !== "string") throw fail("name_invalid");
  const name = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const length = [...name].length;
  if (length < 1 || length > CUSTOMER_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(name)) throw fail("name_invalid");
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
  if (phone.length > CUSTOMER_PHONE_MAX || digits < 3 || digits > 20 || !/^\+?[0-9][0-9 ()\-.]*$/u.test(phone)) throw fail("phone_invalid");
  return phone;
}

function cleanAddress(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw fail("address_invalid");
  const text = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  if (text === "") return null;
  if ([...text].length > CUSTOMER_ADDRESS_MAX || /[\p{Cc}\p{Cf}]/u.test(text)) throw fail("address_invalid");
  return text;
}

/** Notes may have several lines; each line is cleaned, empty lines at the ends are dropped. */
function cleanNotes(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== "string") throw fail("notes_invalid");
  const text = value.normalize("NFC").replace(/\r\n?/g, "\n").split("\n").map((line) => line.replace(/[ \t]+/g, " ").trim()).join("\n").trim();
  if (text === "") return null;
  if ([...text].length > CUSTOMER_NOTES_MAX || /[\p{Cc}\p{Cf}]/u.test(text.replace(/\n/g, ""))) throw fail("notes_invalid");
  return text;
}

const toCustomer = (r: Row): Customer => ({
  id: String(r["id"]),
  name: String(r["name"]),
  phone: r["phone"] === null ? null : String(r["phone"]),
  address: r["address"] === null ? null : String(r["address"]),
  notes: r["notes"] === null ? null : String(r["notes"]),
  status: r["status"] === "inactive" ? "inactive" : "active",
  version: Number(r["row_version"]),
});

const PAGE = 1000;
/** Reads every customer, a page at a time: the storage layer returns at most 1000 per call. */
async function everything(reader: Reader): Promise<Customer[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list("customers", { orderBy: [{ column: "name" }], limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows.map(toCustomer);
  }
}

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(store: CustomerStore, scope: Scope, action: string, work: (tx: Writer) => Promise<T>): Promise<T> {
  let reason: CustomerError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("customers.manage");
      try {
        return await work(tx);
      } catch (error) {
        if (error instanceof CustomerError) reason = error;
        throw error;
      }
    }, { action, entityType: "customer" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "conflict" ? "conflict" : code === "not_found" ? "not_found" : code === "forbidden" ? "forbidden" : "failed");
  }
}

/**
 * Customers by name. Every word of the search must appear in the name or the phone (digits only also match a phone written
 * with spaces or dashes). Letter case, Arabic marks and the usual spellings do not matter. `total` counts all matches;
 * `items` holds the first `limit` of them. `status` defaults to every customer.
 */
export async function listCustomers(
  store: CustomerStore, scope: Scope, options: { query?: string; status?: CustomerFilter; limit?: number } = {},
): Promise<CustomerPage> {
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

export async function createCustomer(store: CustomerStore, scope: Scope, input: NewCustomer): Promise<{ customerId: string }> {
  const name = cleanName(input.name);
  const phone = cleanPhone(input.phone ?? null);
  const address = cleanAddress(input.address ?? null);
  const notes = cleanNotes(input.notes ?? null);
  return write(store, scope, "customer.create", async (tx) => {
    const customerId = await tx.insert("customers", { name, phone, address, notes, status: "active" });
    await tx.audit({ action: "customer.create", entityType: "customer", entityId: customerId });
    return { customerId };
  });
}

/** Saves only what differs. Returns `changed: false` if nothing differed. */
export async function updateCustomer(store: CustomerStore, scope: Scope, customerId: string, changes: CustomerChanges): Promise<{ changed: boolean }> {
  const name = changes.name === undefined ? undefined : cleanName(changes.name);
  const phone = changes.phone === undefined ? undefined : cleanPhone(changes.phone);
  const address = changes.address === undefined ? undefined : cleanAddress(changes.address);
  const notes = changes.notes === undefined ? undefined : cleanNotes(changes.notes);
  if (changes.status !== undefined && changes.status !== "active" && changes.status !== "inactive") throw fail("status_invalid");
  if (changes.expectedVersion !== undefined && !Number.isSafeInteger(changes.expectedVersion)) throw fail("conflict");
  return write(store, scope, "customer.update", async (tx) => {
    const list = await everything(tx);
    const current = list.find((s) => s.id === customerId);
    if (current === undefined) throw fail("not_found");
    const patch: Row = {};
    if (name !== undefined && name !== current.name) patch["name"] = name;
    if (phone !== undefined && phone !== current.phone) patch["phone"] = phone;
    if (address !== undefined && address !== current.address) patch["address"] = address;
    if (notes !== undefined && notes !== current.notes) patch["notes"] = notes;
    if (changes.status !== undefined && changes.status !== current.status) patch["status"] = changes.status;
    const fields = Object.keys(patch);
    if (fields.length === 0) return { changed: false };
    await tx.update("customers", customerId, patch, changes.expectedVersion);
    const metadata: Record<string, string> = { fields: fields.join(",") };
    if (typeof patch["status"] === "string") metadata["status"] = patch["status"];
    await tx.audit({ action: "customer.update", entityType: "customer", entityId: customerId, metadata });
    return { changed: true };
  });
}
