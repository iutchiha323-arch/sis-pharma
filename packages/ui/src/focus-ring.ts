// Focus ring for keyboard users on the web (task 3.16.6). Pure functions, no React Native and no browser types: Node tests cover every decision.
// A person who moves with the Tab key must always see which control has the focus. A person who clicks with the mouse must not get a ring
// on every button they click (this is the rule browsers call "focus-visible"). So the ring is drawn only when the focus came from the keyboard.
// Android has no keyboard focus in normal use: apps/mobile/src/focus-ring.ts never draws a ring there.
//
// Rules:
// - The ring color is the palette's `focusRing` (at least 3:1 on the canvas and on cards in the four modes, tested in colors.test.ts).
// - The ring is an outline OUTSIDE the control, so it never moves or resizes the layout.
// - Any bad input leaves the input mode as it was: a measuring or event error never makes a ring appear or vanish.

import type { ColorTokens } from "./colors.ts";

export const FOCUS_RING_METRICS = Object.freeze({
  /** Thickness of the ring (the same as the focused border of a field, FIELD_METRICS.focusedBorderWidth). */
  width: 2,
  /** Gap between the control and its ring. */
  offset: 2,
} as const);

export interface FocusRingStyle {
  readonly outlineStyle: "solid";
  readonly outlineWidth: number;
  readonly outlineOffset: number;
  readonly outlineColor: string;
}

/** The ring to draw, or null when none must show. */
export function focusRingStyle(colors: Pick<ColorTokens, "focusRing">, visible: boolean): FocusRingStyle | null {
  if (!visible) return null;
  return Object.freeze({
    outlineStyle: "solid" as const,
    outlineWidth: FOCUS_RING_METRICS.width,
    outlineOffset: FOCUS_RING_METRICS.offset,
    outlineColor: colors.focusRing,
  });
}

// ---------------------------------------------------------------- how the person is moving

/** Which device moved the focus last. "unknown" is before any key or pointer was seen. */
export type InputModality = "keyboard" | "pointer" | "unknown";

export interface KeyModifiers {
  readonly ctrl?: boolean;
  readonly alt?: boolean;
  readonly meta?: boolean;
}

/** Keys that only change how the next key is read. Pressing one of them alone does not mean the person moves with the keyboard. */
const MODIFIER_KEYS: ReadonlySet<string> = new Set([
  "Shift", "Control", "Alt", "AltGraph", "Meta", "OS", "Super", "Hyper", "Fn", "FnLock",
  "CapsLock", "NumLock", "ScrollLock", "Symbol", "SymbolLock", "Dead", "Unidentified",
]);

/** The input mode after a key went down. A lone modifier, or a shortcut (Ctrl, Alt or Meta held), changes nothing. */
export function modalityAfterKey(current: InputModality, key: unknown, modifiers: KeyModifiers = {}): InputModality {
  if (typeof key !== "string" || key === "" || MODIFIER_KEYS.has(key)) return current;
  if (modifiers.ctrl === true || modifiers.alt === true || modifiers.meta === true) return current;
  return "keyboard";
}

/** The ring shows only for a control that has the focus AND got it from the keyboard. */
export function ringVisible(focused: boolean, modality: InputModality): boolean {
  return focused && modality === "keyboard";
}

export interface ModalityTracker {
  current(): InputModality;
  /** A key went down (the browser's `key` value and the modifiers held). */
  keyDown(key: unknown, modifiers?: KeyModifiers): void;
  /** The mouse, a pen or a finger was pressed. */
  pointer(): void;
}

export function createModalityTracker(): ModalityTracker {
  let modality: InputModality = "unknown";
  return {
    current: () => modality,
    keyDown: (key, modifiers) => { modality = modalityAfterKey(modality, key, modifiers); },
    pointer: () => { modality = "pointer"; },
  };
}

/** What a control gets to draw the ring. */
export interface FocusRing {
  readonly ringStyle: FocusRingStyle | null;
  readonly focusProps: { readonly onFocus: () => void; readonly onBlur: () => void };
}
