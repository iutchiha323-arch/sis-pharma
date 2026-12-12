// Input fields, keyboard and scrolling (task 3.8). Pure functions, no React Native: Node tests cover every decision here.
// The app side (apps/mobile/src/components/FormScroll.tsx and TextField.tsx) only measures, calls these and scrolls.
//
// Rules:
// - The field being typed in is never left under the keyboard or under the top edge: the screen scrolls it into view, with a margin.
// - Any bad input (NaN, a missing measure) gives "do not move": a screen never jumps because of a measuring error.
// - Numbers are typed on the Arabic keyboard too: Arabic-Indic and Persian digits become 0-9 as they are typed, so what the person
//   SEES in the field is what is stored (nothing changes silently later). Letters and other signs are dropped in number fields.
// - A comma or an Arabic comma or the Arabic decimal mark in a decimal field becomes the decimal point (the decimal key of many
//   keyboards types a comma). The Arabic thousands mark is dropped. Negative numbers are not typed in a field: reversals are separate operations.
// - Return key: "next" moves to the next field without closing the keyboard; the last field closes it ("done") and then acts.

import type { AppLanguage } from "./rtl.ts";
import { DEFAULT_LANGUAGE } from "./rtl.ts";
import { space } from "./spacing.ts";

export const KEYBOARD_RULES = Object.freeze({
  /** Room kept between a revealed field and the keyboard or the top edge. */
  revealMargin: space[4],
  /** Milliseconds between scroll events the app asks for (the app remembers the offset to compute the next move). */
  scrollEventThrottle: 16,
} as const);

function finite(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/** Round to a whole number and never return -0 (so equal moves compare equal). */
function whole(value: number): number {
  const rounded = Math.round(value);
  return rounded === 0 ? 0 : rounded;
}

// ---------------------------------------------------------------- keyboard and scrolling

/** How far the keyboard covers the bottom of a view (0 when it does not, or when a measure is missing). */
export function keyboardOverlap(input: { readonly viewBottom: number; readonly keyboardTop: number | null }): number {
  if (!finite(input.viewBottom) || input.keyboardTop === null || !finite(input.keyboardTop)) return 0;
  return Math.max(0, whole(input.viewBottom - input.keyboardTop));
}

export interface RevealInput {
  /** Top and bottom of the field, and of the scrolling view, in the SAME coordinates (the window). */
  readonly fieldTop: number;
  readonly fieldBottom: number;
  readonly viewTop: number;
  readonly viewBottom: number;
  /** Top edge of the keyboard in the same coordinates, or null when it is not shown. */
  readonly keyboardTop: number | null;
  readonly margin: number;
}

/**
 * How many pixels to scroll so the field is fully visible: positive = scroll down (content moves up), negative = scroll up, 0 = stay.
 * A field taller than the room that is visible is lined up with the top, so its start (the label and the first line) is what shows.
 */
export function scrollDeltaToReveal(input: RevealInput): number {
  const { fieldTop, fieldBottom, viewTop, viewBottom, keyboardTop, margin } = input;
  if (![fieldTop, fieldBottom, viewTop, viewBottom, margin].every(finite)) return 0;
  if (fieldBottom < fieldTop || viewBottom <= viewTop) return 0;
  const cover = keyboardTop !== null && finite(keyboardTop) ? keyboardTop : Number.POSITIVE_INFINITY;
  const gap = Math.max(0, margin);
  const top = viewTop + gap;
  const bottom = Math.min(viewBottom, cover) - gap;
  if (bottom <= top) return 0; // nothing usable is visible (the keyboard covers almost everything): do not jump
  if (fieldBottom - fieldTop > bottom - top) return whole(fieldTop - top);
  if (fieldTop < top) return whole(fieldTop - top);
  if (fieldBottom > bottom) return whole(fieldBottom - bottom);
  return 0;
}

/** The scroll offset after a move. Never below 0; a bad number leaves the offset where it was. */
export function nextScrollOffset(current: number, delta: number): number {
  const base = finite(current) ? Math.max(0, current) : 0;
  return finite(delta) ? Math.max(0, whole(base + delta)) : whole(base);
}

// ---------------------------------------------------------------- return key

export type ReturnKey = "next" | "done";
export type SubmitBehavior = "submit" | "blurAndSubmit" | "newline";

/** Every field but the last says "next"; the last says "done". A single field is the last one. */
export function returnKeyFor(index: number, count: number): ReturnKey {
  return Number.isInteger(index) && Number.isInteger(count) && index >= 0 && index < count - 1 ? "next" : "done";
}

/** "next" keeps the keyboard open (the screen moves the cursor); anything else closes it and then acts. A multi-line field only makes a new line. */
export function submitBehaviorFor(returnKey: string | undefined, multiline: boolean): SubmitBehavior {
  if (multiline) return "newline";
  return returnKey === "next" ? "submit" : "blurAndSubmit";
}

// ---------------------------------------------------------------- kinds of field

export const FIELD_KINDS = ["text", "username", "password", "integer", "decimal", "phone", "email", "search", "multiline"] as const;
export type FieldKind = (typeof FIELD_KINDS)[number];

export interface FieldInputProfile {
  readonly keyboardType: "default" | "number-pad" | "decimal-pad" | "phone-pad" | "email-address";
  /** Language of what is TYPED: Latin for names of accounts, numbers, phones and e-mail, even in an Arabic screen. */
  readonly contentLanguage: AppLanguage;
  readonly multiline: boolean;
  /** Typing over the old number is the usual way to change a quantity, so the whole value is selected on focus. */
  readonly selectOnFocus: boolean;
}

const profile = (p: FieldInputProfile): FieldInputProfile => Object.freeze(p);

const PROFILES: Readonly<Record<FieldKind, FieldInputProfile>> = Object.freeze({
  text: profile({ keyboardType: "default", contentLanguage: DEFAULT_LANGUAGE, multiline: false, selectOnFocus: false }),
  username: profile({ keyboardType: "default", contentLanguage: "en", multiline: false, selectOnFocus: false }),
  password: profile({ keyboardType: "default", contentLanguage: "en", multiline: false, selectOnFocus: false }),
  integer: profile({ keyboardType: "number-pad", contentLanguage: "en", multiline: false, selectOnFocus: true }),
  decimal: profile({ keyboardType: "decimal-pad", contentLanguage: "en", multiline: false, selectOnFocus: true }),
  phone: profile({ keyboardType: "phone-pad", contentLanguage: "en", multiline: false, selectOnFocus: false }),
  email: profile({ keyboardType: "email-address", contentLanguage: "en", multiline: false, selectOnFocus: false }),
  search: profile({ keyboardType: "default", contentLanguage: DEFAULT_LANGUAGE, multiline: false, selectOnFocus: false }),
  multiline: profile({ keyboardType: "default", contentLanguage: DEFAULT_LANGUAGE, multiline: true, selectOnFocus: false }),
});

export function fieldInputProfile(kind: FieldKind): FieldInputProfile {
  return PROFILES[kind];
}

// ---------------------------------------------------------------- number typing

/** Arabic-Indic (U+0660..0669) and Extended Arabic-Indic / Persian (U+06F0..06F9) digits become 0-9. Everything else is kept. */
export function toWesternDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (ch) => {
    const code = ch.charCodeAt(0);
    return String(code >= 0x06f0 ? code - 0x06f0 : code - 0x0660);
  });
}

export interface SanitizeOptions {
  /** Decimal fields only: digits kept after the point (extra digits are dropped as typed). */
  readonly maxFractionDigits?: number;
}

const DECIMAL_MARKS = new Set([".", ",", "\u060C", "\u066B"]); // point, comma, Arabic comma, Arabic decimal mark

/**
 * What a field keeps of what was typed. Only number and phone fields change the text; the others return it untouched
 * (a name, a password or a note is never edited behind the person's back).
 */
export function sanitizeFieldText(kind: FieldKind, text: string, options: SanitizeOptions = {}): string {
  if (kind !== "integer" && kind !== "decimal" && kind !== "phone") return text;
  const latin = toWesternDigits(text);
  if (kind === "integer") return latin.replace(/[^0-9]/g, "");
  if (kind === "phone") {
    const digits = latin.replace(/[^0-9]/g, "");
    return latin.trimStart().startsWith("+") ? `+${digits}` : digits;
  }
  const maxFraction = finite(options.maxFractionDigits) ? Math.max(0, Math.floor(options.maxFractionDigits)) : Number.POSITIVE_INFINITY;
  let out = "";
  let seenPoint = false;
  let fraction = 0;
  for (const ch of latin) {
    if (ch >= "0" && ch <= "9") {
      if (seenPoint) {
        if (fraction >= maxFraction) continue;
        fraction += 1;
      }
      out += ch;
    } else if (DECIMAL_MARKS.has(ch) && !seenPoint && maxFraction > 0) {
      seenPoint = true;
      out += ".";
    }
  }
  return out;
}
