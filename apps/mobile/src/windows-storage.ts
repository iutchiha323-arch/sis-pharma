// Task 3.18.4.4. The Windows version of `openAppStorage`: database.web.ts calls this inside the Windows app (and only there).
// The pieces are in @sis/db (windows-storage.ts); this file only hands them what lives in the app: Tauri's `invoke`, the vault of
// windows-invoke.ts (the same object the session code uses), the audit signer loader of Android and the browser's random source.
// Not verified: nothing was run inside a real Tauri window (3.18.5).
import { secureRandomBytes, type RandomSource } from "@sis/core";
import { openWindowsStorage, type Storage } from "@sis/db";
import { loadAuditSigner } from "./audit-signer";
import { windowsInvoke, windowsVault } from "./windows-invoke";

export function openWindowsAppStorage(name = "sis-pharma.db"): Promise<Storage> {
  return openWindowsStorage({
    invoke: windowsInvoke,
    vault: windowsVault,
    database: name,
    randomBytes: (n) => secureRandomBytes((globalThis as unknown as { crypto?: RandomSource }).crypto, n),
    loadAuditSigner,
    // Only the stable error code is logged: never a message, a value or a key (same as Android).
    onAuditFailure: (error) => console.warn(`[audit] event not recorded (${error.code})`),
  });
}
