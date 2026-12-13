import { createSecretVault, createSessionOnlyStore, type RawSecretStore, type SecretVault } from "@sis/db";
import { createWebPreferenceStore, type WebStorageBackend } from "@sis/ui";

// Task 3.16.3. The web version of secret-store.ts: Metro picks this file on the web, and secret-store.ts on Android.
// The browser has no secure store, so nothing here is a secure store and nothing here claims to be one.
// - `deviceStore`: ONLY the two preferences (language, appearance mode) in the browser's local storage. Every other name is refused.
// - `appVault`: the session token in memory only; every other secret is refused (@sis/db session-only-store.ts).

/** The browser's local storage, or null when there is none or the browser blocks it. */
function browserStorage(): WebStorageBackend | null {
  try {
    return (globalThis as unknown as { localStorage?: WebStorageBackend }).localStorage ?? null;
  } catch {
    return null;
  }
}

export const deviceStore: RawSecretStore = createWebPreferenceStore(browserStorage);

export const appVault: SecretVault = createSecretVault(createSessionOnlyStore());
