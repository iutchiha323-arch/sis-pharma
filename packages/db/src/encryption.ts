import type { SqlDriver } from "./storage.ts";

export type EncryptionErrorCode = "cipher_unavailable" | "key_missing" | "key_invalid" | "wrong_key";

export class EncryptionError extends Error {
  readonly code: EncryptionErrorCode;
  constructor(code: EncryptionErrorCode) {
    super(`database encryption error: ${code}`); // never include key material
    this.name = "EncryptionError";
    this.code = code;
  }
}

export interface KeyStore {
  get(): Promise<string | null>;
  set(key: string): Promise<void>;
}

export interface EncryptedOpenOptions {
  connect(): Promise<SqlDriver>;
  databaseExists(): Promise<boolean>;
  keyStore: KeyStore;
  randomBytes(length: number): Uint8Array;
}

const KEY_FORMAT = /^[0-9a-f]{64}$/;

async function loadKey(o: EncryptedOpenOptions): Promise<string> {
  const stored = await o.keyStore.get();
  if (stored !== null) {
    if (!KEY_FORMAT.test(stored)) throw new EncryptionError("key_invalid");
    return stored;
  }
  // Never create a new key over existing data: it could not be opened.
  if (await o.databaseExists()) throw new EncryptionError("key_missing");
  const bytes = o.randomBytes(32);
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  if (!KEY_FORMAT.test(key) || /^0+$/.test(key)) throw new EncryptionError("key_invalid");
  await o.keyStore.set(key);
  if ((await o.keyStore.get()) !== key) throw new EncryptionError("key_invalid");
  return key;
}

/** Applies a raw key and proves it works. Fails closed if SQLCipher is not in the binary. */
export async function applyKey(driver: SqlDriver, key: string): Promise<void> {
  if (!KEY_FORMAT.test(key)) throw new EncryptionError("key_invalid");
  await driver.exec(`PRAGMA key = "x'${key}'"`);
  // Without SQLCipher, PRAGMA key is silently ignored and data would be plaintext.
  const version = (await driver.all("PRAGMA cipher_version"))[0]?.["cipher_version"];
  if (!version) throw new EncryptionError("cipher_unavailable");
  try {
    await driver.all("SELECT count(*) AS c FROM sqlite_schema");
  } catch {
    throw new EncryptionError("wrong_key");
  }
}

export async function openEncryptedDriver(o: EncryptedOpenOptions): Promise<SqlDriver> {
  const key = await loadKey(o);
  const driver = await o.connect();
  try {
    await applyKey(driver, key);
    return driver;
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
