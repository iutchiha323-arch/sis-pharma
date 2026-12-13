// Direction and language of the web page (task 3.16.6). Pure functions, no React Native and no browser types: Node tests cover every decision.
// On Android the direction is forced through I18nManager (apps/mobile/src/rtl.ts). A browser has no such switch: the direction is the `dir`
// attribute of the page, and the language is its `lang` attribute (screen readers pick the voice from it). The page file is
// apps/mobile/src/rtl.web.ts; it only hands the root element of the page to `applyDocumentDirection`.
//
// Rules:
// - The attributes follow the app language: Arabic is right to left, English left to right. An unknown language gives Arabic (the default).
// - Nothing here throws. A missing root element or one that refuses the change gives null, and the page keeps what it had.
// - On the web the direction is applied at once: there is nothing to restart, so the "restart needed" notice is never shown there.

import { DEFAULT_LANGUAGE, writingDirectionFor, type AppLanguage } from "./rtl.ts";

export interface DocumentAttributes {
  readonly lang: AppLanguage;
  readonly dir: "rtl" | "ltr";
}

/** The `lang` and `dir` of the page for a language code. Only the two app languages exist; anything else is Arabic. */
export function documentAttributesFor(language: string | null | undefined): DocumentAttributes {
  const lang: AppLanguage = language === "en" ? "en" : DEFAULT_LANGUAGE;
  return Object.freeze({ lang, dir: writingDirectionFor(lang) });
}

/** The part of the page's root element that is changed (document.documentElement has both). */
export interface DirectionRoot {
  dir: string;
  lang: string;
}

/** Sets `lang` and `dir` on the root element. Returns what was applied, or null when there is no root or it refused. */
export function applyDocumentDirection(root: DirectionRoot | null | undefined, language: string | null | undefined): DocumentAttributes | null {
  if (root === null || root === undefined) return null;
  const attributes = documentAttributesFor(language);
  try {
    root.lang = attributes.lang;
    root.dir = attributes.dir;
  } catch {
    return null;
  }
  return attributes;
}
