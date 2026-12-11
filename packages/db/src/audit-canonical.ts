// Canonical text of an audit row and the signer interface (task 2.8.2.2).
// Pure: no database, no key, no import of @sis/core. The HMAC itself is computed by an `AuditSigner` that the caller supplies
// (in production: createHmacSigner from @sis/core, wrapped with a key version; the key's safe storage is task 2.9.1).
// Writing rows is 2.8.2.3, checking the chain is 2.8.3. Nothing here touches storage.
import { StorageError } from "./errors.ts";

/** Signs a canonical audit text. `version` is stored as `hmac_version` so the key can be rotated later. */
export interface AuditSigner {
  /** Integer >= 1: identifies the key/scheme used. Never the key itself. */
  readonly version: number;
  /** HMAC-SHA-256 of the text (UTF-8) as 64 lowercase hex characters. */
  sign(text: string): string;
}

/** Version of the canonical TEXT format (not of the key). Changing the format means a new number here. */
export const AUDIT_TEXT_FORMAT = 1;
const FORMAT_TAG = `sis-audit/${AUDIT_TEXT_FORMAT}|`;

export const AUDIT_OUTCOMES = ["success", "failure", "denied"] as const;
export type AuditOutcome = (typeof AUDIT_OUTCOMES)[number];

/**
 * The fields that are signed, exactly as stored in `audit_events`. `hmac` itself is not part of the text.
 * `row_version` is not signed: the table is append-only, so it never leaves its default of 1.
 * `metadata` is the JSON TEXT exactly as written to the column (the caller must sign what it stores, byte for byte).
 */
export interface AuditRowFields {
  id: string;
  pharmacyId: string;
  seq: number;
  userId: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  outcome: AuditOutcome;
  metadata: string | null;
  createdAt: number;
  createdBy: string | null;
  originDeviceId: string | null;
  /** `hmac` of the previous row of the same pharmacy, or null for the first signed row. */
  prevHmac: string | null;
  /** Version of the signer that signs this row. Part of the text, so it cannot be changed without breaking the signature. */
  hmacVersion: number;
}

const HEX64 = /^[0-9a-f]{64}$/;
// A lone surrogate cannot be encoded as UTF-8: it would be silently replaced and two different strings would sign the same.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const encoder = new TextEncoder();

// Messages never contain field values: they may hold personal or pharmacy data.
const bad = (what: string) => new StorageError("invalid", `invalid audit field: ${what}`);

function text(name: string, value: string, optional: false): string;
function text(name: string, value: string | null, optional: true): string;
function text(name: string, value: string | null, optional: boolean): string {
  if (value === null) {
    if (!optional) throw bad(`${name} is required`);
    return "N"; // NULL: a marker that no length-prefixed string can produce, so NULL never equals an empty string
  }
  if (typeof value !== "string") throw bad(`${name} must be text`);
  if (LONE_SURROGATE.test(value)) throw bad(`${name} is not valid unicode`);
  // Length in UTF-8 BYTES, so any implementation on any platform reaches the same text.
  return `S${encoder.encode(value).length}:${value}`;
}

function integer(name: string, value: number, min: number): string {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min) throw bad(`${name} must be an integer >= ${min}`);
  return `I${value};`;
}

/**
 * The exact text that is signed for one audit row. Fixed field order, every text field length-prefixed
 * (so no value can imitate a boundary), NULL distinct from the empty string, integers in plain decimal.
 * Throws StorageError("invalid") for a malformed field. The result is deterministic and identical on every platform.
 */
export function canonicalAuditText(row: AuditRowFields): string {
  if (!AUDIT_OUTCOMES.includes(row.outcome)) throw bad("outcome");
  if (row.prevHmac !== null && !(typeof row.prevHmac === "string" && HEX64.test(row.prevHmac))) throw bad("prevHmac must be 64 lowercase hex or null");
  return FORMAT_TAG + [
    text("id", row.id, false),
    text("pharmacyId", row.pharmacyId, false),
    integer("seq", row.seq, 1),
    text("userId", row.userId, true),
    text("action", row.action, false),
    text("entityType", row.entityType, true),
    text("entityId", row.entityId, true),
    text("outcome", row.outcome, false),
    text("metadata", row.metadata, true),
    integer("createdAt", row.createdAt, 1),
    text("createdBy", row.createdBy, true),
    text("originDeviceId", row.originDeviceId, true),
    text("prevHmac", row.prevHmac, true),
    integer("hmacVersion", row.hmacVersion, 1),
  ].join("");
}

/** Checks a signer before use. It never reads or returns key material. */
export function assertAuditSigner(signer: AuditSigner): void {
  if (!signer || typeof signer.sign !== "function") throw bad("signer must have a sign function");
  if (!Number.isSafeInteger(signer.version) || signer.version < 1) throw bad("signer version must be an integer >= 1");
}

/** Signs one row: validates the signer and the row, signs the canonical text, and checks the answer is 64 lowercase hex. */
export function signAuditRow(signer: AuditSigner, row: Omit<AuditRowFields, "hmacVersion">): { hmac: string; hmacVersion: number } {
  assertAuditSigner(signer);
  const hmacVersion = signer.version;
  const hmac = signer.sign(canonicalAuditText({ ...row, hmacVersion }));
  if (typeof hmac !== "string" || !HEX64.test(hmac)) throw bad("signer must return 64 lowercase hex characters");
  return { hmac, hmacVersion };
}
