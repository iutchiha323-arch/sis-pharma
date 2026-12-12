// Task 2.9.1.2. The one place that knows the NAME and the FORMAT of every secret the app keeps on the device.
// Pure: no platform, no database, no clock. The raw store is passed in (on Android: expo-secure-store, Keystore-backed; task 2.9.1.3).
// Rules (docs/security/SECRETS-INVENTORY.md): names are built here and never anywhere else; the four names that exist today never change
// (renaming `dbkey.<db>` would leave every existing database without its key); a value of the wrong format is refused and never replaced;
// a database key or an audit key is never overwritten or deleted by this interface; no error carries a value, a name or the platform's own message.
import { parseAuditCheckpoint } from "./audit-checkpoint.ts";

export const SECRET_KINDS = ["db_key", "audit_key", "audit_checkpoint", "session_token"] as const;
export type SecretKind = (typeof SECRET_KINDS)[number];

/** Which secret, exactly. `database` is the SQLite file name, e.g. `sis-pharma.db`. */
export type SecretRef =
  | { kind: "db_key"; database: string }
  | { kind: "audit_key"; database: string }
  | { kind: "audit_checkpoint"; database: string; pharmacyId: string }
  | { kind: "session_token" };

export type SecretVaultErrorCode =
  | "invalid_name"      // the reference is malformed (a bug of the caller)
  | "invalid_value"     // the value has the wrong format, or the stored value is damaged
  | "store_failed"      // the platform store threw
  | "readback_mismatch" // what was written is not what reads back
  | "already_exists"    // a database key or an audit key exists and is different: never replaced here
  | "not_allowed";      // deleting a database key or an audit key

export class SecretVaultError extends Error {
  readonly code: SecretVaultErrorCode;
  constructor(code: SecretVaultErrorCode) {
    super(`secret vault error: ${code}`); // never include a value, a name or the platform's message
    this.name = "SecretVaultError";
    this.code = code;
  }
}

/** The platform store: plain text values under plain names. `get` returns null/undefined if nothing is stored. */
export interface RawSecretStore {
  get(name: string): Promise<string | null | undefined>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

export interface SecretVault {
  /** The stored value, or null if there is none. Throws `invalid_value` if what is stored is damaged (it is never replaced). */
  get(ref: SecretRef): Promise<string | null>;
  /** Writes and reads back. A database key or an audit key that already exists with another value throws `already_exists`. */
  set(ref: SecretRef, value: string): Promise<void>;
  /** Only for the session token and the audit checkpoint. Safe if nothing is stored. */
  delete(ref: SecretRef): Promise<void>;
}

// Names use only what SecureStore accepts: letters, digits, `.`, `-`, `_`.
const DATABASE_FORMAT = /^[A-Za-z0-9._-]{1,90}$/; // at most 90, so `auditcp.<database>` stays inside the 100 of createKeyedCheckpointStore
const PHARMACY_FORMAT = /^[A-Za-z0-9-]{1,64}$/; // same rule as auditCheckpointKey
const KEY_FORMAT = /^[0-9a-f]{64}$/;
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

const fail = (code: SecretVaultErrorCode): SecretVaultError => new SecretVaultError(code);

function part(format: RegExp, value: unknown): string {
  if (typeof value !== "string" || !format.test(value)) throw fail("invalid_name");
  return value;
}

/** The name under which the platform store keeps this secret. Throws `invalid_name` for a bad reference. */
export function secretName(ref: SecretRef): string {
  if (typeof ref !== "object" || ref === null) throw fail("invalid_name");
  switch (ref.kind) {
    case "db_key": return `dbkey.${part(DATABASE_FORMAT, ref.database)}`;
    case "audit_key": return `auditkey.${part(DATABASE_FORMAT, ref.database)}`;
    case "audit_checkpoint": return `auditcp.${part(DATABASE_FORMAT, ref.database)}.${part(PHARMACY_FORMAT, ref.pharmacyId)}`;
    case "session_token": return "sis.session";
    default: throw fail("invalid_name");
  }
}

/** True if `value` has the exact format of this kind of secret. Never throws. */
export function isValidSecretValue(kind: SecretKind, value: unknown): boolean {
  if (typeof value !== "string") return false;
  switch (kind) {
    case "db_key":
    case "audit_key": return KEY_FORMAT.test(value) && !/^0+$/.test(value);
    case "session_token": return TOKEN_FORMAT.test(value);
    case "audit_checkpoint": return parseAuditCheckpoint(value) !== null;
    default: return false;
  }
}

/** The kinds whose value changes during normal use. A database key and an audit key do not: losing one loses the data it protects. */
const REPLACEABLE: ReadonlySet<SecretKind> = new Set<SecretKind>(["session_token", "audit_checkpoint"]);

async function guarded<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch {
    throw fail("store_failed"); // the platform's error is dropped on purpose
  }
}

export function createSecretVault(store: RawSecretStore): SecretVault {
  const read = async (name: string): Promise<string | null> => (await guarded(() => store.get(name))) ?? null;
  return {
    async get(ref) {
      const name = secretName(ref);
      const raw = await read(name);
      if (raw === null) return null;
      if (!isValidSecretValue(ref.kind, raw)) throw fail("invalid_value");
      return raw;
    },
    async set(ref, value) {
      const name = secretName(ref);
      if (!isValidSecretValue(ref.kind, value)) throw fail("invalid_value"); // before anything touches the store
      if (!REPLACEABLE.has(ref.kind)) {
        const existing = await read(name);
        if (existing !== null) {
          if (existing === value) return;
          throw fail("already_exists"); // also when the stored value is damaged: an unreadable key is never overwritten
        }
      }
      await guarded(() => store.set(name, value));
      if ((await read(name)) !== value) throw fail("readback_mismatch");
    },
    async delete(ref) {
      const name = secretName(ref);
      if (!REPLACEABLE.has(ref.kind)) throw fail("not_allowed");
      await guarded(() => store.delete(name));
    },
  };
}
