// Choosing and remembering the appearance mode (task 3.3). Pure functions, no React Native, no platform storage.
// The four modes and their colors are in colors.ts (3.1). This file only decides WHICH mode is shown and keeps that choice.
// The app gives it a small store (get/set by name); here the store is only an interface, so Node tests can use a fake one.
//
// Rules:
// - Nothing stored, a damaged value, or a store that cannot be read: the default mode (White). Never an exception, never a blank screen.
// - A damaged stored value is not erased on load. It is replaced only when the person picks a mode.
// - Saving writes, then reads back. A failure is reported as `false`, so the screen can say the choice will not survive a restart.
// - Saves run one after another in the order of the taps, so a slow earlier write can never overwrite a later choice.

import { DEFAULT_THEME_MODE, THEME_MODES, isThemeMode, type ThemeMode } from "./colors.ts";

/** Name of the stored choice. It is a preference, not a secret. */
export const THEME_STORAGE_KEY = "sis.theme.mode";

export interface ThemeStore {
  get(name: string): Promise<string | null | undefined>;
  set(name: string, value: string): Promise<void>;
}

export type ThemeLoadSource = "stored" | "default" | "invalid" | "unreadable";

export interface ThemeLoadResult {
  readonly mode: ThemeMode;
  readonly source: ThemeLoadSource;
}

/** Exactly one of the four names, written exactly. Anything else is null (no trimming, no case change). */
export function parseThemeMode(raw: unknown): ThemeMode | null {
  return isThemeMode(raw) ? raw : null;
}

/** The mode to show at start. Never throws. */
export async function loadThemeMode(store: ThemeStore): Promise<ThemeLoadResult> {
  let raw: string | null | undefined;
  try {
    raw = await store.get(THEME_STORAGE_KEY);
  } catch {
    return { mode: DEFAULT_THEME_MODE, source: "unreadable" };
  }
  if (raw === null || raw === undefined) return { mode: DEFAULT_THEME_MODE, source: "default" };
  const mode = parseThemeMode(raw);
  return mode === null ? { mode: DEFAULT_THEME_MODE, source: "invalid" } : { mode, source: "stored" };
}

/** True only if the mode was written AND read back equal. Never throws. */
export async function saveThemeMode(store: ThemeStore, mode: ThemeMode): Promise<boolean> {
  if (!isThemeMode(mode)) return false;
  try {
    await store.set(THEME_STORAGE_KEY, mode);
    return (await store.get(THEME_STORAGE_KEY)) === mode;
  } catch {
    return false;
  }
}

export interface ThemeSaver {
  /** Saves after every earlier save has finished. Resolves with the result of this save only. Never rejects. */
  save(mode: ThemeMode): Promise<boolean>;
}

export function createThemeSaver(store: ThemeStore): ThemeSaver {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    save(mode: ThemeMode): Promise<boolean> {
      const run = tail.then(() => saveThemeMode(store, mode));
      tail = run;
      return run;
    },
  };
}

/** The next mode in the order Day, Night, Black, White, and back to Day. An unknown value gives the default. */
export function nextThemeMode(mode: ThemeMode | string | null | undefined): ThemeMode {
  const index = THEME_MODES.findIndex((m) => m === mode);
  if (index < 0) return DEFAULT_THEME_MODE;
  return THEME_MODES[(index + 1) % THEME_MODES.length] ?? DEFAULT_THEME_MODE;
}

/** Night and Black have a dark canvas. */
export function isDarkMode(mode: ThemeMode): boolean {
  return mode === "night" || mode === "black";
}

/** Status bar icons: dark icons on a light canvas, light icons on a dark one. Same words as React Native's StatusBar. */
export function statusBarStyleFor(mode: ThemeMode): "dark-content" | "light-content" {
  return isDarkMode(mode) ? "light-content" : "dark-content";
}

/** Names shown to the person, Arabic first (English is task 3.15). */
export const THEME_MODE_LABELS: Readonly<Record<ThemeMode, { readonly ar: string; readonly en: string }>> = Object.freeze({
  day: Object.freeze({ ar: "نهاري", en: "Day" }),
  night: Object.freeze({ ar: "ليلي", en: "Night" }),
  black: Object.freeze({ ar: "أسود", en: "Black" }),
  white: Object.freeze({ ar: "أبيض", en: "White" }),
});
