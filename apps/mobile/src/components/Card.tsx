// The app card (task 3.4). Colors, radius, padding and shadow come from @sis/ui. Light modes lift the card with a soft shadow,
// dark modes separate it with its border (see elevation.ts). With `status` it becomes an information, success, warning or danger
// card: a soft tint with a solid bar at the start edge; the message itself must still say what it is in words (3.9, 3.10).
// With `onPress` it is one tappable area of at least 48 high.
import { createContext, useContext, type ReactNode } from "react";
import { Text, View } from "react-native";
import { FocusPressable } from "./FocusPressable";
import { CARD_METRICS, DEFAULT_LANGUAGE, cardColors, elevationFor, layout, statusColors, textStyles, writingDirectionFor, type CardVariant, type ElevationLevel, type StatusKind, type TextRole } from "@sis/ui";
import { useTheme } from "../theme";

export interface CardProps {
  readonly children: ReactNode;
  readonly variant?: CardVariant;
  readonly status?: StatusKind;
  readonly elevation?: ElevationLevel;
  readonly onPress?: () => void;
  /** Required for a tappable card: what pressing it does. */
  readonly accessibilityLabel?: string;
}

interface CardInk { readonly text: string; readonly muted: string }
const InkContext = createContext<CardInk | null>(null);
const direction = writingDirectionFor(DEFAULT_LANGUAGE);

export function Card({ children, variant = "default", status, elevation = "low", onPress, accessibilityLabel }: CardProps) {
  const { colors, mode } = useTheme();
  const shadow = elevationFor(mode, elevation, colors);
  const look = (pressed: boolean) => {
    const base = cardColors(variant, pressed, colors);
    if (status === undefined) {
      return { ink: { text: base.text, muted: base.textMuted }, style: { backgroundColor: base.background, borderColor: base.border } };
    }
    const s = statusColors(status, colors);
    return { ink: { text: s.text, muted: s.text }, style: { backgroundColor: s.background, borderColor: base.border, borderStartColor: s.accent, borderStartWidth: CARD_METRICS.accentWidth } };
  };
  const shape = { borderWidth: CARD_METRICS.borderWidth, borderRadius: CARD_METRICS.borderRadius, padding: CARD_METRICS.padding, gap: CARD_METRICS.gap, ...shadow };

  if (onPress === undefined) {
    const l = look(false);
    return <InkContext.Provider value={l.ink}><View style={[shape, l.style]}>{children}</View></InkContext.Provider>;
  }
  return (
    <FocusPressable
      accessibilityRole="button"
      {...(accessibilityLabel === undefined ? {} : { accessibilityLabel })}
      onPress={onPress}
      style={({ pressed }) => [shape, { minHeight: layout.touchTarget }, look(pressed).style]}
    >
      {({ pressed }) => <InkContext.Provider value={look(pressed).ink}>{children}</InkContext.Provider>}
    </FocusPressable>
  );
}

/** Text inside a card: takes the right ink for the card it is in (also on a status tint). */
export function CardText({ children, role = "body", muted = false }: { readonly children: ReactNode; readonly role?: TextRole; readonly muted?: boolean }) {
  const { colors } = useTheme();
  const ink = useContext(InkContext);
  const color = ink === null ? (muted ? colors.textMuted : colors.text) : muted ? ink.muted : ink.text;
  return <Text style={{ ...textStyles[role], color, writingDirection: direction }}>{children}</Text>;
}
