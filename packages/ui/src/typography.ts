// Typography tokens (task 3.2). Arabic first: the font is Cairo (SIL Open Font License 1.1), see docs/ARCHITECTURE.md.
// This file is pure data. Loading the font files is apps/mobile/src/fonts.ts, which uses these family names as keys.
//
// Rules that come from Arabic and from Android:
// - One family name per weight. Android ignores fontWeight for a custom font, so a weight is chosen by family, never by fontWeight.
// - No letterSpacing: it breaks the joining of Arabic letters.
// - Generous line height (at least 1.4 times the size): Arabic has tall and deep marks.

export const fontFamily = Object.freeze({
  regular: "Cairo_400Regular",
  medium: "Cairo_500Medium",
  semibold: "Cairo_600SemiBold",
  bold: "Cairo_700Bold",
} as const);

export type FontWeightName = keyof typeof fontFamily;

export const fontSize = Object.freeze({
  caption: 12,
  bodySmall: 14,
  body: 16,
  bodyLarge: 18,
  title: 20,
  heading: 24,
  display: 32,
} as const);

export interface TextStyleToken {
  readonly fontFamily: string;
  readonly fontSize: number;
  readonly lineHeight: number;
}

function style(weight: FontWeightName, size: number, lineHeight: number): TextStyleToken {
  return Object.freeze({ fontFamily: fontFamily[weight], fontSize: size, lineHeight });
}

/** Ready-made text styles. Spread one into a style: { ...textStyles.body, color: colors.text }. */
export const textStyles = Object.freeze({
  display: style("bold", fontSize.display, 46),
  heading: style("bold", fontSize.heading, 36),
  title: style("semibold", fontSize.title, 30),
  bodyLarge: style("regular", fontSize.bodyLarge, 28),
  body: style("regular", fontSize.body, 26),
  bodySmall: style("regular", fontSize.bodySmall, 22),
  /** Buttons, tabs and field labels. */
  label: style("semibold", fontSize.body, 24),
  caption: style("regular", fontSize.caption, 20),
});

export type TextRole = keyof typeof textStyles;
