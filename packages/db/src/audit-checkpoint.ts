// Task 2.8.3.3. A checkpoint is the LAST point of the audit chain (its `seq` and `hmac`), kept OUTSIDE the database file.
// Why: the chain alone cannot show that rows were cut off its END, because what remains is still a valid chain (task 2.8.3.1).
// Someone who can edit the database file but cannot reach the checkpoint store (on Android: SecureStore, Keystore-backed) cannot
// hide a deletion: the store says "the chain once reached seq N with this hmac" and the database no longer agrees.
// Pure: no database, no clock, no key. The store is passed in; its final home and protection are task 2.9.1.
// The checkpoint is NOT secret and NOT signed: its protection is WHERE it is kept. It holds no field value, only a number and a hash.
import { StorageError } from "./errors.ts";

export interface AuditCheckpoint {
  /** `seq` of the last row of the chain when the checkpoint was taken. */
  seq: number;
  /** `hmac` of that row: 64 lowercase hex characters. */
  hmac: string;
}

/**
 * One text value per pharmacy. Implemented on the platform (SecureStore on Android), NEVER with a table of the audited database.
 * `get` returns null if nothing was stored. Both may throw; the storage layer reports it and never lets it break the caller.
 */
export interface AuditCheckpointStore {
  get(pharmacyId: string): Promise<string | null>;
  set(pharmacyId: string, value: string): Promise<void>;
}

/**
 * What the comparison of the chain with the checkpoint found.
 *   unavailable   no store was given to openStorage: the end of the chain is NOT protected
 *   none          a store exists but holds no checkpoint yet (first run, or a store that was emptied)
 *   created       there was none, the chain is intact, and one was stored now
 *   match         the row at the checkpoint's seq is there with the same hmac (the chain may be longer: that is normal)
 *   tail_missing  the chain ends BEFORE the checkpoint: rows were removed from its end
 *   mismatch      the row at the checkpoint's seq is missing or has another hmac: the history was replaced
 *   unreadable    the stored value is damaged or the store failed: nothing can be confirmed
 */
export const AUDIT_CHECKPOINT_STATUSES = ["unavailable", "none", "created", "match", "tail_missing", "mismatch", "unreadable"] as const;
export type AuditCheckpointStatus = (typeof AUDIT_CHECKPOINT_STATUSES)[number];

/** The statuses that mean the end of the log cannot be trusted. */
export const AUDIT_CHECKPOINT_BAD: readonly AuditCheckpointStatus[] = ["tail_missing", "mismatch", "unreadable"];

const HEX64 = /^[0-9a-f]{64}$/;
const FORMAT = /^([1-9][0-9]{0,15}):([0-9a-f]{64})$/;

/** `<seq>:<hmac>`. Throws StorageError("invalid") for a bad value (a bug of the caller, never a stored value). */
export function formatAuditCheckpoint(checkpoint: AuditCheckpoint): string {
  if (!checkpoint || !Number.isSafeInteger(checkpoint.seq) || checkpoint.seq < 1) throw new StorageError("invalid", "invalid audit checkpoint: seq");
  if (typeof checkpoint.hmac !== "string" || !HEX64.test(checkpoint.hmac)) throw new StorageError("invalid", "invalid audit checkpoint: hmac");
  return `${checkpoint.seq}:${checkpoint.hmac}`;
}

/** The checkpoint stored in `value`, or null if it is not exactly what formatAuditCheckpoint writes. Never throws. */
export function parseAuditCheckpoint(value: unknown): AuditCheckpoint | null {
  if (typeof value !== "string") return null;
  const m = FORMAT.exec(value);
  if (!m) return null;
  const seq = Number(m[1]);
  return Number.isSafeInteger(seq) ? { seq, hmac: m[2]! } : null;
}

/**
 * Compares the checkpoint with what the chain shows now. `lastSeq` is the last `seq` of the chain (0 if empty); `hmacAtSeq` is the
 * stored `hmac` of the row whose `seq` equals `checkpoint.seq`, or null if there is no such row.
 */
export function compareAuditCheckpoint(
  checkpoint: AuditCheckpoint, lastSeq: number, hmacAtSeq: string | null,
): "match" | "tail_missing" | "mismatch" {
  if (lastSeq < checkpoint.seq) return "tail_missing";
  if (hmacAtSeq === null || hmacAtSeq !== checkpoint.hmac) return "mismatch";
  return "match";
}
