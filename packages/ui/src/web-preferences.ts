// Where the web keeps the preferences (task 3.16.3). Pure: the browser's storage is passed in, so Node tests can use a fake one.
// A preference (language, appearance mode) is NOT a secret, so on the web it may live in the browser's local storage.
// Rules:
// - Only the names in WEB_PREFERENCE_NAMES are ever read, written or deleted. Any other name is refused, so a key, a token or any
//   other secret can never be written here by mistake (the browser has no secure store: see web-platform.ts).
// - A value is short and lower case (a mode, a language). A key or a token cannot fit.
// - A storage that is missing, blocked or full is reported as a failure; the callers (loadLanguage, saveThemeMode, ...) already turn it
//   into "default shown, will not stay after a restart". Nothing here throws a name or a value.
import { LANGUAGE_STORAGE_KEY } from "./language-preference.ts";
import { THEME_STORAGE_KEY } from "./theme-preference.ts";

export const WEB_PREFERENCE_NAMES: readonly string[] = Object.freeze([LANGUAGE_STORAGE_KEY, THEME_STORAGE_KEY]);

/** What the browser's local storage offers (the part this app uses). */
export interface WebStorageBackend {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

export type WebPreferenceErrorCode = "name_not_allowed" | "value_not_allowed" | "unavailable";

export class WebPreferenceError extends Error {
  readonly code: WebPreferenceErrorCode;
  constructor(code: WebPreferenceErrorCode) {
    super(`web preference error: ${code}`); // never a name, a value or the browser's own message
    this.name = "WebPreferenceError";
    this.code = code;
  }
}

/** Same shape as the stores of language-preference.ts and theme-preference.ts, plus `delete`. */
export interface WebPreferenceStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}

const VALUE_FORMAT = /^[a-z0-9_-]{1,16}$/;
const isAllowed = (name: unknown): name is string => typeof name === "string" && WEB_PREFERENCE_NAMES.includes(name);

/** `open` gives the browser storage, or null when there is none. It may throw (a blocked storage): that counts as none. */
export function createWebPreferenceStore(open: () => WebStorageBackend | null): WebPreferenceStore {
  const backend = (): WebStorageBackend => {
    let found: WebStorageBackend | null = null;
    try { found = open(); } catch { found = null; }
    if (found === null) throw new WebPreferenceError("unavailable");
    return found;
  };
  return {
    async get(name) {
      if (!isAllowed(name)) return null; // what is not a preference is never read
      return backend().getItem(name);
    },
    async set(name, value) {
      if (!isAllowed(name)) throw new WebPreferenceError("name_not_allowed");
      if (typeof value !== "string" || !VALUE_FORMAT.test(value)) throw new WebPreferenceError("value_not_allowed");
      backend().setItem(name, value);
    },
    async delete(name) {
      if (!isAllowed(name)) throw new WebPreferenceError("name_not_allowed");
      backend().removeItem(name);
    },
  };
}
