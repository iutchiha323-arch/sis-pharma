import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { createKeyedCheckpointStore, openEncryptedDriver, openStorage, type SqlDriver, type Storage } from "@sis/db";
import { loadAuditSigner } from "./audit-signer";

// Hermes has no global crypto; the storage layer needs it for UUIDv7.
const g = globalThis as { crypto?: unknown };
g.crypto ??= { getRandomValues: Crypto.getRandomValues };

export const databaseFile = (name: string) => {
  const path = `${String(SQLite.defaultDatabaseDirectory)}/${name}`;
  return new File(path.startsWith("file://") ? path : `file://${path}`);
};

/** Task 2.8.3.5. SecureStore names of the audit checkpoints of one database: `auditcp.<database name>.<pharmacy id>`. */
export const auditCheckpointPrefix = (name: string): string => `auditcp.${name}`;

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
 * The only way the app opens its database. The keys live in Android Keystore-backed storage:
 * `dbkey.<name>` encrypts the database, `auditkey.<name>` signs the audit chain (task 2.8.2.7, temporary until 2.9.1).
 */
export async function openAppStorage(name = "sis-pharma.db"): Promise<Storage> {
  const keyName = `dbkey.${name}`;
  const auditKeyName = `auditkey.${name}`;
  const driver = await openEncryptedDriver({
    connect: () => connect(name),
    databaseExists: async () => databaseFile(name).exists,
    keyStore: {
      get: () => SecureStore.getItemAsync(keyName),
      set: (key) => SecureStore.setItemAsync(keyName, key),
    },
    randomBytes: (n) => Crypto.getRandomBytes(n),
  });
  try {
    const audit = await loadAuditSigner({
      driver,
      keyStore: {
        get: () => SecureStore.getItemAsync(auditKeyName),
        set: (key) => SecureStore.setItemAsync(auditKeyName, key),
      },
      randomBytes: (n) => Crypto.getRandomBytes(n),
    });
    return await openStorage(driver, {
      audit,
      // Task 2.8.3.5. The last point of each pharmacy's audit chain, kept OUTSIDE the database file (Keystore-backed): without it
      // the deletion of the last rows of the log cannot be seen. Not a secret, but only the app can reach it.
      auditCheckpoints: createKeyedCheckpointStore(auditCheckpointPrefix(name), {
        get: (key) => SecureStore.getItemAsync(key),
        set: (key, value) => SecureStore.setItemAsync(key, value),
      }),
      // Only the stable error code is logged: never a message, a value or a key.
      onAuditFailure: (error) => console.warn(`[audit] event not recorded (${error.code})`),
    });
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
