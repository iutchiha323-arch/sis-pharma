// Task 3.18.4.1. The ONLY file of the app that imports `@tauri-apps/api`. It hands the Tauri `invoke` function to the Windows driver of
// `@sis/db` (packages/db/src/windows-driver.ts). Task 3.18.4.4: windows-storage.ts and secret-store.web.ts use it, both only inside the
// Windows app (`windowsShellOf`); the web export contains it, but in a browser nothing calls `invoke`.
// Outside the Windows app (Android, a browser) `invoke` fails with a TypeError because the page has no Tauri; the driver turns that into
// the fixed code `bridge_failed`. Android never bundles this file: only the .web files import it.
// Not verified: nothing was run inside a real Tauri window (3.18.5).
import { invoke } from "@tauri-apps/api/core";
import { createWindowsVault, openWindowsDriver, type SecretVault, type WindowsDriver, type WindowsInvoke } from "@sis/db";

/** Tauri's `invoke`, typed as the small function the driver needs. */
export const windowsInvoke: WindowsInvoke = (command, args) => invoke(command, args);

/** Opens the encrypted database of the Windows app. Rust owns the key and the file: the page sends neither. */
export function connectWindowsDriver(): Promise<WindowsDriver> {
  return openWindowsDriver({ invoke: windowsInvoke });
}

/**
 * Task 3.18.4.2. The session token, the audit key and the audit checkpoints of the Windows app, kept by Rust in Windows Credential Manager.
 * Same rules as the Android vault (names and formats in @sis/db). The DATABASE key is not here: Rust owns it. Since 3.18.4.4 this is the
 * `appVault` of the Windows app (secret-store.web.ts). Not verified inside a real window (3.18.5).
 */
export const windowsVault: SecretVault = createWindowsVault(windowsInvoke);
