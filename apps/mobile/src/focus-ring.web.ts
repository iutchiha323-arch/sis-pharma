// The focus ring on the web (task 3.16.6). A control gets a ring only when the focus came from the keyboard (Tab, arrows...), never after a click.
// The decisions (which key counts, when the ring shows, how it looks) are in @sis/ui (focus-ring.ts) and are tested there.
// This file only listens to the page: one set of listeners for the whole app, added once, in the capture phase so no control can swallow the event.
import { useEffect, useMemo, useState } from "react";
import { createModalityTracker, focusRingStyle, ringVisible, type FocusRing } from "@sis/ui";
import { useTheme } from "./theme";

interface KeyEventLike {
  readonly key?: unknown;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
}
interface PageEvents {
  addEventListener(type: string, listener: (event: KeyEventLike) => void, capture?: boolean): void;
}

const tracker = createModalityTracker();
let listening = false;

function listenOnce(): void {
  if (listening) return;
  let page: PageEvents | undefined;
  try {
    page = (globalThis as unknown as { document?: PageEvents }).document;
  } catch {
    page = undefined;
  }
  if (page === undefined) return;
  page.addEventListener("keydown", (event) => tracker.keyDown(event.key, { ctrl: event.ctrlKey === true, alt: event.altKey === true, meta: event.metaKey === true }), true);
  for (const type of ["mousedown", "pointerdown", "touchstart"]) page.addEventListener(type, () => tracker.pointer(), true);
  listening = true;
}

export function useFocusRing(): FocusRing {
  const { colors } = useTheme();
  const [visible, setVisible] = useState(false);
  useEffect(listenOnce, []);
  return useMemo<FocusRing>(() => ({
    ringStyle: focusRingStyle(colors, visible),
    focusProps: {
      onFocus: () => setVisible(ringVisible(true, tracker.current())),
      onBlur: () => setVisible(false),
    },
  }), [colors, visible]);
}
