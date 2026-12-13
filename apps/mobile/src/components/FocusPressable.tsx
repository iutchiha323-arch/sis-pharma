// A Pressable that shows the keyboard focus ring (task 3.16.6). Every control the person can press uses this one instead of Pressable,
// so every control shows the ring the same way (a scan in scripts/test/web-focus-notice.test.mjs keeps it so).
// It takes the same props as Pressable. On Android the ring never shows (focus-ring.ts), so nothing changes there.
import { Pressable, type PressableProps, type PressableStateCallbackType, type StyleProp, type ViewStyle } from "react-native";
import { useFocusRing } from "../focus-ring";

export function FocusPressable({ style, onFocus, onBlur, ...rest }: PressableProps) {
  const { ringStyle, focusProps } = useFocusRing();
  return (
    <Pressable
      {...rest}
      onFocus={(event) => { focusProps.onFocus(); onFocus?.(event); }}
      onBlur={(event) => { focusProps.onBlur(); onBlur?.(event); }}
      style={(state: PressableStateCallbackType): StyleProp<ViewStyle> => [typeof style === "function" ? style(state) : style, ringStyle]}
    />
  );
}
