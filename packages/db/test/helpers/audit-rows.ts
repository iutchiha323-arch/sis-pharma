// Test helper (task 2.8.2.6.1): the ONLY place where tests write rows into audit_events by hand.
// Why: migration 0004 (tasks 2.8.2.6.2 and 2.8.2.6.3) will make the database itself refuse unsigned or unlinked rows,
// so every hand-written row must go through here and only this file changes when the rules do.
//   insertRawAuditRow     columns exactly as given (defaults: id, seq = last + 1 of the pharmacy, action, outcome, created_at).
//                         Writes no hmac columns unless asked, so it also works on a database still at schema version 2.
//   insertLegacyAuditRow  an old unsigned row, as written before 0003. After 0004 it is only possible on a database below version 4.
//   insertSignedAuditRow  a correctly signed and chained row (seq, prev_hmac, hmac_version, hmac), like tx.audit() produces.
import type { DatabaseSync } from "node:sqlite";
import { signAuditRow, type AuditOutcome, type AuditRowFields, type AuditSigner } from "../../src/index.ts";

export type AuditColumns = Record<string, string | number | null>;

let counter = 0;
const nextId = (): string => {
  counter += 1;
  return `aaaaaaaa-0000-0000-0000-${String(counter).padStart(12, "0")}`;
};

const nextSeq = (db: DatabaseSync, pharmacyId: string): number =>
  Number((db.prepare("SELECT COALESCE(MAX(seq), 0) AS s FROM audit_events WHERE pharmacy_id = ?").get(pharmacyId) as { s: number }).s) + 1;

function insert(db: DatabaseSync, row: AuditColumns): void {
  const keys = Object.keys(row);
  db.prepare(`INSERT INTO audit_events (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`)
    .run(...keys.map((k) => row[k] as string | number | null));
}

/** Inserts the columns exactly as given (no signing, no chaining). Returns the id and seq used. */
export function insertRawAuditRow(db: DatabaseSync, pharmacyId: string, extra: AuditColumns = {}): { id: string; seq: number } {
  const row: AuditColumns = {
    id: nextId(), pharmacy_id: pharmacyId, seq: nextSeq(db, pharmacyId), action: "test", outcome: "success", created_at: 1, ...extra,
  };
  insert(db, row);
  return { id: row["id"] as string, seq: row["seq"] as number };
}

/** An old unsigned row (hmac, prev_hmac and hmac_version stay NULL). Since 0004 only on a database below version 4, or after allowUnsignedAuditRows(). */
export function insertLegacyAuditRow(
  db: DatabaseSync, pharmacyId: string, extra: { seq?: number; action?: string } = {},
): { id: string; seq: number } {
  return insertRawAuditRow(db, pharmacyId, { action: "old.event", ...extra });
}

/** Optional columns of a signed row (snake_case like the table). user_id, created_by and origin_device_id must exist in their tables. */
export type SignedRowExtra = Partial<{
  id: string; action: string; outcome: AuditOutcome; user_id: string | null; entity_type: string | null; entity_id: string | null;
  metadata: string | null; created_at: number; created_by: string | null; origin_device_id: string | null;
}>;

/** Inserts the next row of this pharmacy's chain, signed by `signer`. Needs schema version 3 or later. */
export function insertSignedAuditRow(
  db: DatabaseSync, signer: AuditSigner, pharmacyId: string, extra: SignedRowExtra = {},
): { id: string; seq: number; hmac: string } {
  const last = db.prepare("SELECT seq, hmac FROM audit_events WHERE pharmacy_id = ? ORDER BY seq DESC LIMIT 1").get(pharmacyId) as
    | { seq: number; hmac: string | null } | undefined;
  const fields: Omit<AuditRowFields, "hmacVersion"> = {
    id: extra.id ?? nextId(),
    pharmacyId,
    seq: last ? last.seq + 1 : 1,
    userId: extra.user_id ?? null,
    action: extra.action ?? "test",
    entityType: extra.entity_type ?? null,
    entityId: extra.entity_id ?? null,
    outcome: extra.outcome ?? "success",
    metadata: extra.metadata ?? null,
    createdAt: extra.created_at ?? 1,
    createdBy: extra.created_by ?? null,
    originDeviceId: extra.origin_device_id ?? null,
    prevHmac: last?.hmac ?? null,
  };
  const { hmac, hmacVersion } = signAuditRow(signer, fields);
  insert(db, {
    id: fields.id, pharmacy_id: pharmacyId, seq: fields.seq, user_id: fields.userId, action: fields.action,
    entity_type: fields.entityType, entity_id: fields.entityId, outcome: fields.outcome, metadata: fields.metadata,
    created_at: fields.createdAt, created_by: fields.createdBy, origin_device_id: fields.originDeviceId,
    prev_hmac: fields.prevHmac, hmac, hmac_version: hmacVersion,
  });
  return { id: fields.id, seq: fields.seq, hmac };
}

/**
 * Drops the 0004 signature guard (trigger audit_events_require_signature) on this connection's database, to recreate the
 * state before 0004: unsigned legacy rows, or forged rows that the application-level checks must still catch.
 * Test only. Never use it in tests of the guard itself.
 */
export function allowUnsignedAuditRows(db: DatabaseSync): void {
  db.exec("DROP TRIGGER IF EXISTS audit_events_require_signature");
}

/**
 * Drops the 0004 chain guard (trigger audit_events_require_chain) on this connection's database, so a test can write a row
 * that does not continue the chain (a forged seq or prev_hmac) and check what the application-level code does with it.
 * Test only. Never use it in tests of the guard itself.
 */
export function allowUnlinkedAuditRows(db: DatabaseSync): void {
  db.exec("DROP TRIGGER IF EXISTS audit_events_require_chain");
}
