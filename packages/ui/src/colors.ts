// Color tokens for the four appearance modes (task 3.1). The ONLY place a color value may be written.
// Screens read semantic names (surface, text, primary...) and never a hex value. Switching modes is task 3.3.
// Source of the look: the approved PharmaOS reference (white base, navy text, deep teal action, royal-blue accent).

export const THEME_MODES = ["day", "night", "black", "white"] as const;
export type ThemeMode = (typeof THEME_MODES)[number];
export const DEFAULT_THEME_MODE: ThemeMode = "white";

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === "string" && (THEME_MODES as readonly string[]).includes(value);
}

export interface ColorTokens {
  // canvas and cards
  background: string;
  backgroundAlt: string;
  surface: string;
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  // text
  text: string;
  textMuted: string;
  textDisabled: string;
  /** Text and icons on any solid color below (primary, accent, success, warning, danger). */
  onSolid: string;
  // action
  primary: string;
  primaryPressed: string;
  primarySoft: string;
  onPrimarySoft: string;
  // administrative blue, also "information"
  accent: string;
  accentSoft: string;
  onAccentSoft: string;
  // status
  success: string;
  successSoft: string;
  onSuccessSoft: string;
  warning: string;
  warningSoft: string;
  onWarningSoft: string;
  danger: string;
  dangerSoft: string;
  onDangerSoft: string;
  // misc
  focusRing: string;
  /** Dimmer behind dialogs. The only token with an alpha part (#RRGGBBAA). */
  scrim: string;
  /** Six series colors for charts, in order. */
  chart: readonly [string, string, string, string, string, string];
}

const white: ColorTokens = {
  background: "#FFFFFF", backgroundAlt: "#F4F7FB", surface: "#FFFFFF", surfaceMuted: "#EEF3F9",
  border: "#D7E3F7", borderStrong: "#7F93B3",
  text: "#0B1F44", textMuted: "#475A7A", textDisabled: "#8A98B0", onSolid: "#FFFFFF",
  primary: "#0B6B5D", primaryPressed: "#085247", primarySoft: "#DFF0EC", onPrimarySoft: "#0B5448",
  accent: "#0A5C8A", accentSoft: "#E1EEF7", onAccentSoft: "#0A4A70",
  success: "#12805C", successSoft: "#DFF3EA", onSuccessSoft: "#0C5A41",
  warning: "#B45309", warningSoft: "#FDF0DD", onWarningSoft: "#7A3A06",
  danger: "#C42B2B", dangerSoft: "#FCE8E8", onDangerSoft: "#8F1D1D",
  focusRing: "#0A5C8A", scrim: "#0B1F4473",
  chart: ["#0A5C8A", "#0B6B5D", "#904727", "#B45309", "#6B5BA8", "#5B6B85"],
};

// Day: same inks as White on a soft blue-grey canvas with white cards.
const day: ColorTokens = {
  ...white,
  background: "#E9EFF7", backgroundAlt: "#DFE8F3", surface: "#FFFFFF", surfaceMuted: "#F1F5FA",
  border: "#C7D5E8", borderStrong: "#6B82A6",
  textMuted: "#42557A", textDisabled: "#7F8EA8",
};

const night: ColorTokens = {
  background: "#0F1626", backgroundAlt: "#131C30", surface: "#1A2338", surfaceMuted: "#222D47",
  border: "#2F3C5A", borderStrong: "#5F7299",
  text: "#E8EEF9", textMuted: "#A3B3D0", textDisabled: "#6A7BA0", onSolid: "#07101F",
  primary: "#2BBFA2", primaryPressed: "#1FA38A", primarySoft: "#12342F", onPrimarySoft: "#7EE0CC",
  accent: "#38A9E0", accentSoft: "#11304A", onAccentSoft: "#8CD0F5",
  success: "#34D399", successSoft: "#0F3A2C", onSuccessSoft: "#86EFC2",
  warning: "#F5A524", warningSoft: "#3E2C0E", onWarningSoft: "#FCCF7A",
  danger: "#F26B6B", dangerSoft: "#44191C", onDangerSoft: "#FFA9A9",
  focusRing: "#38A9E0", scrim: "#000000A6",
  chart: ["#38A9E0", "#2BBFA2", "#F5A524", "#F26B6B", "#A594F0", "#8FA0BF"],
};

// Black: true black canvas for OLED screens; same accents as Night, cards barely lifted from the canvas.
const black: ColorTokens = {
  ...night,
  background: "#000000", backgroundAlt: "#07090D", surface: "#0D1016", surfaceMuted: "#151A23",
  border: "#252B38", borderStrong: "#5B677D",
  text: "#F2F5FA", textMuted: "#A3AEC2", textDisabled: "#69758B", onSolid: "#000000",
  primarySoft: "#0A2622", accentSoft: "#0B2236", successSoft: "#0B2B21", warningSoft: "#2D200A", dangerSoft: "#331215",
  scrim: "#000000CC",
};

function freeze(t: ColorTokens): Readonly<ColorTokens> {
  return Object.freeze({ ...t, chart: Object.freeze([...t.chart]) as unknown as ColorTokens["chart"] });
}

export const palettes: Readonly<Record<ThemeMode, Readonly<ColorTokens>>> = Object.freeze({
  day: freeze(day),
  night: freeze(night),
  black: freeze(black),
  white: freeze(white),
});

/** The colors of one mode. Anything that is not a known mode gets the default (White). */
export function getColors(mode: ThemeMode | string | null | undefined): Readonly<ColorTokens> {
  return isThemeMode(mode) ? palettes[mode] : palettes[DEFAULT_THEME_MODE];
}
