// Task 3.18.4.2. The TypeScript side of the three Rust commands that keep the page's own secrets on Windows (apps/windows/app/src/secret_api.rs):
// secret_get, secret_set, secret_delete. They give the page a `RawSecretStore`; `createSecretVault` (secret-vault.ts) goes on top of it, so the
// names, the value formats and the rules (audit key written once, never deleted) are the ones of Android, and Rust checks them a second time.
// Pure: the Tauri `invoke` function is passed in (as in windows-driver.ts), so Node tests can play Rust. Nothing here imports Tauri.
// What goes through here: the session token (`sis.session`), the audit key (`auditkey.<db>`) and the audit checkpoints (`auditcp.<db>.<pharmacy>`).
// What never does: the DATABASE key. Rust makes it, keeps it in Credential Manager and applies it (3.18.2, 3.18.3); a `dbkey.` name is refused here
// BEFORE anything is sent, and Rust refuses it again (`not_allowed`).
// Errors: `WindowsSecretError` with a fixed code and fixed text. The code is one of the six of Rust (`SecretError::code`) or `bridge_failed` (Tauri
// failed, or the page is not inside Tauri) or `bad_reply`. No value, no name and no text from Rust or Tauri is kept. Note: `createSecretVault` turns
// any failure of the raw store into its own `store_failed`, so a person of the app sees that code; the finer code is for tests and for this file's users.
// Not verified: nothing here ran against the real Rust commands or inside a real window (3.18.5). The fake `invoke` of the tests was written from the Rust code.
import { createSecretVault, isDatabaseKeyName, isPageSecretName, type RawSecretStore, type SecretVault } from "./secret-vault.ts";
import type { WindowsInvoke } from "./windows-driver.ts";

/** The three commands, exactly as registered in main.rs. */
export const WINDOWS_SECRET_COMMANDS = Object.freeze({ get: "secret_get", set: "secret_set", delete: "secret_delete" } as const);

/** The codes Rust sends (`SecretError::code`). */
export const WINDOWS_SECRET_RUST_CODES = ["invalid_name", "invalid_value", "store_failed", "readback_mismatch", "already_exists", "not_allowed"] as const;
export type WindowsSecretRustCode = (typeof WINDOWS_SECRET_RUST_CODES)[number];

/** Codes made by this file: Tauri failed, or Rust answered with something unexpected. */
export type WindowsSecretErrorCode = WindowsSecretRustCode | "bridge_failed" | "bad_reply";

const RUST_CODES: ReadonlySet<string> = new Set(WINDOWS_SECRET_RUST_CODES);

export class WindowsSecretError extends Error {
  readonly code: WindowsSecretErrorCode;
  constructor(code: WindowsSecretErrorCode) {
    super(`windows secret error: ${code}`); // never a value, a name, or what Rust or Tauri said
    this.name = "WindowsSecretError";
    this.code = code;
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/** What Tauri rejects with when a command fails, as a fixed code. The original value is dropped on purpose. */
export function windowsSecretErrorOf(rejection: unknown): WindowsSecretError {
  if (rejection instanceof WindowsSecretError) return rejection;
  if (isObject(rejection) && typeof rejection["code"] === "string" && RUST_CODES.has(rejection["code"])) {
    return new WindowsSecretError(rejection["code"] as WindowsSecretRustCode);
  }
  return new WindowsSecretError("bridge_failed");
}

/** True for the three shapes of name the page may keep on Windows (rules in secret-vault.ts). The database key's name is never one of them. */
export const isWindowsSecretName = isPageSecretName;

function checkName(name: unknown): string {
  if (isDatabaseKeyName(name)) throw new WindowsSecretError("not_allowed"); // the database key is Rust's alone
  if (!isPageSecretName(name)) throw new WindowsSecretError("invalid_name");
  return name;
}

// A string with half of a surrogate pair cannot be sent as JSON text without a change. (Every valid secret is plain ASCII; this is the second line.)
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function checkValue(value: unknown): string {
  if (typeof value !== "string" || value === "" || LONE_SURROGATE.test(value)) throw new WindowsSecretError("invalid_value");
  return value;
}

/** What `get` answers when Rust says the stored value is damaged: no secret format accepts it. */
const DAMAGED = "";

const isEmptyReply = (reply: unknown): boolean => reply === null || reply === undefined;

/**
 * The raw store of the Windows app: `get`, `set` and `delete` by name through the three commands. Names and values are checked BEFORE sending.
 * Calls run one at a time, in the order they were made (the vault reads, writes and reads back; two of them must not interleave).
 */
export function createWindowsSecretStore(invoke: WindowsInvoke): RawSecretStore {
  if (typeof invoke !== "function") throw new WindowsSecretError("bridge_failed");

  const call = async (command: string, args: Record<string, unknown>): Promise<unknown> => {
    try {
      return await invoke(command, args);
    } catch (rejection) {
      throw windowsSecretErrorOf(rejection);
    }
  };

  let tail: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(work: () => Promise<T>): Promise<T> => {
    const next = tail.then(work);
    tail = next.catch(() => undefined); // a failed call does not stop the ones after it
    return next;
  };

  return {
    get: async (name) => {
      const checked = checkName(name);
      return inOrder(async () => {
        let reply: unknown;
        try {
          reply = await call(WINDOWS_SECRET_COMMANDS.get, { name: checked });
        } catch (e) {
          // Rust never returns a damaged stored value; it answers `invalid_value`. The vault must still see "damaged" (not a failed store), so that
          // `readSessionToken` deletes a damaged token and the audit code reports `key_invalid` / `unreadable` as on Android. The empty text is
          // accepted by no secret format, so the vault turns it into its own `invalid_value`. It carries no part of the damaged value.
          if (e instanceof WindowsSecretError && e.code === "invalid_value") return DAMAGED;
          throw e;
        }
        if (isEmptyReply(reply)) return null;
        if (typeof reply !== "string") throw new WindowsSecretError("bad_reply");
        return reply;
      });
    },
    set: async (name, value) => {
      const checked = checkName(name);
      const text = checkValue(value);
      return inOrder(async () => {
        if (!isEmptyReply(await call(WINDOWS_SECRET_COMMANDS.set, { name: checked, value: text }))) throw new WindowsSecretError("bad_reply");
      });
    },
    delete: async (name) => {
      const checked = checkName(name);
      return inOrder(async () => {
        if (!isEmptyReply(await call(WINDOWS_SECRET_COMMANDS.delete, { name: checked }))) throw new WindowsSecretError("bad_reply");
      });
    },
  };
}

/** Every secret the page keeps on Windows, with the rules of `createSecretVault`. A database key is refused (`store_failed`, nothing sent). */
export function createWindowsVault(invoke: WindowsInvoke): SecretVault {
  return createSecretVault(createWindowsSecretStore(invoke));
}
