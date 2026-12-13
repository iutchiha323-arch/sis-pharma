// Offline, sync and permission-denied views (task 3.11). What is shown, and with which words, is decided in @sis/ui (connectivity.ts) and tested there.
// Here: only the views. Nothing in this file reads the clock, the network or the permissions: the screen passes in what it knows.
// - ConnectionStatus: a card for what needs attention (conflict, failed sync, offline with a sync set up) and a small line for the rest.
//   Until the server stage exists the honest answer is "sync is not set up": the data is on this device only.
// - AccessDeniedState: a refusal for lack of permission. It says nothing was changed, never shows a permission code, and has no retry.
// - OfflineBlockedState: one feature that needs the internet. The rest of the app keeps working.
// - HiddenValue: where a value is hidden by permission. A dash, never 0 and never an empty cell.
// - No dead button: an action appears only when the screen gave its handler. A state is never color alone: words come first.
import { StyleSheet, Text, View } from "react-native";
import { DEFAULT_LANGUAGE, layout, textStyles, writingDirectionFor, type ConnectionInput, type DeniedWords, type OfflineBlockedWords } from "@sis/ui";
import { useTheme } from "../theme";
import { useWords } from "../language";
import { Button } from "./Button";
import { Card, CardText } from "./Card";

const direction = writingDirectionFor(DEFAULT_LANGUAGE);
const styles = StyleSheet.create({
  stack: { width: "100%", gap: layout.itemGap },
});

// ---------------------------------------------------------------- connection and sync

export interface ConnectionStatusProps {
  readonly input: ConnectionInput;
  /** Tries the sync again (failed sync). Without it the retry button is not shown. */
  readonly onRetry?: (() => void) | undefined;
  /** Opens the review of conflicts. Without it the review button is not shown. */
  readonly onReview?: (() => void) | undefined;
}

export function ConnectionStatus({ input, onRetry, onReview }: ConnectionStatusProps) {
  const connectionStatus = useWords().connection;
  const { colors } = useTheme();
  const view = connectionStatus(input);

  if (view.presentation === "quiet") {
    return (
      <View accessibilityLiveRegion="polite" style={styles.stack}>
        <Text style={{ ...textStyles.bodySmall, color: colors.textMuted, writingDirection: direction }}>{`${view.heading} ${view.message}`}</Text>
      </View>
    );
  }

  const handler = view.action === "retry" ? onRetry : view.action === "review" ? onReview : undefined;
  return (
    <View accessibilityLiveRegion={view.live} style={styles.stack}>
      <Card status={view.status} elevation="none">
        <CardText role="label">{view.heading}</CardText>
        <CardText role="bodySmall">{view.message}</CardText>
        {view.actionLabel !== null && handler !== undefined ? <Button label={view.actionLabel} variant="secondary" onPress={handler} fullWidth /> : null}
      </Card>
    </View>
  );
}

// ---------------------------------------------------------------- a feature that needs a connection

export interface OfflineBlockedStateProps {
  readonly words?: OfflineBlockedWords | undefined;
  readonly onRetry?: (() => void) | undefined;
}

export function OfflineBlockedState({ words, onRetry }: OfflineBlockedStateProps) {
  const offlineBlockedContent = useWords().offlineBlocked;
  const content = offlineBlockedContent(words);
  return (
    <View accessibilityLiveRegion="polite" style={styles.stack}>
      <Card status="warning" elevation="none">
        <CardText role="label">{content.heading}</CardText>
        <CardText role="bodySmall">{content.message}</CardText>
        {onRetry === undefined ? null : <Button label={content.retryLabel} variant="secondary" onPress={onRetry} fullWidth />}
      </Card>
    </View>
  );
}

// ---------------------------------------------------------------- denied for lack of permission

export interface AccessDeniedStateProps {
  /** "screen": the whole screen is refused (offers a way back). "action": one action was refused (the person stays where they are). */
  readonly kind: "screen" | "action";
  /** The Arabic description of the permission. A code is never shown. */
  readonly words?: DeniedWords | undefined;
  /** For a refused screen: goes back. Without it the back button is not shown. */
  readonly onBack?: (() => void) | undefined;
}

export function AccessDeniedState({ kind, words, onBack }: AccessDeniedStateProps) {
  const deniedContent = useWords().denied;
  const content = deniedContent(kind, words);
  return (
    <View accessibilityLiveRegion="assertive" style={styles.stack}>
      <Card status="warning" elevation="none">
        <CardText role="label">{content.heading}</CardText>
        <CardText role="bodySmall">{content.message}</CardText>
        {content.backLabel !== null && onBack !== undefined ? <Button label={content.backLabel} variant="secondary" onPress={onBack} fullWidth /> : null}
      </Card>
    </View>
  );
}

// ---------------------------------------------------------------- a value hidden by permission

/** Where a value is hidden for lack of permission (for example the purchase price): a dash that is read aloud as "hidden", never 0. */
export function HiddenValue() {
  const hiddenValue = useWords().hiddenValue;
  const { colors } = useTheme();
  const hidden = hiddenValue();
  return <Text accessible accessibilityLabel={hidden.accessibilityLabel} style={{ ...textStyles.body, color: colors.textMuted, writingDirection: direction }}>{hidden.text}</Text>;
}
