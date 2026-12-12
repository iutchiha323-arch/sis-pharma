// Corner radius tokens (task 3.4). One scale, so no screen picks its own number. Values are density-independent pixels.

export const radius = Object.freeze({
  none: 0,
  /** Small chips, badges, inline messages. */
  sm: 8,
  /** Buttons, inputs, options. */
  md: 12,
  /** Cards and sheets. */
  lg: 16,
  /** Fully round: pills and round swatches. */
  pill: 999,
} as const);

export type RadiusStep = keyof typeof radius;
