// Task 4.1.1. Listing users and adding one. Pure rules: storage and the Argon2id engine are injected.
// Permissions are checked by the storage layer inside the same transaction; `require` only fails early and clearly.
import { displayNameOf, USERNAME_PATTERN } from "./owner-setup.ts";
import { hashPassword, type PasswordDeps } from "./password.ts";
import { ROLE_NAMES } from "./permissions.ts";

/** The owner role is not offered here: a second owner is a separate decision. */
export const ASSIGNABLE_ROLES: readonly string[] = Object.values(ROLE_NAMES).filter((name) => name !== ROLE_NAMES.owner);

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  require(permission: string): void;
  list(table: string, options?: {
    where?: Record<string, string | { op: "in"; value: readonly string[] }>;
    orderBy?: readonly { column: string }[];
    limit?: number;
    offset?: number;
  }): Promise<Row[]>;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface UserStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export interface NewUserInput { username: string; displayName: string; password: string; role: string }
export interface UserSummary { id: string; username: string; displayName: string; status: string; roles: string[] }

export type UserErrorCode =
  | "username_invalid" | "display_name_invalid" | "password_same_as_username" | "role_invalid"
  | "username_taken" | "forbidden" | "failed";

export class UserError extends Error {
  readonly code: UserErrorCode;
  constructor(code: UserErrorCode) {
    super(`user error: ${code}`); // never include typed values
    this.name = "UserError";
    this.code = code;
  }
}

function asUserError(error: unknown): UserError {
  if (error instanceof UserError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  return new UserError(code === "unique" ? "username_taken" : code === "forbidden" ? "forbidden" : "failed");
}

/** Adds an active user with one role, and its audit event, in ONE transaction. */
export async function createUser(deps: PasswordDeps & { store: UserStore }, scope: Scope, input: NewUserInput): Promise<{ userId: string }> {
  const username = input.username.normalize("NFC").trim();
  if (!USERNAME_PATTERN.test(username) || /\p{Cf}/u.test(username)) throw new UserError("username_invalid");
  const displayName = displayNameOf(input.displayName);
  if (displayName === undefined) throw new UserError("display_name_invalid");
  if (input.password.normalize("NFC").toLowerCase() === username.toLowerCase()) throw new UserError("password_same_as_username");
  if (!ASSIGNABLE_ROLES.includes(input.role)) throw new UserError("role_invalid");
  const mayCreate = (r: Reader): void => {
    r.require("users.create");
    r.require("users.assign_roles");
  };

  try {
    await deps.store.read(scope, async (r) => mayCreate(r)); // before the slow password hash
  } catch (error) {
    throw asUserError(error);
  }
  // Length and text errors of the password come from here as PasswordError.
  const passwordHash = await hashPassword(deps, input.password);

  try {
    return await deps.store.transaction(scope, async (tx) => {
      mayCreate(tx);
      const role = (await tx.list("roles", { where: { name: input.role, status: "active" }, limit: 1 }))[0];
      if (role === undefined) throw new UserError("role_invalid");
      const userId = await tx.insert("users", { username, display_name: displayName, password_hash: passwordHash });
      await tx.insert("user_roles", { user_id: userId, role_id: String(role["id"]) });
      await tx.audit({ action: "user.create", entityType: "user", entityId: userId, metadata: { role: input.role } });
      return { userId };
    }, { action: "user.create", entityType: "user" });
  } catch (error) {
    throw asUserError(error);
  }
}

/** One page of users with their role names, ordered by display name. Never returns password hashes. */
export async function listUsers(store: UserStore, scope: Scope, page: { limit?: number; offset?: number } = {}): Promise<UserSummary[]> {
  try {
    return await store.read(scope, async (r) => {
      r.require("users.view");
      const users = await r.list("users", { orderBy: [{ column: "display_name" }], limit: page.limit ?? 50, offset: page.offset ?? 0 });
      if (users.length === 0) return [];
      const links = await r.list("user_roles", { where: { user_id: { op: "in", value: users.map((u) => String(u["id"])) } }, limit: 1000 });
      const names = new Map((await r.list("roles", { limit: 1000 })).map((role) => [String(role["id"]), String(role["name"])]));
      return users.map((u) => ({
        id: String(u["id"]),
        username: String(u["username"]),
        displayName: String(u["display_name"]),
        status: String(u["status"]),
        roles: links.filter((l) => l["user_id"] === u["id"]).map((l) => names.get(String(l["role_id"])) ?? "").filter(Boolean),
      }));
    });
  } catch (error) {
    throw asUserError(error);
  }
}
