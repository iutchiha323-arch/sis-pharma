import { StorageError, toStorageError } from "./errors.ts";
import { migrate, type Migration, type MigrationDb } from "./migrator.ts";
import { ACCESS_POLICY, isList, type PermissionList, type TablePolicy } from "./access-policy.ts";
import { migrations as bundled } from "./migrations.generated.ts";
import { assertAuditSigner, signAuditRow, type AuditSigner } from "./audit-canonical.ts";
import {
  compareAuditCheckpoint, formatAuditCheckpoint, parseAuditCheckpoint, AUDIT_CHECKPOINT_BAD,
  type AuditCheckpoint, type AuditCheckpointStatus, type AuditCheckpointStore,
} from "./audit-checkpoint.ts";
import { verifyAuditChain as checkAuditChain, type AuditChainIssue, type AuditChainRow, type AuditChainState } from "./audit-verify.ts";
import { normalizeAuditEvent, type AuditEvent, type AuditReceipt } from "./audit-event.ts";
import { accessInstallEvent, loginAttemptEvent, ownerSetupEvent, passwordReplaceEvent, sessionCreateEvent, sessionRevokeAllEvent, sessionRevokeEvent } from "./audit-named.ts";

export type SqlValue = string | number | null;
export type Row = Record<string, SqlValue>;

/** Implemented once per platform. Only this layer may call it. */
export interface SqlDriver extends MigrationDb {
  all(sql: string, params?: readonly SqlValue[]): Promise<Record<string, unknown>[]>;
  run(sql: string, params: readonly SqlValue[]): Promise<{ changes: number }>;
  close(): Promise<void>;
}

export type Condition =
  | SqlValue
  | { op: "ne" | "lt" | "lte" | "gt" | "gte" | "like"; value: string | number }
  | { op: "in"; value: readonly (string | number)[] };

export interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}

/**
 * Who is calling (task 2.7.2). Every call on behalf of a person passes `userId`: the storage layer then checks, inside the
 * same transaction, that the user is active and holds the permission the table needs (see access-policy.ts).
 * `system: true` is for work that is not done on behalf of a person (first-run setup, internal steps, tests): it skips
 * the permission checks but never the pharmacy scope. UI code must never set it. A scope with neither is refused ("forbidden").
 */
export interface Scope {
  pharmacyId: string;
  userId?: string;
  deviceId?: string;
  system?: true;
}

export interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: ListOptions): Promise<Row[]>;
  /** true if the caller holds the permission (always true for a system scope). Use it to choose what to offer. */
  can(permission: string): boolean;
  /** Throws StorageError("forbidden") if the caller lacks the permission. Business operations call it before they start. */
  require(permission: string): void;
}

export interface Transaction extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  remove(table: string, id: string): Promise<void>;
  /**
   * Task 2.8.2.3. Appends one signed, chained row to `audit_events` INSIDE this transaction: if the transaction rolls back,
   * the event is gone with it. `seq`, `prev_hmac`, `hmac` and `hmac_version` are computed here; user, device and time come from
   * the scope and the clock, never from the caller. Needs `StorageOptions.audit` (else StorageError("invalid")).
   * No permission is needed to record an event; reading them needs `audit.view`. Never put secrets in `metadata`.
   */
  audit(event: AuditEvent): Promise<AuditReceipt>;
}

/** Roles and permissions to install (task 2.7.1). Same shape as AccessCatalog in @sis/core. */
export interface AccessCatalog {
  permissions: readonly { code: string; description: string }[];
  roles: readonly {
    name: string;
    description: string;
    permissions: readonly string[];
    /** true: every install adds the permissions missing from this role (the owner). Otherwise they are given only when the role is created. */
    alwaysComplete?: boolean;
  }[];
}

export interface AccessInstallResult { permissionsAdded: number; rolesAdded: number; linksAdded: number }

export interface FirstOwnerSetup {
  pharmacy: { name: string; currency_code: string };
  /** `password_hash` is an already computed Argon2id string. This layer never sees a password. */
  owner: { username: string; display_name: string; password_hash: string };
  /** Installed in the same transaction. It must contain an "owner" role with alwaysComplete. Without it the owner role has no permissions. */
  access?: AccessCatalog;
}

export interface FirstOwnerResult { pharmacyId: string; userId: string; roleId: string }

/** The only place a password hash leaves this layer. Used by the login service (task 2.6.5), nothing else. */
export interface LoginRecord {
  id: string;
  pharmacyId: string;
  username: string;
  displayName: string;
  status: string;
  passwordHash: string;
}

/** A session as the session service sees it (task 2.6.7). */
export interface SessionRecord {
  id: string;
  pharmacyId: string;
  userId: string;
  expiresAt: number;
  revokedAt: number | null;
  /** Last activity (the row's updated_at). */
  lastActivityAt: number;
  userStatus: string;
}

/** Task 2.8.2.4. Names the operation, so a refusal or failure is recorded under it. Never put secrets here. */
export type AuditOperation = Pick<AuditEvent, "action" | "entityType" | "entityId">;


/** Task 2.8.3.2. What `storage.verifyAuditChain` reads and how. */
export interface AuditVerifyOptions {
  /** Rows read per query, 1..1000 (default 500). Memory stays bounded by this, whatever the size of the log. */
  batchSize?: number;
  /** Findings kept in the result (default 100). `issuesTotal` always counts all of them. */
  maxIssues?: number;
}

/** Task 2.8.3.2. Summary of one verification of a pharmacy's audit chain. It never contains a field value or a key. */
export interface AuditVerification {
  /**
   * True only if the chain has no finding AND the checkpoint (task 2.8.3.3) does not say the end was cut or the history replaced.
   * With `checkpoint` "unavailable" or "none" the END of the log is not protected: a true here does not prove it is intact.
   */
  ok: boolean;
  /** Result of comparing the chain with the checkpoint kept outside the database. See AuditCheckpointStatus. */
  checkpoint: AuditCheckpointStatus;
  checked: number;
  signed: number;
  unsigned: number;
  issuesTotal: number;
  /** The first finding in chain order, or null. */
  firstIssue: AuditChainIssue | null;
  issues: AuditChainIssue[];
  /** `seq` and `hmac` of the last row read (0 and null for an empty log). Task 2.8.3.3 compares them with a stored checkpoint. */
  lastSeq: number;
  lastHmac: string | null;
}

/** Task 2.8.3.2. Recorded as "denied" if the caller lacks `audit.view`. */
const AUDIT_VERIFY_OPERATION: AuditOperation = { action: "audit.verify", entityType: "audit_chain", entityId: null };
const AUDIT_VERIFY_DEFAULT_BATCH = 500;
const AUDIT_VERIFY_DEFAULT_MAX_ISSUES = 100;

export interface Storage {
  /** First-run setup: creates the pharmacy row and returns its id. */
  createPharmacy(values: { name: string; currency_code: string }): Promise<string>;
  /** True once any user exists. The app uses it to decide between first-run setup and login. */
  hasAnyUser(): Promise<boolean>;
  /**
   * First-run only (task 2.6.4): pharmacy + first user + "owner" role + link, in ONE transaction.
   * Throws StorageError("already_setup") if any user exists. With `access` (task 2.7.1) the roles and permissions are installed in that same transaction.
   */
  setupFirstOwner(values: FirstOwnerSetup): Promise<FirstOwnerResult>;
  /**
   * Task 2.7.1. Idempotent, ONE transaction. Adds missing permissions (shared) and, for ONE pharmacy, missing roles and links.
   * A new role gets its listed permissions once; an existing role is left as the owner edited it, except roles marked
   * `alwaysComplete` (the owner), which receive every missing permission. Nothing is ever removed or reduced.
   */
  installAccessControl(pharmacyId: string, catalog: AccessCatalog): Promise<AccessInstallResult>;
  /** Case-insensitive username lookup for login. undefined if unknown. Never log or display the result. */
  findUserForLogin(username: string): Promise<LoginRecord | undefined>;
  /** Task 2.6.6. Appends one row to the append-only login_attempts table. `username` must be the stored name. */
  recordLoginAttempt(values: { pharmacyId: string; userId: string; username: string; succeeded: boolean }): Promise<void>;
  /** Task 2.6.6. Newest first (insertion order), for ONE user of ONE pharmacy. limit is 1..1000. */
  recentLoginAttempts(pharmacyId: string, userId: string, limit: number): Promise<{ succeeded: boolean; at: number }[]>;
  /** Task 2.6.7. Stores a session. `tokenHash` is the SHA-256 of the token, never the token. Returns the session id. */
  createSession(values: { pharmacyId: string; userId: string; tokenHash: string; expiresAt: number }): Promise<string>;
  /** Task 2.6.7. Includes the user's current status. undefined if unknown. Never log or display the result. */
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | undefined>;
  /** Task 2.6.7. Records activity (updated_at) on a session that is not revoked. */
  touchSession(pharmacyId: string, sessionId: string): Promise<void>;
  /** Task 2.6.7. true if this call revoked it; false if it was already revoked or is not in that pharmacy. */
  revokeSession(pharmacyId: string, sessionId: string): Promise<boolean>;
  /** Task 2.6.7. Revokes all open sessions of one user. Returns how many. */
  revokeUserSessions(pharmacyId: string, userId: string): Promise<number>;
  /** Replaces a user's password hash (login-time upgrade of old settings). The value must be an Argon2id string. */
  replacePasswordHash(pharmacyId: string, userId: string, passwordHash: string): Promise<void>;
  /**
   * Task 2.7.2. The permission codes a user holds right now: from the user's roles that are active, only if the user is active.
   * Empty for an unknown, disabled or locked user. For showing or hiding buttons; the checks that count are done by read/transaction.
   */
  permissionsOf(pharmacyId: string, userId: string): Promise<ReadonlySet<string>>;
  /** A refused read is recorded as "denied" (task 2.8.2.4); other read errors are not recorded. */
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>, operation?: AuditOperation): Promise<T>;
  /** Atomic. Do NOT call storage.* inside `work` (it would wait on itself); use `tx`. Permission checks: see Scope. */
  /**
   * Task 2.8.2.4: if it is refused or fails, then AFTER the rollback one event ("denied" or "failure") is written in its own
   * transaction. The caller always gets the original error. Calls with no user and no `system` are refused and not recorded.
   */
  transaction<T>(scope: Scope, work: (tx: Transaction) => Promise<T>, operation?: AuditOperation): Promise<T>;
  /**
   * Task 2.8.3.2. Checks the whole audit chain of `scope.pharmacyId` (needs `audit.view`, or a system scope). Reads in batches
   * ordered by `seq`, each batch in its own short read, so the log is never held in memory and other work is not blocked for
   * the whole scan. Rows appended while it runs are simply checked too. Throws StorageError("invalid") if no signer was given
   * to openStorage (`audit` or `auditVerifiers`) or an option is bad; a tampered row is a finding, never an error.
   */
  verifyAuditChain(scope: Scope, options?: AuditVerifyOptions): Promise<AuditVerification>;
  close(): Promise<void>;
}

export interface StorageOptions {
  migrations?: readonly Migration[];
  now?: () => number;
  newId?: () => string;
  /** Signs audit rows (task 2.8.2.3). Without it `tx.audit()` refuses. Its key must never be logged or stored in the database. */
  audit?: AuditSigner;
  /**
   * Task 2.8.3.2. Signers of OLDER key versions, used only to check rows (never to write). Each needs a version different from
   * `audit` and from each other. A row whose version has no signer here is reported as `unknown_key_version`.
   */
  auditVerifiers?: readonly AuditSigner[];
  /**
   * Task 2.8.3.3. Where the last point of each pharmacy's audit chain is kept OUTSIDE the database file (SecureStore on Android).
   * Written after every committed transaction that appended an audit row, never lowered, and compared by `verifyAuditChain`.
   * Without it the deletion of the last rows of the log cannot be seen. A failing store never breaks the caller: `onAuditFailure` is told.
   */
  auditCheckpoints?: AuditCheckpointStore;
  /** Task 2.8.2.4. Told when a refusal or failure could not be recorded. */
  onAuditFailure?: (error: StorageError) => void;
}

const OPS = { ne: "<>", lt: "<", lte: "<=", gt: ">", gte: ">=", like: "LIKE" } as const;
const HIDDEN = new Set(["password_hash", "token_hash"]);
const MANAGED = ["pharmacy_id", "created_at", "created_by", "updated_at", "updated_by", "row_version", "origin_device_id"];
/** Shared reference data without pharmacy_id. */
const SHARED = new Set(["permissions", "medicine_catalog_entries"]);
/** Everything else is deactivated or reversed, never deleted. Triggers still protect posted rows. */
const REMOVABLE = new Set([
  "role_permissions", "user_roles", "sale_items", "sale_item_batches",
  "purchase_items", "sale_return_items", "purchase_return_items", "purchase_request_items", "purchase_order_items",
]);

/** UUIDv7. On React Native pass `newId` or install a crypto.getRandomValues polyfill. */
export function uuidv7(time: number = Date.now()): string {
  const source = (globalThis as { crypto?: { getRandomValues(a: Uint8Array): unknown } }).crypto;
  if (!source) throw new StorageError("invalid", "no secure random source");
  const b = new Uint8Array(16);
  source.getRandomValues(b);
  for (let i = 0; i < 6; i++) b[i] = Math.floor(time / 2 ** (8 * (5 - i))) % 256;
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function checkValue(v: unknown): SqlValue {
  if (v === null || typeof v === "string" || (typeof v === "number" && Number.isSafeInteger(v))) return v;
  throw new StorageError("invalid", "values must be text, safe integers or null");
}

const PERMISSION_CODE = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;

function text(value: unknown): string {
  if (typeof value !== "string") throw new StorageError("invalid", "access catalog values must be text");
  return value;
}

/** Rejects a bad catalog before anything is written. */
function checkCatalog(catalog: AccessCatalog): void {
  const codes = new Set<string>();
  for (const p of catalog.permissions) {
    const code = text(p.code);
    text(p.description);
    if (!PERMISSION_CODE.test(code) || codes.has(code)) throw new StorageError("invalid", "bad or repeated permission code");
    codes.add(code);
  }
  const names = new Set<string>();
  for (const r of catalog.roles) {
    const name = text(r.name);
    text(r.description);
    if (name.trim() === "" || names.has(name)) throw new StorageError("invalid", "bad or repeated role name");
    for (const code of r.permissions) {
      if (!codes.has(text(code))) throw new StorageError("invalid", "a role uses a permission that is not in the catalog");
    }
    names.add(name);
  }
}

/** The storage step that threw, for the audit record. */
interface Step { table: string; op: "get" | "list" | "insert" | "update" | "remove" }

/** What the caller of one unit of work may do. */
interface Actor { system: boolean; userId: string | undefined; granted: ReadonlySet<string> }

const SYSTEM_ACTOR: Actor = { system: true, userId: undefined, granted: new Set() };

const forbidden = (permission?: string): StorageError =>
  new StorageError("forbidden", "permission denied", permission === undefined ? undefined : { permission });

const holds = (actor: Actor, code: string): boolean => actor.system || actor.granted.has(code);
const holdsAny = (actor: Actor, list: PermissionList): boolean => actor.system || list.some((c) => actor.granted.has(c));
/** Refuses with the first code of the list, which is the most specific one. */
const needAny = (actor: Actor, list: PermissionList | undefined): void => {
  if (!list || list.length === 0) {
    if (!actor.system) throw forbidden();
  } else if (!holdsAny(actor, list)) throw forbidden(list[0]);
};

interface ReadAccess { extraSql: string[]; extraParams: SqlValue[]; hidden: ReadonlySet<string>; hiddenNeeds: string | undefined }

function readAccess(table: string, scope: Scope, actor: Actor): ReadAccess | undefined {
  if (actor.system) return undefined;
  const policy = ACCESS_POLICY.get(table);
  if (!policy) throw forbidden();
  if (policy.read !== "authenticated") needAny(actor, policy.read);
  const access: ReadAccess = { extraSql: [], extraParams: [], hidden: new Set(), hiddenNeeds: undefined };
  if (policy.own && !holdsAny(actor, policy.own.all)) {
    access.extraSql.push(policy.own.sql);
    access.extraParams.push(scope.pharmacyId, actor.userId ?? "");
  }
  if (policy.hide && !holds(actor, policy.hide.permission)) {
    access.hidden = new Set(policy.hide.columns);
    access.hiddenNeeds = policy.hide.permission;
  }
  return access;
}

function writeAccess(table: string, op: "insert" | "update" | "remove", values: Row | undefined, actor: Actor): void {
  if (actor.system) return;
  const policy: TablePolicy | undefined = ACCESS_POLICY.get(table);
  if (!policy) throw forbidden();
  const rule = policy.write;
  needAny(actor, rule === undefined ? undefined : isList(rule) ? rule : rule[op]);
  for (const guard of policy.guards ?? []) {
    if (op === "remove" || values === undefined || !Object.hasOwn(values, guard.column)) continue;
    if ((guard.when === undefined || guard.when(values[guard.column])) && !holds(actor, guard.permission)) throw forbidden(guard.permission);
  }
}

const GRANTED_SQL =
  "SELECT DISTINCT p.code AS code FROM user_roles ur " +
  "JOIN roles r ON r.pharmacy_id = ur.pharmacy_id AND r.id = ur.role_id AND r.status = 'active' " +
  "JOIN role_permissions rp ON rp.pharmacy_id = r.pharmacy_id AND rp.role_id = r.id " +
  "JOIN permissions p ON p.id = rp.permission_id " +
  "WHERE ur.pharmacy_id = ? AND ur.user_id = ?";

export async function openStorage(driver: SqlDriver, options: StorageOptions = {}): Promise<Storage> {
  const now = options.now ?? Date.now;
  const newId = options.newId ?? (() => uuidv7(now()));
  const signer = options.audit;
  if (signer !== undefined) assertAuditSigner(signer); // before anything touches the database
  const checkpoints = options.auditCheckpoints;
  if (checkpoints !== undefined && (typeof checkpoints.get !== "function" || typeof checkpoints.set !== "function")) {
    throw new StorageError("invalid", "auditCheckpoints must have get and set");
  }
  const verifiers: AuditSigner[] = signer === undefined ? [] : [signer];
  for (const extra of options.auditVerifiers ?? []) {
    assertAuditSigner(extra);
    if (verifiers.some((v) => v.version === extra.version)) throw new StorageError("invalid", "two audit signers with the same version");
    verifiers.push(extra);
  }
  await driver.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL;");
  await migrate(driver, options.migrations ?? bundled, now);

  // Identifiers are accepted only if they exist in the real schema; values are always bound.
  const schema = new Map<string, Set<string>>();
  const tables = await driver.all(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'",
  );
  for (const t of tables) {
    const name = String(t["name"]);
    const columns = await driver.all(`PRAGMA table_info(${name})`);
    schema.set(name, new Set(columns.map((c) => String(c["name"]))));
  }

  const columnsOf = (table: string): Set<string> => {
    const columns = schema.get(table);
    if (!columns) throw new StorageError("invalid", "unknown table");
    return columns;
  };
  const column = (table: string, name: string, readable = false): string => {
    if (!columnsOf(table).has(name) || (readable && HIDDEN.has(name))) {
      throw new StorageError("invalid", "unknown or protected column");
    }
    return `"${name}"`;
  };
  const scopeFilter = (table: string, scope: Scope): { sql: string[]; params: SqlValue[] } => {
    if (columnsOf(table).has("pharmacy_id")) return { sql: ['"pharmacy_id" = ?'], params: [scope.pharmacyId] };
    if (table === "pharmacies") return { sql: ['"id" = ?'], params: [scope.pharmacyId] };
    if (SHARED.has(table)) return { sql: [], params: [] };
    throw new StorageError("invalid", "table has no pharmacy scope");
  };

  /** The current permissions of a user of a pharmacy; undefined if the user is unknown or not active. */
  async function grantedTo(pharmacyId: string, userId: string): Promise<Set<string> | undefined> {
    const user = await driver.all("SELECT status FROM users WHERE pharmacy_id = ? AND id = ?", [pharmacyId, userId]);
    if (user.length === 0 || user[0]!["status"] !== "active") return undefined;
    const rows = await driver.all(GRANTED_SQL, [pharmacyId, userId]);
    return new Set(rows.map((r) => String(r["code"])));
  }

  async function resolveActor(scope: Scope): Promise<Actor> {
    if (scope.system === true) return SYSTEM_ACTOR;
    if (typeof scope.userId !== "string" || scope.userId === "") throw forbidden();
    const granted = await grantedTo(scope.pharmacyId, scope.userId);
    if (!granted) throw forbidden();
    return { system: false, userId: scope.userId, granted };
  }

  async function list(scope: Scope, table: string, o: ListOptions = {}, access?: ReadAccess): Promise<Row[]> {
    const { sql, params } = scopeFilter(table, scope);
    const hidden = access?.hidden;
    const readable = (name: string): string => {
      if (hidden?.has(name)) throw forbidden(access?.hiddenNeeds);
      return column(table, name, true);
    };
    if (access) {
      sql.push(...access.extraSql);
      params.push(...access.extraParams);
    }
    for (const [name, condition] of Object.entries(o.where ?? {})) {
      const c = readable(name);
      if (condition === null) sql.push(`${c} IS NULL`);
      else if (typeof condition !== "object") {
        sql.push(`${c} = ?`);
        params.push(checkValue(condition));
      } else if (condition.op === "in") {
        sql.push(condition.value.length ? `${c} IN (${condition.value.map(() => "?").join(",")})` : "0");
        params.push(...condition.value.map(checkValue));
      } else {
        if (!Object.hasOwn(OPS, condition.op)) throw new StorageError("invalid", "unknown operator");
        sql.push(`${c} ${OPS[condition.op]} ?`);
        params.push(checkValue(condition.value));
      }
    }
    const limit = o.limit ?? 100;
    const offset = o.offset ?? 0;
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000 || !Number.isInteger(offset) || offset < 0) {
      throw new StorageError("invalid", "limit must be 1..1000 and offset >= 0");
    }
    const order = (o.orderBy ?? []).map((x) => `${readable(x.column)}${x.desc ? " DESC" : ""}`);
    order.push('"id"');
    const columns = [...columnsOf(table)].filter((c) => !HIDDEN.has(c) && !hidden?.has(c)).map((c) => `"${c}"`);
    const rows = await driver.all(
      `SELECT ${columns.join(", ")} FROM "${table}"` +
        (sql.length ? ` WHERE ${sql.join(" AND ")}` : "") +
        ` ORDER BY ${order.join(", ")} LIMIT ${limit} OFFSET ${offset}`,
      params,
    );
    return rows as Row[];
  }

  function reject(values: Row, names: readonly string[]): void {
    if (names.some((n) => Object.hasOwn(values, n))) {
      throw new StorageError("invalid", "field is managed by the storage layer");
    }
  }

  async function insert(scope: Scope, table: string, values: Row): Promise<string> {
    const columns = columnsOf(table);
    reject(values, MANAGED);
    if (table === "pharmacies") throw new StorageError("invalid", "use createPharmacy");
    if (table === "audit_events") throw new StorageError("invalid", "use tx.audit"); // rows must be signed and chained
    if (!columns.has("pharmacy_id") && !SHARED.has(table)) throw new StorageError("invalid", "table has no pharmacy scope");
    const time = now();
    const row: Row = { id: newId(), ...values };
    const auto: Row = {
      pharmacy_id: scope.pharmacyId, created_at: time, updated_at: time,
      created_by: scope.userId ?? null, updated_by: scope.userId ?? null,
      origin_device_id: scope.deviceId ?? null,
    };
    for (const [k, v] of Object.entries(auto)) if (columns.has(k)) row[k] = v;
    const names = Object.keys(row).map((n) => column(table, n));
    await driver.run(
      `INSERT INTO "${table}" (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`,
      Object.values(row).map(checkValue),
    );
    return String(row["id"]);
  }

  async function update(scope: Scope, table: string, id: string, patch: Row, expected?: number): Promise<void> {
    const columns = columnsOf(table);
    reject(patch, [...MANAGED, "id"]);
    const names = Object.keys(patch);
    if (names.length === 0) throw new StorageError("invalid", "empty update");
    const set = names.map((n) => `${column(table, n)} = ?`);
    const params: SqlValue[] = names.map((n) => checkValue(patch[n]));
    if (columns.has("updated_at")) {
      set.push('"updated_at" = max("created_at", ?)'); // tolerate a clock moved backwards
      params.push(now());
    }
    if (columns.has("updated_by")) {
      set.push('"updated_by" = ?');
      params.push(scope.userId ?? null);
    }
    if (columns.has("row_version")) set.push('"row_version" = "row_version" + 1');
    const filter = scopeFilter(table, scope);
    const where = [...filter.sql, '"id" = ?'];
    const whereParams: SqlValue[] = [...filter.params, id];
    if (expected !== undefined) {
      where.push(`${column(table, "row_version")} = ?`);
      whereParams.push(expected);
    }
    const { changes } = await driver.run(
      `UPDATE "${table}" SET ${set.join(", ")} WHERE ${where.join(" AND ")}`,
      [...params, ...whereParams],
    );
    if (changes === 0) {
      const exists = (await list(scope, table, { where: { id }, limit: 1 })).length > 0;
      throw new StorageError(exists ? "conflict" : "not_found", exists ? "row was changed" : "row not found");
    }
  }

  async function remove(scope: Scope, table: string, id: string): Promise<void> {
    if (!REMOVABLE.has(table)) throw new StorageError("invalid", "rows in this table cannot be deleted");
    const filter = scopeFilter(table, scope);
    const { changes } = await driver.run(
      `DELETE FROM "${table}" WHERE ${[...filter.sql, '"id" = ?'].join(" AND ")}`,
      [...filter.params, id],
    );
    if (changes === 0) throw new StorageError("not_found", "row not found");
  }

  // One connection: every unit of work waits for the previous one.
  let tail: Promise<unknown> = Promise.resolve();
  let closed = false;

  // Task 2.8.3.3. The newest audit row written by the open transaction, (the checkpoint itself is always read from the store).
  // The checkpoint is written only AFTER the commit (a rolled back event must not leave one behind), and it never goes down: if the
  // chain is cut and grows again, the old checkpoint stays as the evidence.
  let auditTip: AuditCheckpoint & { pharmacyId: string } | null = null;

  /**
   * true if a checkpoint was written. Two things it refuses, so the evidence of a cut stays: it never repairs a stored value that is
   * damaged, and it never moves over a history that disagrees with it (the row at the checkpoint's seq has another hmac).
   * In the second case it throws StorageError("rule", "audit_checkpoint_mismatch"); its callers report that and carry on.
   */
  async function advanceCheckpoint(pharmacyId: string, seq: number, hmac: string): Promise<boolean> {
    if (checkpoints === undefined) return false;
    // Read every time, never remembered: a value that was damaged or replaced since the last write must be seen, not overwritten.
    const raw = await checkpoints.get(pharmacyId);
    let top: AuditCheckpoint = { seq: 0, hmac: "" };
    if (raw !== null) {
      const current = parseAuditCheckpoint(raw);
      if (current === null) return false;
      top = current;
    }
    if (seq <= top.seq) return false;
    if (top.seq > 0) {
      const at = (await driver.all("SELECT hmac FROM audit_events WHERE pharmacy_id = ? AND seq = ?", [pharmacyId, top.seq]))[0];
      if (at === undefined || at["hmac"] !== top.hmac) throw new StorageError("rule", "audit_checkpoint_mismatch");
    }
    await checkpoints.set(pharmacyId, formatAuditCheckpoint({ seq, hmac }));
    return true;
  }

  /** Never throws: the caller of a committed transaction must not see a store failure as a failed operation. */
  async function flushCheckpoint(): Promise<void> {
    const tip = auditTip;
    auditTip = null;
    if (tip === null || checkpoints === undefined) return;
    try {
      await advanceCheckpoint(tip.pharmacyId, tip.seq, tip.hmac);
    } catch (e) {
      try { options.onAuditFailure?.(toStorageError(e)); } catch { /* nothing more to do */ }
    }
  }
  async function commit(): Promise<void> {
    await driver.exec("COMMIT");
    await flushCheckpoint();
  }
  async function rollback(): Promise<void> {
    auditTip = null;
    await driver.exec("ROLLBACK").catch(() => undefined);
  }

  function exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (closed) return Promise.reject(new StorageError("closed", "storage is closed"));
    const result = tail.then(work).catch((e: unknown) => { throw toStorageError(e); });
    tail = result.catch(() => undefined);
    return result;
  }

  /**
   * Task 2.8.2.3. Needs an open write transaction. Appends the next row of this pharmacy's chain: seq = last + 1, prev_hmac = hmac of the
   * last row (null for the first signed row, also after unsigned legacy rows), then signs the exact stored fields.
   * Refuses to extend a chain whose last row is unsigned while an earlier row is signed (that is tampering, not legacy).
   */
  async function appendAudit(scope: Scope, event: AuditEvent): Promise<AuditReceipt> {
    if (signer === undefined) throw new StorageError("invalid", "audit signer is not configured");
    const e = normalizeAuditEvent(event);
    const last = (await driver.all("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1", [scope.pharmacyId]))[0];
    let seq = 1;
    let prevHmac: string | null = null;
    if (last) {
      seq = Number(last["seq"]) + 1;
      prevHmac = last["hmac"] === null ? null : String(last["hmac"]);
      if (prevHmac === null) {
        const signedBefore = await driver.all("SELECT 1 AS x FROM audit_events WHERE pharmacy_id = ? AND hmac IS NOT NULL LIMIT 1", [scope.pharmacyId]);
        if (signedBefore.length > 0) throw new StorageError("rule", "audit_chain_broken");
      }
    }
    const row = {
      id: newId(), pharmacyId: scope.pharmacyId, seq,
      userId: scope.userId || null, action: e.action, entityType: e.entityType, entityId: e.entityId,
      outcome: e.outcome, metadata: e.metadata, createdAt: now(),
      createdBy: scope.userId || null, originDeviceId: scope.deviceId ?? null, prevHmac,
    };
    let signed: { hmac: string; hmacVersion: number };
    try {
      signed = signAuditRow(signer, row);
    } catch (error) {
      if (error instanceof StorageError) throw error;
      throw new StorageError("invalid", "audit signing failed"); // no cause: it could carry key material
    }
    await driver.run(
      "INSERT INTO audit_events (id, pharmacy_id, seq, user_id, action, entity_type, entity_id, outcome, metadata, created_at, created_by, origin_device_id, prev_hmac, hmac, hmac_version) " +
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [row.id, row.pharmacyId, row.seq, row.userId, row.action, row.entityType, row.entityId, row.outcome, row.metadata, row.createdAt,
        row.createdBy, row.originDeviceId, row.prevHmac, signed.hmac, signed.hmacVersion],
    );
    auditTip = { pharmacyId: row.pharmacyId, seq, hmac: signed.hmac };
    return { id: row.id, seq, hmac: signed.hmac };
  }

  /**
   * Task 2.8.2.4. Called after the rollback, still inside the same exclusive slot. Never throws: the caller must get the
   * original error. Metadata holds only stable identifiers (code, permission, table, step), never values or messages.
   */
  async function recordRefusal(own: Scope, error: unknown, step: Step | undefined, operation: AuditOperation | undefined, readOnly: boolean): Promise<void> {
    if (signer === undefined) return;
    const failed = toStorageError(error);
    const denied = failed.code === "forbidden";
    if (readOnly && !denied) return;
    const metadata: Record<string, string> = { code: failed.code };
    if (failed.permission !== undefined) metadata["permission"] = failed.permission;
    if (step && schema.has(step.table)) Object.assign(metadata, { table: step.table, step: step.op });
    try {
      await driver.exec("BEGIN IMMEDIATE");
      try {
        // An unknown user or device would break a foreign key and lose the event: record it without them.
        const known = async (table: "users" | "devices", id: string | undefined): Promise<boolean> =>
          !!id && (await driver.all(`SELECT 1 AS x FROM ${table} WHERE pharmacy_id = ? AND id = ?`, [own.pharmacyId, id])).length > 0;
        const scope: Scope = { pharmacyId: own.pharmacyId };
        if (await known("users", own.userId)) scope.userId = own.userId!;
        if (await known("devices", own.deviceId)) scope.deviceId = own.deviceId!;
        await appendAudit(scope, {
          action: operation?.action ?? (denied ? "access.denied" : "operation.failed"),
          entityType: operation?.entityType ?? null,
          entityId: operation?.entityId ?? null,
          outcome: denied ? "denied" : "failure",
          metadata,
        });
        await commit();
      } catch (e) {
        await rollback();
        throw e;
      }
    } catch (e) {
      try { options.onAuditFailure?.(toStorageError(e)); } catch { /* the original error matters more */ }
    }
  }

  /** `internal` is for named methods of this layer (they are their own authority): no permission check, scope still applies. */
  function run<T>(scope: Scope, begin: string, work: (tx: Transaction) => Promise<T>, internal = false, operation?: AuditOperation): Promise<T> {
    const own: Scope = { ...scope };
    const op = operation === undefined ? undefined : { ...operation };
    return exclusive(async () => {
      if (!own.pharmacyId) throw new StorageError("invalid", "pharmacyId is required");
      if (!internal && own.system !== true && !own.userId) throw forbidden(); // nothing is opened for an anonymous caller
      if (op) normalizeAuditEvent(op); // a bad description is a bug: refuse before anything starts
      const steps = new WeakMap<object, Step>();
      let open = true;
      let actor: Actor = SYSTEM_ACTOR;
      const pending: Promise<unknown>[] = [];
      let auditTail: Promise<unknown> = Promise.resolve(); // two audit() calls without `await` must not read the same "last row"
      const guard = <R>(action: () => Promise<R>, step?: Step): Promise<R> => {
        if (!open) return Promise.reject(new StorageError("closed", "transaction already finished"));
        const p = action().catch((e: unknown) => {
          const error = toStorageError(e);
          if (step) steps.set(error, step);
          throw error;
        });
        pending.push(p);
        return p;
      };
      const tx: Transaction = {
        get: (t, id) => guard(async () => (await list(own, t, { where: { id }, limit: 1 }, readAccess(t, own, actor)))[0], { table: t, op: "get" }),
        list: (t, o) => guard(async () => list(own, t, o, readAccess(t, own, actor)), { table: t, op: "list" }),
        insert: (t, v) => guard(async () => { writeAccess(t, "insert", v, actor); return insert(own, t, v); }, { table: t, op: "insert" }),
        update: (t, id, p, v) => guard(async () => { writeAccess(t, "update", p, actor); return update(own, t, id, p, v); }, { table: t, op: "update" }),
        remove: (t, id) => guard(async () => { writeAccess(t, "remove", undefined, actor); return remove(own, t, id); }, { table: t, op: "remove" }),
        audit: (event) => guard(() => {
          const step = auditTail.then(() => appendAudit(own, event));
          auditTail = step.catch(() => undefined);
          return step;
        }),
        can: (code) => holds(actor, code),
        require: (code) => { if (!holds(actor, code)) throw forbidden(code); },
      };
      await driver.exec(begin);
      try {
        // Resolved inside the transaction, so the permissions are the ones that are committed at this moment.
        if (!internal) actor = await resolveActor(own);
        const result = await work(tx);
        open = false;
        await Promise.all(pending); // a forgotten `await` must not commit a failed step
        await commit();
        return result;
      } catch (error) {
        open = false;
        await Promise.allSettled(pending);
        await rollback();
        // Named methods (internal) write their own events: task 2.8.2.5.
        if (!internal) await recordRefusal(own, error, typeof error === "object" && error !== null ? steps.get(error) : undefined, op, begin === "BEGIN");
        throw error;
      }
    });
  }

  /** Needs an open write transaction and a checked catalog. Only adds; never removes or reduces anything. */
  async function installAccess(pharmacyId: string, catalog: AccessCatalog, time: number): Promise<AccessInstallResult> {
    const result: AccessInstallResult = { permissionsAdded: 0, rolesAdded: 0, linksAdded: 0 };
    const permissionIds = new Map<string, string>();
    for (const r of await driver.all("SELECT id, code FROM permissions")) permissionIds.set(String(r["code"]), String(r["id"]));
    for (const p of catalog.permissions) {
      const known = permissionIds.get(p.code);
      if (known === undefined) {
        const id = newId();
        await driver.run(
          "INSERT INTO permissions (id, code, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          [id, p.code, p.description, time, time],
        );
        permissionIds.set(p.code, id);
        result.permissionsAdded++;
      } else {
        await driver.run(
          "UPDATE permissions SET description = ?, updated_at = max(created_at, ?) WHERE id = ? AND description IS NOT ?",
          [p.description, time, known, p.description],
        );
      }
    }
    const roleIds = new Map<string, string>();
    for (const r of await driver.all("SELECT id, name FROM roles WHERE pharmacy_id = ?", [pharmacyId])) roleIds.set(String(r["name"]), String(r["id"]));
    const linked = new Set<string>();
    for (const r of await driver.all("SELECT role_id, permission_id FROM role_permissions WHERE pharmacy_id = ?", [pharmacyId])) {
      linked.add(`${String(r["role_id"])}|${String(r["permission_id"])}`);
    }
    for (const role of catalog.roles) {
      let roleId = roleIds.get(role.name);
      const created = roleId === undefined;
      if (roleId === undefined) {
        roleId = newId();
        await driver.run(
          "INSERT INTO roles (id, pharmacy_id, name, description, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
          [roleId, pharmacyId, role.name, role.description, time, time],
        );
        result.rolesAdded++;
      }
      if (!created && role.alwaysComplete !== true) continue; // keep what the owner chose for an existing role
      for (const code of role.permissions) {
        const permissionId = permissionIds.get(code);
        if (permissionId === undefined || linked.has(`${roleId}|${permissionId}`)) continue;
        await driver.run(
          "INSERT INTO role_permissions (id, pharmacy_id, role_id, permission_id, created_at) VALUES (?, ?, ?, ?, ?)",
          [newId(), pharmacyId, roleId, permissionId, time],
        );
        linked.add(`${roleId}|${permissionId}`);
        result.linksAdded++;
      }
    }
    return result;
  }

  /**
   * Task 2.8.2.5.3. One write transaction for a named method, so the change and its audit event commit or roll back together.
   * Must be called inside `exclusive`.
   */
  async function inOwnTransaction<T>(work: () => Promise<T>, refused?: (error: unknown) => Promise<void>): Promise<T> {
    await driver.exec("BEGIN IMMEDIATE");
    try {
      const result = await work();
      await commit();
      return result;
    } catch (error) {
      await rollback();
      // Task 2.8.2.5.4: a refusal is recorded AFTER the rollback, in its own transaction (2.8.2.4). `refused` never throws.
      if (refused) await refused(error);
      throw error;
    }
  }

  /** Task 2.8.3.2. One batch per read: the connection is free between batches. */
  async function verifyChain(scope: Scope, o: AuditVerifyOptions = {}): Promise<AuditVerification> {
    if (verifiers.length === 0) throw new StorageError("invalid", "audit signer is not configured");
    const batchSize = o.batchSize ?? AUDIT_VERIFY_DEFAULT_BATCH;
    const maxIssues = o.maxIssues ?? AUDIT_VERIFY_DEFAULT_MAX_ISSUES;
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) throw new StorageError("invalid", "batchSize must be 1..1000");
    if (!Number.isSafeInteger(maxIssues) || maxIssues < 1) throw new StorageError("invalid", "maxIssues must be an integer >= 1");
    if (typeof scope?.pharmacyId !== "string" || scope.pharmacyId.length === 0) throw new StorageError("invalid", "pharmacyId is required");
    // Task 2.8.3.3. Read before the scan, so the row at the checkpoint's seq can be noted while its batch goes by.
    let status: AuditCheckpointStatus = "unavailable";
    let checkpoint: AuditCheckpoint | null = null;
    if (checkpoints !== undefined) {
      try {
        const raw = await checkpoints.get(scope.pharmacyId);
        if (raw === null) status = "none";
        else {
          checkpoint = parseAuditCheckpoint(raw);
          status = checkpoint === null ? "unreadable" : "match";
        }
      } catch {
        status = "unreadable"; // no cause is kept: it could carry what the store holds
      }
    }
    let hmacAtCheckpoint: string | null = null;
    const total = { checked: 0, signed: 0, unsigned: 0, issuesTotal: 0 };
    const issues: AuditChainIssue[] = [];
    let state: AuditChainState | undefined;
    let after = 0;
    let lastSeq = 0;
    let lastHmac: string | null = null;
    for (;;) {
      const rows = await run(scope, "BEGIN", (tx) => tx.list("audit_events", {
        where: { seq: { op: "gt", value: after } }, orderBy: [{ column: "seq" }], limit: batchSize,
      }), false, AUDIT_VERIFY_OPERATION);
      if (rows.length === 0) break;
      const chain = rows.map((r): AuditChainRow => ({
        id: r["id"] as string, pharmacyId: r["pharmacy_id"] as string, seq: r["seq"] as number, userId: r["user_id"] as string | null,
        action: r["action"] as string, entityType: r["entity_type"] as string | null, entityId: r["entity_id"] as string | null,
        outcome: r["outcome"] as AuditChainRow["outcome"], metadata: r["metadata"] as string | null, createdAt: r["created_at"] as number,
        createdBy: r["created_by"] as string | null, originDeviceId: r["origin_device_id"] as string | null,
        prevHmac: r["prev_hmac"] as string | null, hmac: r["hmac"] as string | null, hmacVersion: r["hmac_version"] as number | null,
      }));
      const report = checkAuditChain(chain, verifiers, { pharmacyId: scope.pharmacyId, ...(state === undefined ? {} : { start: state }), maxIssues });
      total.checked += report.checked;
      total.signed += report.signed;
      total.unsigned += report.unsigned;
      total.issuesTotal += report.issuesTotal;
      for (const issue of report.issues) if (issues.length < maxIssues) issues.push(issue);
      state = report.next;
      if (checkpoint !== null) {
        const at = rows.find((r) => r["seq"] === checkpoint!.seq);
        if (at !== undefined) hmacAtCheckpoint = typeof at["hmac"] === "string" ? at["hmac"] : null;
      }
      const newest = Number(rows[rows.length - 1]!["seq"]);
      if (!Number.isSafeInteger(newest) || newest <= after) throw new StorageError("invalid", "audit rows are not in order of seq"); // cannot loop forever
      after = newest;
      lastSeq = newest;
      lastHmac = state.prevHmac;
      if (rows.length < batchSize) break;
    }
    if (checkpoint !== null) status = compareAuditCheckpoint(checkpoint, lastSeq, hmacAtCheckpoint);
    const chainOk = total.issuesTotal === 0;
    // A broken chain is never blessed: the checkpoint only moves forward over a chain that checked out.
    if (chainOk && (status === "none" || status === "match") && lastHmac !== null && lastSeq >= 1) {
      try {
        if (await advanceCheckpoint(scope.pharmacyId, lastSeq, lastHmac) && status === "none") status = "created";
      } catch (e) {
        try { options.onAuditFailure?.(toStorageError(e)); } catch { /* the result matters more */ }
      }
    }
    return { ok: chainOk && !AUDIT_CHECKPOINT_BAD.includes(status), checkpoint: status, ...total, firstIssue: issues[0] ?? null, issues, lastSeq, lastHmac };
  }

  return {
    createPharmacy: (values) => exclusive(async () => {
      const id = newId();
      const time = now();
      await driver.run(
        "INSERT INTO pharmacies (id, name, currency_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
        [id, checkValue(values.name), checkValue(values.currency_code), time, time],
      );
      return id;
    }),
    findUserForLogin: (username) => exclusive(async () => {
      const rows = await driver.all(
        "SELECT id, pharmacy_id, username, display_name, status, password_hash FROM users WHERE username = ? LIMIT 2",
        [checkValue(username)],
      );
      if (rows.length > 1) throw new StorageError("invalid", "username is not unique");
      const r = rows[0];
      if (!r) return undefined;
      return {
        id: String(r["id"]), pharmacyId: String(r["pharmacy_id"]), username: String(r["username"]),
        displayName: String(r["display_name"]), status: String(r["status"]), passwordHash: String(r["password_hash"]),
      };
    }),
    createSession: (v) => exclusive(async () => {
      const pharmacyId = checkValue(v.pharmacyId) as string;
      const userId = checkValue(v.userId) as string;
      const tokenHash = checkValue(v.tokenHash);
      const expiresAt = checkValue(v.expiresAt) as number;
      const id = newId();
      const time = now();
      // Task 2.8.2.5.3: the session and its event are ONE transaction. The event never contains the token hash.
      return inOwnTransaction(async () => {
        await driver.run(
          "INSERT INTO user_sessions (id, pharmacy_id, user_id, token_hash, expires_at, created_at, updated_at, created_by, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
          [id, pharmacyId, userId, tokenHash, expiresAt, time, time, userId, userId],
        );
        if (signer !== undefined) await appendAudit({ pharmacyId, userId }, sessionCreateEvent({ sessionId: id, expiresAt }));
        return id;
      });
    }),
    findSessionByTokenHash: (tokenHash) => exclusive(async () => {
      const rows = await driver.all(
        "SELECT s.id, s.pharmacy_id, s.user_id, s.expires_at, s.revoked_at, s.updated_at, u.status AS user_status " +
          "FROM user_sessions s JOIN users u ON u.pharmacy_id = s.pharmacy_id AND u.id = s.user_id WHERE s.token_hash = ?",
        [checkValue(tokenHash)],
      );
      const r = rows[0];
      if (!r) return undefined;
      return {
        id: String(r["id"]), pharmacyId: String(r["pharmacy_id"]), userId: String(r["user_id"]),
        expiresAt: Number(r["expires_at"]), revokedAt: r["revoked_at"] === null ? null : Number(r["revoked_at"]),
        lastActivityAt: Number(r["updated_at"]), userStatus: String(r["user_status"]),
      };
    }),
    touchSession: (pharmacyId, sessionId) => exclusive(async () => {
      await driver.run(
        'UPDATE user_sessions SET updated_at = max(created_at, ?), updated_by = user_id WHERE pharmacy_id = ? AND id = ? AND revoked_at IS NULL',
        [now(), checkValue(pharmacyId), checkValue(sessionId)],
      );
    }),
    revokeSession: (pharmacyId, sessionId) => exclusive(async () => {
      const pharmacy = checkValue(pharmacyId) as string;
      const session = checkValue(sessionId) as string;
      const time = now();
      // Task 2.8.2.5.3: sign-out and expiry both end here. The event is written only if this call really revoked the session.
      return inOwnTransaction(async () => {
        const open = (await driver.all(
          "SELECT user_id FROM user_sessions WHERE pharmacy_id = ? AND id = ? AND revoked_at IS NULL",
          [pharmacy, session],
        ))[0];
        if (!open) return false;
        const { changes } = await driver.run(
          "UPDATE user_sessions SET revoked_at = ?, updated_at = max(created_at, ?), updated_by = user_id WHERE pharmacy_id = ? AND id = ? AND revoked_at IS NULL",
          [time, time, pharmacy, session],
        );
        if (changes === 0) return false;
        if (signer !== undefined) await appendAudit({ pharmacyId: pharmacy, userId: String(open["user_id"]) }, sessionRevokeEvent({ sessionId: session }));
        return true;
      });
    }),
    revokeUserSessions: (pharmacyId, userId) => exclusive(async () => {
      const pharmacy = checkValue(pharmacyId) as string;
      const user = checkValue(userId) as string;
      const time = now();
      // Task 2.8.2.5.3: ONE event with the count, written only if at least one session was open.
      return inOwnTransaction(async () => {
        const { changes } = await driver.run(
          "UPDATE user_sessions SET revoked_at = ?, updated_at = max(created_at, ?), updated_by = user_id WHERE pharmacy_id = ? AND user_id = ? AND revoked_at IS NULL",
          [time, time, pharmacy, user],
        );
        if (changes > 0 && signer !== undefined) {
          await appendAudit({ pharmacyId: pharmacy, userId: user }, sessionRevokeAllEvent({ userId: user, revokedCount: changes }));
        }
        return changes;
      });
    }),
    recordLoginAttempt: (v) => exclusive(async () => {
      const pharmacyId = checkValue(v.pharmacyId) as string;
      const userId = checkValue(v.userId) as string;
      const username = checkValue(v.username);
      const succeeded = v.succeeded ? true : false;
      const time = now();
      // Task 2.8.2.5.4: the attempt row and its event (login.succeeded / login.failed) are ONE transaction. The event holds the
      // user id and the outcome only: never the username, a password or a hash. An account lock is computed from these rows by
      // the login guard and is not stored, so a lock has no separate write to record here.
      await inOwnTransaction(async () => {
        await driver.run(
          "INSERT INTO login_attempts (id, pharmacy_id, user_id, username, succeeded, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [newId(), pharmacyId, userId, username, succeeded ? 1 : 0, time, userId],
        );
        if (signer !== undefined) await appendAudit({ pharmacyId, userId }, loginAttemptEvent({ userId, succeeded }));
      }, (error) => recordRefusal({ pharmacyId, userId }, error, undefined, { action: "operation.failed", entityType: "user", entityId: userId }, false));
    }),
    recentLoginAttempts: (pharmacyId, userId, limit) => exclusive(async () => {
      if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new StorageError("invalid", "limit must be 1..1000");
      const rows = await driver.all(
        "SELECT succeeded, created_at FROM login_attempts WHERE pharmacy_id = ? AND user_id = ? ORDER BY rowid DESC LIMIT ?",
        [checkValue(pharmacyId), checkValue(userId), limit],
      );
      return rows.map((r) => ({ succeeded: Number(r["succeeded"]) === 1, at: Number(r["created_at"]) }));
    }),
    replacePasswordHash: (pharmacyId, userId, passwordHash) =>
      run({ pharmacyId, userId }, "BEGIN IMMEDIATE", async (tx) => {
        await tx.update("users", userId, { password_hash: checkValue(passwordHash) });
        // Task 2.8.2.5.5: the replacement and its event are ONE transaction. The event holds the user id only, never a hash.
        if (signer !== undefined) await tx.audit(passwordReplaceEvent({ userId }));
      }, true),
    permissionsOf: (pharmacyId, userId) => exclusive(async () => (await grantedTo(checkValue(pharmacyId) as string, checkValue(userId) as string)) ?? new Set<string>()),
    hasAnyUser: () => exclusive(async () => (await driver.all("SELECT 1 AS x FROM users LIMIT 1")).length > 0),
    installAccessControl: (pharmacyId, catalog) => exclusive(async () => {
      checkValue(pharmacyId);
      checkCatalog(catalog);
      await driver.exec("BEGIN IMMEDIATE");
      try {
        if ((await driver.all("SELECT 1 AS x FROM pharmacies WHERE id = ?", [pharmacyId])).length === 0) {
          throw new StorageError("not_found", "pharmacy not found");
        }
        const result = await installAccess(pharmacyId, catalog, now());
        // Task 2.8.2.5.2: the event is written in this same transaction. If it fails, the install is rolled back with it.
        if (signer !== undefined) await appendAudit({ pharmacyId }, accessInstallEvent({ pharmacyId, counts: result }));
        await commit();
        return result;
      } catch (error) {
        await rollback();
        throw error;
      }
    }),
    setupFirstOwner: (values) => exclusive(async () => {
      const name = checkValue(values.pharmacy.name);
      const currency = checkValue(values.pharmacy.currency_code);
      const username = checkValue(values.owner.username);
      const displayName = checkValue(values.owner.display_name);
      const passwordHash = checkValue(values.owner.password_hash);
      const time = now();
      if (values.access) {
        checkCatalog(values.access);
        if (!values.access.roles.some((r) => r.name === "owner" && r.alwaysComplete === true)) {
          throw new StorageError("invalid", "the access catalog needs an owner role marked alwaysComplete");
        }
      }
      const ids = { pharmacyId: newId(), userId: newId(), roleId: newId() };
      await driver.exec("BEGIN IMMEDIATE");
      try {
        if ((await driver.all("SELECT 1 AS x FROM users LIMIT 1")).length > 0) {
          throw new StorageError("already_setup", "setup was already completed");
        }
        await driver.run(
          "INSERT INTO pharmacies (id, name, currency_code, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
          [ids.pharmacyId, name, currency, time, time],
        );
        await driver.run(
          "INSERT INTO users (id, pharmacy_id, username, display_name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
          [ids.userId, ids.pharmacyId, username, displayName, passwordHash, time, time],
        );
        await driver.run(
          "INSERT INTO roles (id, pharmacy_id, name, created_at, updated_at) VALUES (?, ?, 'owner', ?, ?)",
          [ids.roleId, ids.pharmacyId, time, time],
        );
        await driver.run(
          "INSERT INTO user_roles (id, pharmacy_id, user_id, role_id, created_at) VALUES (?, ?, ?, ?, ?)",
          [newId(), ids.pharmacyId, ids.userId, ids.roleId, time],
        );
        const access = values.access ? await installAccess(ids.pharmacyId, values.access, time) : null;
        // Task 2.8.2.5.2: ONE event for the whole setup, in this same transaction (rolled back together with it).
        // The new owner is the actor: nobody else exists yet. Only counts go into the event, never the name or the hash.
        if (signer !== undefined) await appendAudit({ pharmacyId: ids.pharmacyId, userId: ids.userId }, ownerSetupEvent({ userId: ids.userId, access }));
        await commit();
        return ids;
      } catch (error) {
        await rollback();
        throw error;
      }
    }),
    read: (scope, work, operation) => run(scope, "BEGIN", ({ get, list: l, can, require }) => work({ get, list: l, can, require }), false, operation),
    transaction: (scope, work, operation) => run(scope, "BEGIN IMMEDIATE", work, false, operation),
    verifyAuditChain: (scope, o) => verifyChain(scope, o),
    close: async () => {
      if (closed) return;
      const done = exclusive(() => driver.close());
      closed = true;
      await done;
    },
  };
}
