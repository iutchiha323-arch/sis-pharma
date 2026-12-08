import * as Crypto from "expo-crypto";
import { File } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import * as SQLite from "expo-sqlite";
import { openEncryptedDriver, openStorage, type SqlDriver, type Storage } from "@sis/db";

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

/** The only way the app opens its database. The key lives in Android Keystore-backed storage. */
export async function openAppStorage(name = "sis-pharma.db"): Promise<Storage> {
  const keyName = `dbkey.${name}`;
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
    return await openStorage(driver);
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
