// Task 3.18.4.4. The storage of the Windows app: the pieces of 3.18.4.1 (the SqlDriver over the five Rust commands) and 3.18.4.2 (the
// secret vault over the three Rust commands) put together the way `openAppStorage` does it on Android. Pure: Tauri's `invoke`, the random
// source and the signer loader are passed in, so Node tests play Rust. Nothing here imports Tauri.
// What this file decides, and what it does not claim:
// - The DATABASE key is never seen here. Rust makes it, keeps it in Windows Credential Manager and applies it (3.18.2, 3.18.3); the page
//   only calls `db_open`. The name given here (`database`) is used ONLY for the names of the audit key and the audit checkpoints; the file
//   is always the one Rust chooses.
// - The audit key and the audit checkpoints are kept in the same vault as the session token (3.18.4.2), under the same rules as on Android
//   (names and formats in secret-vault.ts): a missing audit key with signed rows is `key_missing` and nothing is opened; a damaged one is
//   `key_invalid` and is never replaced.
// - If anything fails after the database was opened, the database is closed again and the original error is rethrown unchanged.
// Not verified: nothing here ran against the real Rust commands or in a real window (task 3.18.5).
import { AuditKeyError } from "./audit-key.ts";
import type { AuditSigner } from "./audit-canonical.ts";
import type { KeyStore } from "./encryption.ts";
import { vaultCheckpointStore, vaultKeyStore, type SecretVault } from "./secret-vault.ts";
import { openStorage, type SqlDriver, type Storage, type StorageOptions } from "./storage.ts";
import { openWindowsDriver, type WindowsInvoke } from "./windows-driver.ts";
import { createWindowsVault } from "./windows-secrets.ts";

/** The name the app has always used for its database. On Windows it only names the audit secrets; Rust chooses the file. */
export const WINDOWS_DATABASE_NAME = "sis-pharma.db";

export interface OpenWindowsStorageOptions {
  /** Tauri's `invoke`, as the small function the driver needs. */
  invoke: WindowsInvoke;
  /** The vault the app already uses for the session token, so every secret call goes through one object. Default: a new vault over `invoke`. */
  vault?: SecretVault;
  /** Only the name the audit key and the checkpoints are filed under. Default `sis-pharma.db`. */
  database?: string;
  randomBytes(length: number): Uint8Array;
  /** Builds the signer of the audit chain from the key store (the same function as on Android: apps/mobile/src/audit-signer.ts). */
  loadAuditSigner(o: { driver: SqlDriver; keyStore: KeyStore; randomBytes(length: number): Uint8Array }): Promise<AuditSigner>;
  onAuditFailure?: StorageOptions["onAuditFailure"];
}

/** Opens the encrypted database of the Windows app, loads the audit signer and returns the storage. On any failure nothing stays open. */
export async function openWindowsStorage(o: OpenWindowsStorageOptions): Promise<Storage> {
  const database = o.database ?? WINDOWS_DATABASE_NAME;
  const vault = o.vault ?? createWindowsVault(o.invoke);
  const driver = await openWindowsDriver({ invoke: o.invoke });
  try {
    const audit = await o.loadAuditSigner({
      driver,
      keyStore: vaultKeyStore(vault, { kind: "audit_key", database }, () => new AuditKeyError("key_invalid")),
      randomBytes: o.randomBytes,
    });
    return await openStorage(driver, {
      audit,
      auditCheckpoints: vaultCheckpointStore(vault, database),
      ...(o.onAuditFailure === undefined ? {} : { onAuditFailure: o.onAuditFailure }),
    });
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
