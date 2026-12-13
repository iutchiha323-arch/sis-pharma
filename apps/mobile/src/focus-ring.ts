// The focus ring on Android (task 3.16.6): none. A phone is used by touch, and the system draws its own focus for an attached keyboard.
// The web has its own file, focus-ring.web.ts (Metro picks it there); both export `useFocusRing` with the same shape.
import type { FocusRing } from "@sis/ui";

const NOTHING: FocusRing = Object.freeze({
  ringStyle: null,
  focusProps: Object.freeze({ onFocus: () => undefined, onBlur: () => undefined }),
});

export function useFocusRing(): FocusRing {
  return NOTHING;
}
