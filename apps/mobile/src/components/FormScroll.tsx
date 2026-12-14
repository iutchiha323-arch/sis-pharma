// The scrolling frame of every screen that has text fields (task 3.8).
// What it does, in order of need:
// - keeps a field that is being typed in visible: when a field gets focus (and again when the keyboard has finished opening) the frame
//   measures the field and the view and scrolls by the amount decided in @sis/ui (scrollDeltaToReveal). Nothing is guessed here.
// - keeps room under the content equal to the part of the view the keyboard covers (keyboardOverlap), so the last field can be scrolled
//   above the keyboard whether the window was resized by the system or not (edge-to-edge Android does not always resize it).
// - keeps taps working while the keyboard is open (a tap on a button is not swallowed to close the keyboard) and closes the keyboard on drag.
// - ends with layout.scrollBottomClearance, so the last item can be scrolled above the translucent navigation bar.
// A field outside this frame simply does not scroll (useFieldReveal gives null).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from "react";
import { Keyboard, ScrollView, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle } from "react-native";
import { KEYBOARD_RULES, keyboardOverlap, nextScrollOffset, scrollDeltaToReveal } from "@sis/ui";

/** The measurable box around one field (label, input and message). */
export type FieldFrame = ComponentRef<typeof View>;

export interface FieldReveal {
  /** Scroll so this field is visible. Call it when the field gets focus. */
  readonly reveal: (target: RefObject<FieldFrame | null>) => void;
  /** The field lost focus: it is no longer the one to keep in view. */
  readonly release: (target: RefObject<FieldFrame | null>) => void;
}

const RevealContext = createContext<FieldReveal | null>(null);

export function useFieldReveal(): FieldReveal | null {
  return useContext(RevealContext);
}

/** For fields in a layer above the screen (a dialog): they must not scroll the screen behind it. */
export function NoFieldReveal({ children }: { readonly children: ReactNode }) {
  return <RevealContext.Provider value={null}>{children}</RevealContext.Provider>;
}

export interface FormScrollProps {
  /** Style of the frame (it must fill the screen: flex 1 and the canvas color). */
  readonly style?: StyleProp<ViewStyle>;
  /** Style of the scrolling content. */
  readonly contentStyle?: StyleProp<ViewStyle>;
  readonly children: ReactNode;
}

const styles = StyleSheet.create({ fill: { flex: 1 } });

export function FormScroll({ style, contentStyle, children }: FormScrollProps) {
  const frameRef = useRef<FieldFrame | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);
  const offset = useRef(0);
  const keyboardTop = useRef<number | null>(null);
  const focused = useRef<RefObject<FieldFrame | null> | null>(null);
  const [overlap, setOverlap] = useState(0);

  const reveal = useCallback((target: RefObject<FieldFrame | null>) => {
    focused.current = target;
    const frame = frameRef.current;
    const field = target.current;
    if (frame === null || field === null) return;
    frame.measureInWindow((_viewX, viewTop, _viewWidth, viewHeight) => {
      field.measureInWindow((_fieldX, fieldTop, _fieldWidth, fieldHeight) => {
        const delta = scrollDeltaToReveal({
          fieldTop, fieldBottom: fieldTop + fieldHeight, viewTop, viewBottom: viewTop + viewHeight,
          keyboardTop: keyboardTop.current, margin: KEYBOARD_RULES.revealMargin,
        });
        if (delta !== 0) scrollRef.current?.scrollTo({ y: nextScrollOffset(offset.current, delta), animated: true });
      });
    });
  }, []);

  const release = useCallback((target: RefObject<FieldFrame | null>) => {
    if (focused.current === target) focused.current = null;
  }, []);

  const measureOverlap = useCallback(() => {
    const frame = frameRef.current;
    if (frame === null || keyboardTop.current === null) { setOverlap(0); return; }
    frame.measureInWindow((_x, viewTop, _width, viewHeight) => {
      setOverlap(keyboardOverlap({ viewBottom: viewTop + viewHeight, keyboardTop: keyboardTop.current }));
    });
  }, []);

  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => {
      keyboardTop.current = event.endCoordinates.screenY;
      measureOverlap();
      // The keyboard has just finished opening: the field that has the cursor may now be under it.
      if (focused.current !== null) reveal(focused.current);
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      keyboardTop.current = null; // the field may keep the cursor (back button): a new tap on it opens the keyboard and reveals it again
      setOverlap(0);
    });
    return () => { shown.remove(); hidden.remove(); };
  }, [measureOverlap, reveal]);

  const value = useMemo<FieldReveal>(() => ({ reveal, release }), [reveal, release]);

  return (
    <RevealContext.Provider value={value}>
      <View ref={frameRef} collapsable={false} style={style} onLayout={measureOverlap}>
        <ScrollView
          ref={scrollRef}
          style={styles.fill}
          contentContainerStyle={contentStyle}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          scrollEventThrottle={KEYBOARD_RULES.scrollEventThrottle}
          onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => { offset.current = event.nativeEvent.contentOffset.y; }}
        >
          {children}
          {overlap > 0 ? <View style={{ height: overlap }} /> : null}
        </ScrollView>
      </View>
    </RevealContext.Provider>
  );
}
