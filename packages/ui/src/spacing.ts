// Spacing tokens (task 3.1). One 4-point scale. Values are density-independent pixels.
// RTL: spacing here is direction-free. Screens must use start/end (paddingStart, marginEnd), never left/right.

export const space = Object.freeze({
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const);

export type SpaceStep = keyof typeof space;

/** Named layout measures, so screens never pick their own numbers. */
export const layout = Object.freeze({
  /** Outer padding of a screen on a phone. */
  screenPadding: space[4],
  /** Outer padding of a screen on a tablet or wide window. */
  screenPaddingWide: space[6],
  /** Gap between neighbouring blocks on a screen. */
  sectionGap: space[6],
  /** Gap between neighbouring items inside a block. */
  itemGap: space[3],
  /** Padding inside a card. */
  cardPadding: space[4],
  /** Smallest height or width of anything tappable. */
  touchTarget: space[12],
  /** Height of a large (prominent) button. */
  touchTargetLarge: 56,
  /** Widest a reading column or form may grow on a large window. */
  maxContentWidth: 1280,
  /** Widest a sign-in or setup form may grow (task 3.5), so it stays a card in the middle of a tablet or a window. */
  formMaxWidth: 440,
  /**
   * Empty room kept at the END of every scrolling screen (task 3.8), so the last item can always be scrolled above the translucent
   * system navigation bar (3 buttons are 48 high, gesture bars are lower). The exact bar height needs a native inset API: not decided yet.
   */
  scrollBottomClearance: space[16],
} as const);
