import { createHmacSigner } from "@sis/core";
import { loadAuditKey, type AuditSigner, type KeyStore, type SqlDriver } from "@sis/db";

// Task 2.8.2.7. Builds the signer that signs the audit chain of the app (HMAC-SHA-256, task 2.8.2.1).
// TEMPORARY key source: the key is made on first run and kept in SecureStore (see database.ts) until task 2.9.1 gives keys their final home.

/** Stored as `hmac_version` in every row. Raise it when the key is rotated (task 2.9.1); old rows keep the number they were signed with. */
export const AUDIT_SIGNER_VERSION = 1;

export async function loadAuditSigner(o: {
  driver: SqlDriver;
  keyStore: KeyStore;
  randomBytes(length: number): Uint8Array;
}): Promise<AuditSigner> {
  const key = await loadAuditKey(o); // never logged, never stored in the database
  return { version: AUDIT_SIGNER_VERSION, sign: createHmacSigner(key) };
}
