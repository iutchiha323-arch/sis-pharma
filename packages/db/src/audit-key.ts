// Task 2.8.2.7. Loads (or, the very first time, creates) the key that signs the audit chain. Pure: the safe storage is passed in
// (on Android: SecureStore, Keystore-backed). TEMPORARY key source until task 2.9.1 moves keys and secrets to their final home.
// Rules: the key never reaches a log, an error message or a database row, and a NEW key is never created over signed rows,
// because rows signed by the lost key could never be verified again (task 2.8.3).
import type { SqlDriver } from "./storage.ts";
import type { KeyStore } from "./encryption.ts";

export type AuditKeyErrorCode = "key_missing" | "key_invalid";

export class AuditKeyError extends Error {
  readonly code: AuditKeyErrorCode;
  constructor(code: AuditKeyErrorCode) {
    super(`audit key error: ${code}`); // never include key material
    this.name = "AuditKeyError";
    this.code = code;
  }
}

export interface AuditKeyOptions {
  driver: SqlDriver;
  keyStore: KeyStore;
  randomBytes(length: number): Uint8Array;
}

/** Same shape as the database key: 32 random bytes as 64 lowercase hex characters, not all zeros. */
const KEY_FORMAT = /^[0-9a-f]{64}$/;
const validKey = (key: string): boolean => KEY_FORMAT.test(key) && !/^0+$/.test(key);

/**
 * True if `audit_events` already holds at least one signed row. Safe on an older database: no table, or a table
 * without the `hmac` column (before migration 0003), simply means "no signed rows".
 */
export async function hasSignedAuditRows(driver: SqlDriver): Promise<boolean> {
  const columns = await driver.all("PRAGMA table_info(audit_events)");
  if (!columns.some((c) => c["name"] === "hmac")) return false;
  return (await driver.all("SELECT 1 AS x FROM audit_events WHERE hmac IS NOT NULL LIMIT 1")).length > 0;
}

// Two calls at the same moment must not both create a key: the second would overwrite the first and rows would be signed by a lost key.
let queue: Promise<unknown> = Promise.resolve();

async function load(o: AuditKeyOptions): Promise<string> {
  const stored = await o.keyStore.get();
  if (stored !== null) {
    if (!validKey(stored)) throw new AuditKeyError("key_invalid"); // never replace a key we cannot read
    return stored;
  }
  if (await hasSignedAuditRows(o.driver)) throw new AuditKeyError("key_missing");
  const bytes = o.randomBytes(32);
  if (!(bytes instanceof Uint8Array) || bytes.length !== 32) throw new AuditKeyError("key_invalid");
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  if (!validKey(key)) throw new AuditKeyError("key_invalid");
  await o.keyStore.set(key);
  if ((await o.keyStore.get()) !== key) throw new AuditKeyError("key_invalid");
  return key;
}

/** The audit signing key as 64 lowercase hex characters. Creates and stores it only if none exists and no signed row exists. */
export function loadAuditKey(o: AuditKeyOptions): Promise<string> {
  const run = queue.then(() => load(o));
  queue = run.catch(() => undefined);
  return run;
}
