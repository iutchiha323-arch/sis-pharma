// Task 3.16.5. The rules for opening the LOCAL database in a browser (SQLite WASM). Pure: the browser's globals are passed in, so Node tests can
// play every browser. What this file decides, and what it does not claim:
// - The web database is a PLAIN SQLite file kept by the browser (no SQLCipher, no key). Nothing here says it is encrypted
//   (docs/SPEC.md rule 10, docs/db/DATABASE-ARCHITECTURE.md decision 4). The limits notice says so to the person (packages/ui/src/web-platform.ts).
// - No key is ever made or kept for it: the web secret vault refuses database keys, audit keys and checkpoints (task 3.16.3).
//   So the web opens `openStorage` WITHOUT an audit signer and WITHOUT checkpoints: no audit row is written there until stage 13.
// - Only ONE page may hold the database at a time (a Web Lock). A second window gets `in_use_elsewhere` and never touches the file.
// - A browser that lacks what SQLite WASM needs is refused with the list of what is missing, before anything is opened.
import type { SqlDriver } from "./storage.ts";

export const WEB_STORAGE_PROBLEMS = ["insecure_context", "no_webassembly", "no_shared_memory", "not_isolated", "no_file_system", "no_locks"] as const;
export type WebStorageProblem = (typeof WEB_STORAGE_PROBLEMS)[number];

/** What the browser offers. Each flag is a plain yes or no read from the global object; none is a proof that the database works. */
export interface WebEnvironment {
  /** HTTPS or localhost. Without it the browser hides most of the features below. */
  readonly secureContext: boolean;
  readonly webAssembly: boolean;
  readonly sharedArrayBuffer: boolean;
  /** The page is served with the COOP and COEP headers; SharedArrayBuffer needs it. */
  readonly crossOriginIsolated: boolean;
  /** The browser's private file system (OPFS), where the database file lives. */
  readonly originPrivateFileSystem: boolean;
  /** Web Locks, used to keep a second window away from the file. */
  readonly locks: boolean;
}

function read(target: unknown, name: string): unknown {
  try {
    return (typeof target === "object" && target !== null) || typeof target === "function" ? (target as Record<string, unknown>)[name] : undefined;
  } catch {
    return undefined; // a blocked or throwing property counts as missing
  }
}

/** The environment of a global object (pass `globalThis`). Anything that is missing, blocked or odd counts as NOT available. Never throws. */
export function webEnvironmentOf(scope: unknown): WebEnvironment {
  const navigator = read(scope, "navigator");
  return Object.freeze({
    secureContext: read(scope, "isSecureContext") === true,
    webAssembly: typeof read(scope, "WebAssembly") === "object" && read(scope, "WebAssembly") !== null,
    sharedArrayBuffer: typeof read(scope, "SharedArrayBuffer") === "function",
    crossOriginIsolated: read(scope, "crossOriginIsolated") === true,
    originPrivateFileSystem: typeof read(read(navigator, "storage"), "getDirectory") === "function",
    locks: typeof read(read(navigator, "locks"), "request") === "function",
  });
}

/** What is missing, in a fixed order. Empty means the browser has everything SQLite WASM needs (it still may fail to open: that is `open_failed`). */
export function webStorageProblems(environment: WebEnvironment): WebStorageProblem[] {
  const problems: WebStorageProblem[] = [];
  if (!environment.secureContext) problems.push("insecure_context");
  if (!environment.webAssembly) problems.push("no_webassembly");
  if (!environment.sharedArrayBuffer) problems.push("no_shared_memory");
  if (!environment.crossOriginIsolated) problems.push("not_isolated");
  if (!environment.originPrivateFileSystem) problems.push("no_file_system");
  if (!environment.locks) problems.push("no_locks");
  return problems;
}

export type WebDatabaseErrorCode = "invalid_name" | "unsupported_environment" | "in_use_elsewhere" | "open_failed";

export class WebDatabaseError extends Error {
  readonly code: WebDatabaseErrorCode;
  /** Only for `unsupported_environment`: what the browser lacks. Fixed codes, never a value of the page. */
  readonly problems: readonly WebStorageProblem[];
  constructor(code: WebDatabaseErrorCode, problems: readonly WebStorageProblem[] = []) {
    super(`web database error: ${code}`); // fixed text: no file name, no browser message
    this.name = "WebDatabaseError";
    this.code = code;
    this.problems = problems;
  }
}

/** The part of the browser's Web Locks that is used. */
export interface WebLockManager {
  request(name: string, options: { readonly mode: "exclusive"; readonly ifAvailable: true }, callback: (lock: unknown) => Promise<void>): Promise<unknown>;
}

/** The browser's lock manager, or null. Never throws. */
export function webLocksOf(scope: unknown): WebLockManager | null {
  const locks = read(read(scope, "navigator"), "locks");
  if (typeof read(locks, "request") !== "function") return null;
  return { request: (name, options, callback) => (locks as WebLockManager).request(name, options, callback) };
}

export interface DatabaseLock {
  /** Gives the database back. Safe to call twice. */
  release(): void;
}

/** Same rule as the database name of the secret vault, plus: it starts with a letter or digit (never `.` or `..`). */
const DATABASE_FORMAT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,89}$/;

/**
 * Takes the lock of this database for as long as the page keeps it open. If another page of the same browser already holds it,
 * this fails with `in_use_elsewhere` at once (it never waits). `locks` null means the browser has no Web Locks.
 */
export function holdDatabaseLock(locks: WebLockManager | null, database: string): Promise<DatabaseLock> {
  if (!DATABASE_FORMAT.test(database)) return Promise.reject(new WebDatabaseError("invalid_name"));
  if (locks === null) return Promise.reject(new WebDatabaseError("unsupported_environment", ["no_locks"]));
  return new Promise<DatabaseLock>((resolve, reject) => {
    let give: () => void = () => undefined;
    const held = new Promise<void>((done) => { give = done; });
    let settled = false;
    locks
      .request(`sis.database.${database}`, { mode: "exclusive", ifAvailable: true }, async (lock) => {
        settled = true;
        if (lock === null || lock === undefined) { reject(new WebDatabaseError("in_use_elsewhere")); return; }
        resolve({ release: () => give() });
        await held; // the lock stays until release()
      })
      .catch(() => { if (!settled) reject(new WebDatabaseError("open_failed")); });
  });
}

export interface OpenWebDriverOptions {
  /** The SQLite file name, e.g. `sis-pharma.db`. */
  database: string;
  environment: WebEnvironment;
  locks: WebLockManager | null;
  /** Opens the browser's SQLite WASM. It is only called after the checks and the lock. */
  connect(): Promise<SqlDriver>;
}

/**
 * Opens the web database: checks the browser, takes the one-page lock, opens it and proves it answers.
 * The driver it returns gives the lock back when it is closed. On any failure the lock is given back and nothing stays open.
 * No key is applied: this driver is plain SQLite.
 */
export async function openWebDriver(o: OpenWebDriverOptions): Promise<SqlDriver> {
  if (typeof o.database !== "string" || !DATABASE_FORMAT.test(o.database)) throw new WebDatabaseError("invalid_name");
  const problems = webStorageProblems(o.environment);
  if (problems.length > 0) throw new WebDatabaseError("unsupported_environment", problems);
  const lock = await holdDatabaseLock(o.locks, o.database);

  let driver: SqlDriver;
  try {
    driver = await o.connect();
  } catch {
    lock.release();
    throw new WebDatabaseError("open_failed"); // the browser's own message is dropped on purpose
  }
  try {
    const version = (await driver.all("SELECT sqlite_version() AS v"))[0]?.["v"];
    if (typeof version !== "string" || version === "") throw new Error("no answer");
  } catch {
    await driver.close().catch(() => undefined);
    lock.release();
    throw new WebDatabaseError("open_failed");
  }

  let closed = false;
  return {
    exec: (sql) => driver.exec(sql),
    all: (sql, params) => driver.all(sql, params),
    run: (sql, params) => driver.run(sql, params),
    close: async () => {
      if (closed) return;
      closed = true;
      try {
        await driver.close();
      } finally {
        lock.release();
      }
    },
  };
}

/**
 * Asks the browser not to delete this site's data when it is short of space. Best effort: it returns whether the data IS marked
 * persistent now, and never throws. A browser may refuse, and the person can still clear the data by hand (the notice says so).
 */
export async function requestPersistentStorage(scope: unknown): Promise<boolean> {
  try {
    const storage = read(read(scope, "navigator"), "storage") as { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean> } | undefined;
    if (storage === undefined || storage === null) return false;
    if (typeof storage.persisted === "function" && (await storage.persisted()) === true) return true;
    return typeof storage.persist === "function" ? (await storage.persist()) === true : false;
  } catch {
    return false;
  }
}
