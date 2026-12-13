// The app button (task 3.4). Colors and measures come from @sis/ui (buttonColors, buttonMetrics); nothing is written here.
// Never smaller than the 48 touch target. While `loading` or `disabled` it cannot be pressed (so a double tap cannot send an action twice)
// and it says so to screen readers. A label is required: a button without words is not accepted.
import { ActivityIndicator, StyleSheet, Text } from "react-native";
import { FocusPressable } from "./FocusPressable";
import { DEFAULT_LANGUAGE, buttonColors, buttonMetrics, textStyles, writingDirectionFor, space, type ButtonSize, type ButtonState, type ButtonVariant } from "@sis/ui";
import { useTheme } from "../theme";

export interface ButtonProps {
  readonly label: string;
  readonly onPress: () => void;
  readonly variant?: ButtonVariant;
  readonly size?: ButtonSize;
  readonly disabled?: boolean;
  /** Shows a spinner and blocks presses until the work is done. */
  readonly loading?: boolean;
  /** Stretches across the width of its container. */
  readonly fullWidth?: boolean;
}

const direction = writingDirectionFor(DEFAULT_LANGUAGE);

export function Button({ label, onPress, variant = "primary", size = "regular", disabled = false, loading = false, fullWidth = false }: ButtonProps) {
  const { colors } = useTheme();
  const metrics = buttonMetrics(size);
  const inactive = disabled || loading;
  const stateFor = (pressed: boolean): ButtonState => (disabled ? "disabled" : pressed ? "pressed" : "default");
  return (
    <FocusPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: inactive, busy: loading }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => {
        const c = buttonColors(variant, stateFor(pressed), colors);
        return [
          styles.base,
          { minHeight: metrics.minHeight, paddingHorizontal: metrics.paddingHorizontal, paddingVertical: metrics.paddingVertical, borderRadius: metrics.borderRadius, borderWidth: c.border === null ? 0 : metrics.borderWidth },
          c.background === null ? null : { backgroundColor: c.background },
          c.border === null ? null : { borderColor: c.border },
          fullWidth ? styles.full : null,
        ];
      }}
    >
      {({ pressed }) => {
        const c = buttonColors(variant, stateFor(pressed), colors);
        return (
          <>
            {loading ? <ActivityIndicator size="small" color={c.text} /> : null}
            <Text style={{ ...textStyles[metrics.textRole], color: c.text, textAlign: "center", writingDirection: direction }}>{label}</Text>
          </>
        );
      }}
    </FocusPressable>
  );
}

const styles = StyleSheet.create({
  base: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space[2] },
  full: { alignSelf: "stretch" },
});
