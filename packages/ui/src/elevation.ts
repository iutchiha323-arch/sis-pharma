// Shadow tokens (task 3.4). Pure data and one function; the shadow COLOR is taken from the palette passed in, never written here.
// Light modes (Day, White) lift a card with a soft shadow. Dark modes (Night, Black) use NO shadow: a shadow is invisible on a dark
// canvas and Android draws it as a grey haze, so a card there is separated by its border and its lighter surface instead.

import type { ColorTokens, ThemeMode } from "./colors.ts";
import { isDarkMode } from "./theme-preference.ts";

export const ELEVATION_LEVELS = ["none", "low", "medium"] as const;
export type ElevationLevel = (typeof ELEVATION_LEVELS)[number];

export interface ElevationStyle {
  readonly shadowColor: string;
  readonly shadowOffset: { readonly width: number; readonly height: number };
  readonly shadowOpacity: number;
  readonly shadowRadius: number;
  /** Android. */
  readonly elevation: number;
}

const LIGHT = Object.freeze({
  none: { height: 0, opacity: 0, radius: 0, elevation: 0 },
  low: { height: 1, opacity: 0.08, radius: 4, elevation: 1 },
  medium: { height: 3, opacity: 0.12, radius: 8, elevation: 3 },
} as const);

export function elevationFor(mode: ThemeMode, level: ElevationLevel, colors: Readonly<ColorTokens>): ElevationStyle {
  const t = isDarkMode(mode) ? LIGHT.none : LIGHT[level];
  return Object.freeze({
    shadowColor: colors.text,
    shadowOffset: Object.freeze({ width: 0, height: t.height }),
    shadowOpacity: t.opacity,
    shadowRadius: t.radius,
    elevation: t.elevation,
  });
}
