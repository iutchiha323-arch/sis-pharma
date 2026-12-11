// The event a caller hands to `tx.audit()` (task 2.8.2.3), checked before anything is written.
// Pure: no database, no key. Who did it (user, device) and when are NOT given by the caller: the storage layer takes them
// from the scope and the clock, so an event cannot claim to come from someone else.
import { StorageError } from "./errors.ts";
import { AUDIT_OUTCOMES, type AuditOutcome } from "./audit-canonical.ts";

export interface AuditEvent {
  /** What happened, e.g. "sale.create", "login.failed". Lowercase letters, digits, "_" and "."; starts with a letter; up to 64 characters. */
  action: string;
  /** The kind of record it is about, e.g. "sale". Lowercase letters, digits and "_". Required if `entityId` is given. */
  entityType?: string | null;
  /** The id of that record (printable ASCII, no spaces, up to 64 characters). */
  entityId?: string | null;
  /** Default "success". "failure" and "denied" are written by task 2.8.2.4. */
  outcome?: AuditOutcome;
  /** A plain object, stored as JSON text (up to 16384 characters). NEVER put passwords, hashes, tokens or keys in it. */
  metadata?: Record<string, unknown> | null;
}

/** What `tx.audit()` returns about the row it wrote. */
export interface AuditReceipt {
  id: string;
  seq: number;
  hmac: string;
}

/** The event after checking: every optional field is explicit and `metadata` is the exact text that will be stored and signed. */
export interface NormalizedAuditEvent {
  action: string;
  entityType: string | null;
  entityId: string | null;
  outcome: AuditOutcome;
  metadata: string | null;
}

export const AUDIT_METADATA_MAX_CHARS = 16384;

const ACTION = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$/;
const ENTITY_TYPE = /^[a-z][a-z0-9_]*$/;
const ENTITY_ID = /^[\x21-\x7e]+$/;

// Messages never contain field values: they may hold personal or pharmacy data.
const bad = (what: string): StorageError => new StorageError("invalid", `invalid audit event: ${what}`);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/** Throws StorageError("invalid") for a malformed event. Returns the event in the exact form that is stored. */
export function normalizeAuditEvent(event: AuditEvent): NormalizedAuditEvent {
  if (typeof event !== "object" || event === null) throw bad("event must be an object");
  const { action, entityType = null, entityId = null, outcome = "success", metadata = null } = event;
  if (typeof action !== "string" || action.length > 64 || !ACTION.test(action)) throw bad("action");
  if (entityType !== null && (typeof entityType !== "string" || entityType.length > 64 || !ENTITY_TYPE.test(entityType))) throw bad("entityType");
  if (entityId !== null && (typeof entityId !== "string" || entityId.length > 64 || !ENTITY_ID.test(entityId))) throw bad("entityId");
  if (entityId !== null && entityType === null) throw bad("entityId needs entityType");
  if (!AUDIT_OUTCOMES.includes(outcome)) throw bad("outcome");
  let json: string | null = null;
  if (metadata !== null) {
    if (!isPlainObject(metadata)) throw bad("metadata must be a plain object");
    let text: string | undefined;
    try {
      text = JSON.stringify(metadata);
    } catch {
      throw bad("metadata cannot be turned into JSON"); // circular reference, BigInt, a throwing toJSON...
    }
    if (typeof text !== "string") throw bad("metadata cannot be turned into JSON");
    if (text.length > AUDIT_METADATA_MAX_CHARS) throw bad("metadata is too large");
    json = text;
  }
  return { action, entityType, entityId, outcome, metadata: json };
}
