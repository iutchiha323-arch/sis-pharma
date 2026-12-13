// Task 3.18.4.1. The ONLY file of the app that imports `@tauri-apps/api`. It hands the Tauri `invoke` function to the Windows driver of
// `@sis/db` (packages/db/src/windows-driver.ts). Nothing imports this file yet: the app does not use the Windows database until 3.18.4.4.
// Outside the Windows app (Android, a browser) `invoke` fails with a TypeError because the page has no Tauri; the driver turns that into
// the fixed code `bridge_failed`. Metro does not bundle this file for Android or for the web while nothing imports it.
// Not verified: nothing was run inside a real Tauri window (3.18.5).
import { invoke } from "@tauri-apps/api/core";
import { openWindowsDriver, type WindowsDriver, type WindowsInvoke } from "@sis/db";

/** Tauri's `invoke`, typed as the small function the driver needs. */
export const windowsInvoke: WindowsInvoke = (command, args) => invoke(command, args);

/** Opens the encrypted database of the Windows app. Rust owns the key and the file: the page sends neither. */
export function connectWindowsDriver(): Promise<WindowsDriver> {
  return openWindowsDriver({ invoke: windowsInvoke });
}
