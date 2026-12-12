import * as SecureStore from "expo-secure-store";
import { createSecretVault, type RawSecretStore, type SecretVault } from "@sis/db";

// Task 2.9.1.3. The ONLY file of the app that imports expo-secure-store (Android Keystore-backed storage). Task 2.9.1.4 checks it.
// Nothing is passed to SecureStore besides the name and the value, exactly as before the vault, so everything an installed app
// already stored is read under the same names.

/** The raw device store. For secrets use `appVault`; this is here only for the verify screen's non-secret `verify.pharmacy`. */
export const deviceStore: RawSecretStore = {
  get: (name) => SecureStore.getItemAsync(name),
  set: (name, value) => SecureStore.setItemAsync(name, value),
  delete: (name) => SecureStore.deleteItemAsync(name),
};

/** Every secret of the app: database key, audit key, audit checkpoints, session token. Names and formats are in `@sis/db` (secret-vault.ts). */
export const appVault: SecretVault = createSecretVault(deviceStore);
