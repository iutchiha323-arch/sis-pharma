// The app dialog (task 3.9). What it shows and what may close it is decided in @sis/ui (feedback.ts: dialogPlan, dialogActionLabel).
// - Buttons have words that say what they do. A danger confirmation without its own words is NOT shown (it returns nothing): the screen must say what will happen.
// - Closing by the back button or by a tap on the dimmed area follows dialogPlan: never while the work runs, and a tap outside never decides a danger dialog.
// - It is the system Modal: a screen reader stays inside it. Colors come from the palette (scrim, surface, text); no native Alert is used, because it ignores the mode, RTL and these rules.
// - `onCancel` is also the "close" of an information dialog.
// `children` (4.19.4) may hold fields: they scroll with the message and the whole card stays above the keyboard.
import type { ReactNode } from "react";
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { DEFAULT_LANGUAGE, DIALOG_METRICS, dialogColors, dialogPlan, elevationFor, textStyles, writingDirectionFor, type DialogKind, type StatusKind } from "@sis/ui";
import { useTheme } from "../theme";
import { useWords } from "../language";
import { Button } from "./Button";
import { NoFieldReveal } from "./FormScroll";

export interface DialogProps {
  readonly visible: boolean;
  readonly kind: DialogKind;
  readonly title: string;
  readonly message: string;
  /** Adds the word of the status before the title (for an error, a warning...), so the kind is read, not only seen. */
  readonly status?: StatusKind;
  /** Words of the main action. Required for a danger dialog: say exactly what will happen ("حذف المنتج"). */
  readonly confirmLabel?: string | undefined;
  readonly cancelLabel?: string | undefined;
  readonly closeLabel?: string | undefined;
  /** The action is running: nothing can close the dialog and nothing can be pressed twice. */
  readonly busy?: boolean;
  /** The main action is not possible yet (for example a field is empty or wrong). */
  readonly confirmDisabled?: boolean;
  readonly onConfirm?: () => void;
  readonly onCancel: () => void;
  /** Extra content under the message, for example a field. */
  readonly children?: ReactNode;
}

const direction = writingDirectionFor(DEFAULT_LANGUAGE);
const styles = StyleSheet.create({
  fill: { flex: 1 },
  root: { flex: 1, alignItems: "center", justifyContent: "center", padding: DIALOG_METRICS.margin },
});

export function Dialog({ visible, kind, title, message, status, confirmLabel, cancelLabel, closeLabel, busy = false, confirmDisabled = false, onConfirm, onCancel, children }: DialogProps) {
  const { feedback: FEEDBACK_TEXT, dialogLabel: dialogActionLabel, withStatusWord } = useWords();
  const { colors, mode } = useTheme();
  const { height } = useWindowDimensions();
  const plan = dialogPlan(kind, busy);
  const words = { confirmLabel, cancelLabel, closeLabel };
  const labels = plan.actions.map((a) => dialogActionLabel(kind, a.role, words));
  if (labels.some((l) => l === undefined)) return null; // a dialog whose buttons cannot say what they do is never shown
  const look = dialogColors(colors);
  const shadow = elevationFor(mode, "medium", colors);

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={() => { if (plan.dismissOnBack) onCancel(); }}>
      <KeyboardAvoidingView behavior="padding" style={styles.fill}>
      <View style={[styles.root, { backgroundColor: look.scrim }]}>
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={() => { if (plan.dismissOnScrim) onCancel(); }}
        />
        <View
          style={{
            width: "100%", maxWidth: DIALOG_METRICS.maxWidth, maxHeight: height * DIALOG_METRICS.maxHeightRatio, padding: DIALOG_METRICS.padding, gap: DIALOG_METRICS.gap, flexShrink: 1,
            backgroundColor: look.background, borderColor: look.border, borderWidth: DIALOG_METRICS.borderWidth, borderRadius: DIALOG_METRICS.borderRadius, ...shadow,
          }}
        >
          <Text accessibilityRole="header" style={{ ...textStyles.title, color: look.title, writingDirection: direction }}>
            {status === undefined ? title : withStatusWord(status, title)}
          </Text>
          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: DIALOG_METRICS.gap }} keyboardShouldPersistTaps="handled">
            <Text style={{ ...textStyles.body, color: look.message, writingDirection: direction }}>{message}</Text>
            {children === undefined ? null : <NoFieldReveal>{children}</NoFieldReveal>}
          </ScrollView>
          <View style={{ gap: DIALOG_METRICS.actionsGap }}>
            {plan.actions.map((a, i) => (
              <Button
                key={a.role}
                label={labels[i] ?? FEEDBACK_TEXT.close}
                variant={a.variant}
                disabled={a.disabled || (a.role === "confirm" && confirmDisabled)}
                loading={a.loading}
                fullWidth
                onPress={() => {
                  if (busy) return;
                  if (a.role === "confirm") onConfirm?.();
                  else onCancel();
                }}
              />
            ))}
          </View>
        </View>
      </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
