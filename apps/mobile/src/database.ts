import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import * as SQLite from "expo-sqlite";
import { AuditKeyError, EncryptionError, openEncryptedDriver, openStorage, vaultCheckpointStore, vaultKeyStore, type SqlDriver, type Storage } from "@sis/db";
import { loadAuditSigner } from "./audit-signer";
import { appVault } from "./secret-store";

// Hermes has no global crypto; the storage layer needs it for UUIDv7.
const g = globalThis as { crypto?: unknown };
g.crypto ??= { getRandomValues: Crypto.getRandomValues };

export const databaseFile = (name: string) => {
  const path = `${String(SQLite.defaultDatabaseDirectory)}/${name}`;
  return new File(path.startsWith("file://") ? path : `file://${path}`);
};

export async function connect(name: string): Promise<SqlDriver> {
  const db = await SQLite.openDatabaseAsync(name, { useNewConnection: true });
  return {
    exec: (sql) => db.execAsync(sql),
    all: (sql, params = []) => db.getAllAsync<Record<string, unknown>>(sql, [...params]),
    run: async (sql, params) => ({ changes: (await db.runAsync(sql, [...params])).changes }),
    close: () => db.closeAsync(),
  };
}

/**
 * The only way the app opens its database. Every secret goes through the secret vault (task 2.9.1.3, `./secret-store`), under the names
 * the app always used: `dbkey.<n>` encrypts the database, `auditkey.<n>` signs the audit chain, `auditcp.<n>.<pharmacy id>` holds the
 * last point of the chain outside the database file. A key of the wrong format is reported with the same errors as before.
 */
export async function openAppStorage(name = "sis-pharma.db"): Promise<Storage> {
  const driver = await openEncryptedDriver({
    connect: () => connect(name),
    databaseExists: async () => databaseFile(name).exists,
    keyStore: vaultKeyStore(appVault, { kind: "db_key", database: name }, () => new EncryptionError("key_invalid")),
    randomBytes: (n) => Crypto.getRandomBytes(n),
  });
  try {
    const audit = await loadAuditSigner({
      driver,
      keyStore: vaultKeyStore(appVault, { kind: "audit_key", database: name }, () => new AuditKeyError("key_invalid")),
      randomBytes: (n) => Crypto.getRandomBytes(n),
    });
    return await openStorage(driver, {
      audit,
      // Task 2.8.3.5. The last point of each pharmacy's audit chain, kept OUTSIDE the database file (secret vault): without it
      // the deletion of the last rows of the log cannot be seen. Not a secret, but only the app can reach it.
      auditCheckpoints: vaultCheckpointStore(appVault, name),
      // Only the stable error code is logged: never a message, a value or a key.
      onAuditFailure: (error) => console.warn(`[audit] event not recorded (${error.code})`),
    });
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
