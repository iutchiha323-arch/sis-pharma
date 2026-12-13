// Applies the layout direction of the app language on the web (task 3.16.6). Metro picks this file on the web instead of rtl.ts;
// rtl.ts (Android, the only file that touches I18nManager) is unchanged. It has the same export and the same shape.
// A browser has no forced direction to restart for: the `dir` and `lang` of the page change at once, so `restartNeeded` is always false.
// The rules (which attributes, what happens without a page) are in @sis/ui (web-direction.ts) and are tested there.
import { applyDocumentDirection, isRtlLanguage, type DirectionRoot } from "@sis/ui";

export interface LayoutDirection {
  readonly rtl: boolean;
  readonly restartNeeded: boolean;
}

/** The root element of the page, or null when there is no page (a test, a server render). */
function pageRoot(): DirectionRoot | null {
  try {
    return (globalThis as unknown as { document?: { documentElement?: DirectionRoot } }).document?.documentElement ?? null;
  } catch {
    return null;
  }
}

export function applyLayoutDirection(language: string): LayoutDirection {
  applyDocumentDirection(pageRoot(), language);
  return { rtl: isRtlLanguage(language), restartNeeded: false };
}
