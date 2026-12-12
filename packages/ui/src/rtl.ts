// Language and direction rules (task 3.2). Pure functions, no React Native.
// Arabic is the primary language, English the second (task 3.15). Direction follows the language.
// Screens must use start/end (paddingStart, marginEnd, borderStartWidth), never left/right, so one layout serves both.

export const SUPPORTED_LANGUAGES = ["ar", "en"] as const;
export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];
export const DEFAULT_LANGUAGE: AppLanguage = "ar";

const RTL_CODES = new Set(["ar", "fa", "he", "ur", "ps", "sd", "ug", "yi", "dv", "ckb"]);

/** True when the language code (ar, ar-MR, AR_mr...) is written right to left. */
export function isRtlLanguage(code: string | null | undefined): boolean {
  if (typeof code !== "string") return false;
  const base = code.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  return RTL_CODES.has(base);
}

export function writingDirectionFor(code: string | null | undefined): "rtl" | "ltr" {
  return isRtlLanguage(code) ? "rtl" : "ltr";
}
