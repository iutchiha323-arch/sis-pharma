// Task 3.18.4.1. The TypeScript side of the five Rust commands of the Windows app (apps/windows/app/src/commands.rs):
// db_open, db_exec, db_query, db_run, db_close. This file turns them into the same `SqlDriver` the storage layer already uses.
// Pure: the function that talks to Tauri (`invoke`) is passed in, so Node tests can play Rust. Nothing here imports Tauri.
// What this file decides, and what it does not claim:
// - The page never sends a key or a file path (Rust owns both, tasks 3.18.2 and 3.18.3), and this driver has no way to: the only
//   arguments it ever sends are `sql` and `params`. It never applies a key and never reads `PRAGMA cipher_version` itself:
//   `db_open` already proved that SQLCipher is really in the program and that the key opens the file.
// - Parameters are checked BEFORE they are sent: Tauri turns NaN and Infinity into null on the way, which would store a NULL
//   without any error. Anything but null, a string or a finite number is refused here with `invalid_parameter`.
// - Replies are checked too: a reply of the wrong shape becomes `bad_reply`, never a guess.
// - Calls run one at a time, in the order they were made (a transaction is BEGIN ... COMMIT sent as separate calls on one connection).
// - Errors carry a fixed code. The only text taken from Rust is the SQLite message of a `sql` error (cut to 300 characters), because
//   `toStorageError` reads constraint and rule names from it. The text of any other error, and any error thrown by Tauri itself, is dropped.
// Not verified: nothing here ran against the real Rust commands or a real window (that is 3.18.5).
import type { SqlDriver, SqlValue } from "./storage.ts";

/** The part of Tauri that is used: `invoke` of `@tauri-apps/api/core`. */
export type WindowsInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

/** The five commands, exactly as registered in main.rs. */
export const WINDOWS_DB_COMMANDS = Object.freeze({ open: "db_open", exec: "db_exec", query: "db_query", run: "db_run", close: "db_close" } as const);

/** The codes Rust sends (`DbError::code`). */
export const WINDOWS_RUST_ERROR_CODES = [
  "not_open", "already_open", "key_store_not_ready", "key_missing", "key_store_failed", "key_invalid", "cipher_unavailable", "wrong_key",
  "open_failed", "forbidden_statement", "invalid_parameter", "unsupported_value", "duplicate_column", "busy", "sql", "internal",
] as const;
export type WindowsRustErrorCode = (typeof WINDOWS_RUST_ERROR_CODES)[number];

/** Codes made by this file: Tauri failed (not inside Tauri, command missing, window gone) or Rust answered with something unexpected. */
export type WindowsDbErrorCode = WindowsRustErrorCode | "bridge_failed" | "bad_reply";

const RUST_CODES: ReadonlySet<string> = new Set(WINDOWS_RUST_ERROR_CODES);
const SQL_MESSAGE_LIMIT = 300;

export class WindowsDbError extends Error {
  readonly code: WindowsDbErrorCode;
  constructor(code: WindowsDbErrorCode, sqliteMessage?: string) {
    // `sql`: SQLite's own text (constraint and rule names, no row values). `busy`: the words SQLite uses. Everything else: fixed text.
    super(code === "sql" && sqliteMessage !== undefined ? sqliteMessage : code === "busy" ? "database is locked" : `windows database error: ${code}`);
    this.name = "WindowsDbError";
    this.code = code;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What Tauri rejects with when a command fails, as a fixed code. The original value is dropped on purpose. */
export function windowsErrorOf(rejection: unknown): WindowsDbError {
  if (rejection instanceof WindowsDbError) return rejection;
  if (isObject(rejection) && typeof rejection["code"] === "string" && RUST_CODES.has(rejection["code"])) {
    const code = rejection["code"] as WindowsRustErrorCode;
    const message = rejection["message"];
    if (code === "sql") return typeof message === "string" && message !== "" ? new WindowsDbError("sql", message.slice(0, SQL_MESSAGE_LIMIT)) : new WindowsDbError("bad_reply");
    return new WindowsDbError(code);
  }
  return new WindowsDbError("bridge_failed");
}

// A string with half of a surrogate pair cannot be sent as JSON text without a change: it is refused.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const wellFormed = (text: string): boolean => !LONE_SURROGATE.test(text);

function checkSql(sql: unknown): string {
  if (typeof sql !== "string" || sql === "" || !wellFormed(sql)) throw new WindowsDbError("invalid_parameter");
  return sql;
}

function checkParams(params: unknown): SqlValue[] {
  if (params === undefined) return [];
  if (!Array.isArray(params)) throw new WindowsDbError("invalid_parameter");
  const list: SqlValue[] = [];
  for (const value of params as unknown[]) {
    if (value === null) list.push(null);
    else if (typeof value === "string" && wellFormed(value)) list.push(value);
    else if (typeof value === "number" && Number.isFinite(value)) list.push(value);
    else throw new WindowsDbError("invalid_parameter"); // undefined, boolean, bigint, NaN, Infinity, object, array, symbol, function
  }
  return list;
}

function checkRows(reply: unknown): Record<string, unknown>[] {
  if (!Array.isArray(reply)) throw new WindowsDbError("bad_reply");
  for (const row of reply as unknown[]) {
    if (!isObject(row)) throw new WindowsDbError("bad_reply");
    for (const value of Object.values(row)) {
      if (!(value === null || typeof value === "string" || (typeof value === "number" && Number.isFinite(value)))) throw new WindowsDbError("bad_reply");
    }
  }
  return reply as Record<string, unknown>[];
}

function checkChanges(reply: unknown): number {
  const changes = isObject(reply) ? reply["changes"] : undefined;
  if (typeof changes !== "number" || !Number.isSafeInteger(changes) || changes < 0) throw new WindowsDbError("bad_reply");
  return changes;
}

const isEmptyReply = (reply: unknown): boolean => reply === null || reply === undefined;

export interface WindowsDriver extends SqlDriver {
  /** The SQLCipher version Rust reported at open (a non-empty text). Not a secret. */
  readonly cipherVersion: string;
}

export interface OpenWindowsDriverOptions {
  invoke: WindowsInvoke;
}

/**
 * Opens the encrypted database of the Windows app through the five commands. Rust makes or reads the key (Windows Credential Manager),
 * chooses the file and applies the key; this only asks. On any failure nothing stays open and the error has a fixed code
 * (`key_missing`, `wrong_key`, `cipher_unavailable`, ... or `bridge_failed` outside Tauri).
 */
export async function openWindowsDriver(o: OpenWindowsDriverOptions): Promise<WindowsDriver> {
  const invoke = o.invoke;
  if (typeof invoke !== "function") throw new WindowsDbError("bridge_failed");

  const call = async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
    try {
      return await (args === undefined ? invoke(command) : invoke(command, args));
    } catch (rejection) {
      throw windowsErrorOf(rejection);
    }
  };

  const reply = await call(WINDOWS_DB_COMMANDS.open);
  const version = isObject(reply) ? reply["cipherVersion"] : undefined;
  if (typeof version !== "string" || version === "" || version.length > 64) {
    await call(WINDOWS_DB_COMMANDS.close).catch(() => undefined); // the database may be open now: do not leave it so
    throw new WindowsDbError("bad_reply");
  }

  // One call at a time, in the order they were made. A failed call does not stop the ones after it.
  let tail: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work);
    tail = next.catch(() => undefined);
    return next;
  };

  let closing: Promise<void> | null = null;
  const refuseWhenClosed = (): void => {
    if (closing !== null) throw new WindowsDbError("not_open"); // no call is sent after close
  };

  return {
    cipherVersion: version,
    exec: async (sql) => {
      refuseWhenClosed();
      const text = checkSql(sql);
      await inOrder(async () => {
        if (!isEmptyReply(await call(WINDOWS_DB_COMMANDS.exec, { sql: text }))) throw new WindowsDbError("bad_reply");
      });
    },
    all: async (sql, params) => {
      refuseWhenClosed();
      const text = checkSql(sql);
      const values = checkParams(params);
      return inOrder(async () => checkRows(await call(WINDOWS_DB_COMMANDS.query, { sql: text, params: values })));
    },
    run: async (sql, params) => {
      refuseWhenClosed();
      const text = checkSql(sql);
      const values = checkParams(params);
      return inOrder(async () => ({ changes: checkChanges(await call(WINDOWS_DB_COMMANDS.run, { sql: text, params: values })) }));
    },
    close: () => {
      // The first call closes; later calls wait for the same answer and never send a second db_close.
      closing ??= inOrder(async () => {
        if (!isEmptyReply(await call(WINDOWS_DB_COMMANDS.close))) throw new WindowsDbError("bad_reply");
      });
      return closing;
    },
  };
}
