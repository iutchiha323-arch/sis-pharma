// Task 4.3. Product categories: list, add, rename, deactivate. A category is never deleted (products will point at it).
// Permissions are checked by the storage layer inside the same transaction.

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  require(permission: string): void;
  list(table: string, options?: { orderBy?: readonly { column: string }[]; limit?: number }): Promise<Row[]>;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface CategoryStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const CATEGORY_NAME_MAX = 60;
export type CategoryStatus = "active" | "inactive";
export interface Category { id: string; name: string; status: CategoryStatus }
export type CategoryErrorCode = "name_invalid" | "name_taken" | "not_found" | "forbidden" | "failed";

export class CategoryError extends Error {
  readonly code: CategoryErrorCode;
  constructor(code: CategoryErrorCode) {
    super(`category error: ${code}`); // never include typed values
    this.name = "CategoryError";
    this.code = code;
  }
}

function cleanName(value: string): string {
  const name = value.normalize("NFC").replace(/\s+/gu, " ").trim();
  const length = [...name].length;
  if (length < 1 || length > CATEGORY_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(name)) throw new CategoryError("name_invalid");
  return name;
}

const toCategory = (r: Row): Category => ({ id: String(r["id"]), name: String(r["name"]), status: r["status"] === "inactive" ? "inactive" : "active" });
const all = async (r: Reader): Promise<Category[]> => (await r.list("categories", { orderBy: [{ column: "name" }], limit: 1000 })).map(toCategory);
/** The same name in another letter case is the same category (the database alone compares exact text). */
const taken = (list: readonly Category[], name: string, except?: string): boolean =>
  list.some((c) => c.id !== except && c.name.toLowerCase() === name.toLowerCase());

/** The storage layer wraps what is thrown inside a transaction, so our own reason is kept here. */
async function write<T>(store: CategoryStore, scope: Scope, action: string, work: (tx: Writer, refuse: (code: CategoryErrorCode) => CategoryError) => Promise<T>): Promise<T> {
  let reason: CategoryError | undefined;
  const refuse = (code: CategoryErrorCode): CategoryError => (reason = new CategoryError(code));
  try {
    return await store.transaction(scope, async (tx) => {
      tx.require("categories.manage");
      return work(tx, refuse);
    }, { action, entityType: "category" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw new CategoryError(code === "unique" ? "name_taken" : code === "forbidden" ? "forbidden" : "failed");
  }
}

export async function listCategories(store: CategoryStore, scope: Scope): Promise<Category[]> {
  try {
    return await store.read(scope, all);
  } catch (error) {
    throw new CategoryError((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}

export async function createCategory(store: CategoryStore, scope: Scope, input: string): Promise<{ categoryId: string }> {
  const name = cleanName(input);
  return write(store, scope, "category.create", async (tx, refuse) => {
    if (taken(await all(tx), name)) throw refuse("name_taken");
    const categoryId = await tx.insert("categories", { name });
    await tx.audit({ action: "category.create", entityType: "category", entityId: categoryId });
    return { categoryId };
  });
}

/** Renames, or changes the status. Returns false if nothing differed. */
export async function updateCategory(store: CategoryStore, scope: Scope, categoryId: string, changes: { name?: string; status?: CategoryStatus }): Promise<{ changed: boolean }> {
  const name = changes.name === undefined ? undefined : cleanName(changes.name);
  return write(store, scope, "category.update", async (tx, refuse) => {
    const list = await all(tx);
    const current = list.find((c) => c.id === categoryId);
    if (current === undefined) throw refuse("not_found");
    const patch: Record<string, string> = {};
    if (name !== undefined && name !== current.name) {
      if (taken(list, name, categoryId)) throw refuse("name_taken");
      patch["name"] = name;
    }
    if (changes.status !== undefined && changes.status !== current.status) patch["status"] = changes.status;
    const fields = Object.keys(patch);
    if (fields.length === 0) return { changed: false };
    await tx.update("categories", categoryId, patch);
    const metadata: Record<string, string> = { fields: fields.join(",") };
    if (patch["status"]) metadata["status"] = patch["status"];
    await tx.audit({ action: "category.update", entityType: "category", entityId: categoryId, metadata });
    return { changed: true };
  });
}
