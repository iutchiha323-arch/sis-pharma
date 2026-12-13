import * as SQLite from "expo-sqlite";
import { windowsShellOf } from "@sis/ui";
import { openStorage, openWebDriver, requestPersistentStorage, webEnvironmentOf, webLocksOf, type SqlDriver, type Storage } from "@sis/db";
import { openWindowsAppStorage } from "./windows-storage";

// Task 3.16.5. The web version of database.ts: Metro picks this file on the web, and database.ts on Android (which is unchanged).
// The same three exports. What is DIFFERENT on the web, said plainly:
// - The database is SQLite WASM kept by the browser in its private file system. It is PLAIN SQLite: no SQLCipher, no key, no encryption.
//   The limits notice says so to the person (packages/ui/src/web-platform.ts). Nothing here claims otherwise.
// - No key of any kind is made or kept (the web secret vault refuses them, task 3.16.3), so the audit chain has no signer and no
//   checkpoint here: no audit row is written on the web until the server exists (stage 13).
// - One page at a time may hold the database (a Web Lock); a second window is refused (`WebDatabaseError`, code `in_use_elsewhere`).
// - SQLite WASM needs the page to be served with the COOP and COEP headers (metro.config.js sets them for the dev server; the host must
//   send them in production, task 12.7). Without them the open is refused with the list of what is missing.
// Not verified in a real browser. Nothing is logged here: the errors carry fixed codes only.

/** There is no database file the app can read on the web (the browser keeps it). Only the Android diagnostic screen uses this. */
export const databaseFile = (_name: string): never => {
  throw new Error("database files are not available on the web");
};

/**
 * Task 3.18.1: inside the Windows app this browser database must never be opened (SPEC rule 10). Task 3.18.4.4: the Windows app has its own
 * database now (`openAppStorage` below hands it to windows-storage.ts), so `connect`, which only the browser path uses, still refuses there
 * (fail closed, a fixed code only).
 */
function refuseInWindowsApp(): void {
  if (windowsShellOf(globalThis)) throw new Error("windows_browser_database_refused");
}

export async function connect(name: string): Promise<SqlDriver> {
  refuseInWindowsApp();
  const db = await SQLite.openDatabaseAsync(name);
  return {
    exec: (sql) => db.execAsync(sql),
    all: (sql, params = []) => db.getAllAsync<Record<string, unknown>>(sql, [...params]),
    run: async (sql, params) => ({ changes: (await db.runAsync(sql, [...params])).changes }),
    close: () => db.closeAsync(),
  };
}

/**
 * The only way the app opens its database on the web. In a browser: no key, no audit signer, no checkpoint store (see above).
 * Inside the Windows app (task 3.18.4.4): the database of the Windows app, through the Rust commands (./windows-storage); the browser
 * database below is never reached.
 */
export async function openAppStorage(name = "sis-pharma.db"): Promise<Storage> {
  if (windowsShellOf(globalThis)) return openWindowsAppStorage(name);
  const driver = await openWebDriver({
    database: name,
    environment: webEnvironmentOf(globalThis),
    locks: webLocksOf(globalThis),
    connect: () => connect(name),
  });
  try {
    // Best effort: ask the browser to keep the data when it is short of space. The answer is not needed here.
    await requestPersistentStorage(globalThis);
    return await openStorage(driver);
  } catch (error) {
    await driver.close().catch(() => undefined);
    throw error;
  }
}
