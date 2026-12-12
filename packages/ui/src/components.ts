// Look of buttons and cards (task 3.4). Pure functions: a palette goes in, the colors and measures of a component come out.
// Colors are only ever read from the palette (colors.ts stays the single place a color is written).
// Rules:
// - Every button is at least `layout.touchTarget` (48) high. A smaller look does not exist.
// - Text on a button background is at least 4.5:1 in every mode, in the normal and the pressed state (a test checks all combinations).
// - A disabled button is visibly different (muted surface, disabled text) and does not rely on color alone: the app also sets the disabled state.
// - Status (information, success, warning, danger) is never color alone either: the app adds a word or an icon (3.9, 3.10).

import type { ColorTokens } from "./colors.ts";
import { layout, space } from "./spacing.ts";
import { radius } from "./radius.ts";
import type { TextRole } from "./typography.ts";

// ---------------------------------------------------------------- buttons

export const BUTTON_VARIANTS = ["primary", "secondary", "danger", "ghost"] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];
export const BUTTON_SIZES = ["regular", "large"] as const;
export type ButtonSize = (typeof BUTTON_SIZES)[number];
export const BUTTON_STATES = ["default", "pressed", "disabled"] as const;
export type ButtonState = (typeof BUTTON_STATES)[number];

export interface ButtonColors {
  /** null = no fill (the canvas shows through). */
  readonly background: string | null;
  readonly text: string;
  /** null = no border. */
  readonly border: string | null;
}

export function buttonColors(variant: ButtonVariant, state: ButtonState, c: Readonly<ColorTokens>): ButtonColors {
  if (state === "disabled") {
    return variant === "ghost"
      ? { background: null, text: c.textDisabled, border: null }
      : { background: c.surfaceMuted, text: c.textDisabled, border: c.border };
  }
  const pressed = state === "pressed";
  switch (variant) {
    case "primary":
      return { background: pressed ? c.primaryPressed : c.primary, text: c.onSolid, border: null };
    case "danger":
      return { background: pressed ? c.onDangerSoft : c.danger, text: pressed ? c.dangerSoft : c.onSolid, border: null };
    case "secondary":
      return { background: pressed ? c.accentSoft : c.surface, text: pressed ? c.onAccentSoft : c.text, border: c.borderStrong };
    case "ghost":
      return { background: pressed ? c.surfaceMuted : null, text: c.primary, border: null };
  }
}

export interface ButtonMetrics {
  readonly minHeight: number;
  readonly paddingHorizontal: number;
  readonly paddingVertical: number;
  readonly borderRadius: number;
  readonly borderWidth: number;
  readonly textRole: TextRole;
}

export function buttonMetrics(size: ButtonSize): ButtonMetrics {
  return size === "large"
    ? { minHeight: layout.touchTargetLarge, paddingHorizontal: space[6], paddingVertical: space[3], borderRadius: radius.md, borderWidth: 1, textRole: "bodyLarge" }
    : { minHeight: layout.touchTarget, paddingHorizontal: space[5], paddingVertical: space[2], borderRadius: radius.md, borderWidth: 1, textRole: "label" };
}

// ---------------------------------------------------------------- cards

export const CARD_VARIANTS = ["default", "muted"] as const;
export type CardVariant = (typeof CARD_VARIANTS)[number];

export interface CardColors {
  readonly background: string;
  readonly border: string;
  readonly text: string;
  readonly textMuted: string;
}

export function cardColors(variant: CardVariant, pressed: boolean, c: Readonly<ColorTokens>): CardColors {
  const background = pressed ? c.surfaceMuted : variant === "muted" ? c.surfaceMuted : c.surface;
  return { background, border: c.border, text: c.text, textMuted: c.textMuted };
}

export const CARD_METRICS = Object.freeze({
  padding: layout.cardPadding,
  gap: layout.itemGap,
  borderRadius: radius.lg,
  borderWidth: 1,
  /** Width of the solid bar at the start edge of a status card. */
  accentWidth: space[1],
} as const);

// ---------------------------------------------------------------- status

export const STATUS_KINDS = ["info", "success", "warning", "danger"] as const;
export type StatusKind = (typeof STATUS_KINDS)[number];

export interface StatusColors {
  readonly background: string;
  readonly text: string;
  /** The solid bar at the start edge of a status card. */
  readonly accent: string;
}

export function statusColors(kind: StatusKind, c: Readonly<ColorTokens>): StatusColors {
  switch (kind) {
    case "info": return { background: c.accentSoft, text: c.onAccentSoft, accent: c.accent };
    case "success": return { background: c.successSoft, text: c.onSuccessSoft, accent: c.success };
    case "warning": return { background: c.warningSoft, text: c.onWarningSoft, accent: c.warning };
    case "danger": return { background: c.dangerSoft, text: c.onDangerSoft, accent: c.danger };
  }
}

// ---------------------------------------------------------------- text fields (task 3.5)
// First made for the sign-in and setup screens (3.5). Keyboard, field kinds and scrolling rules are in keyboard.ts (3.8).
// A field is never told apart by color alone: an error also shows its message in words under the field.

export const FIELD_STATES = ["default", "focused", "error", "disabled"] as const;
export type FieldState = (typeof FIELD_STATES)[number];

export interface FieldColors {
  readonly background: string;
  readonly border: string;
  readonly text: string;
  readonly placeholder: string;
  /** The message under the field (hint or error). */
  readonly message: string;
}

export function fieldColors(state: FieldState, c: Readonly<ColorTokens>): FieldColors {
  switch (state) {
    case "disabled":
      return { background: c.surfaceMuted, border: c.border, text: c.textDisabled, placeholder: c.textDisabled, message: c.textMuted };
    case "error":
      return { background: c.surface, border: c.danger, text: c.text, placeholder: c.textMuted, message: c.danger };
    case "focused":
      return { background: c.surface, border: c.focusRing, text: c.text, placeholder: c.textMuted, message: c.textMuted };
    case "default":
      return { background: c.surface, border: c.borderStrong, text: c.text, placeholder: c.textMuted, message: c.textMuted };
  }
}

export const FIELD_METRICS = Object.freeze({
  minHeight: layout.touchTarget,
  borderRadius: radius.md,
  borderWidth: 1,
  focusedBorderWidth: 2,
  paddingHorizontal: space[4],
  paddingVertical: space[2],
  textRole: "body" as TextRole,
  /** A multi-line field (notes) starts two touch targets high and grows with its text. */
  multilineMinHeight: layout.touchTarget * 2,
} as const);
