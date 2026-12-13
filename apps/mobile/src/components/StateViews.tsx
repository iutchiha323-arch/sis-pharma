// Loading, empty, error and success states (task 3.10). What is shown, when and with which words is decided in @sis/ui (states.ts) and tested there.
// Here: the clock, the timers, the animation, and the views.
// - StateGate is the frame of every data screen: it shows loading, error, empty (or empty-after-search) or the content, and never mixes them up.
//   A failed load is never shown as "empty". A screen that has data keeps it while refreshing and when a refresh fails (with a warning).
// - A short load shows nothing, a long one an indicator, a very long one says it is slow; an indicator that was shown stays a little (no blink).
// - Errors show fixed words only (never an exception text). A failed write without its own words is NOT shown: the screen must say what happened to the data.
// - A state is never color alone: words come first (خطأ، تم، تنبيه). Skeleton blocks are hidden from screen readers; the container says "loading" once.
// - No dead button: an action appears only when the screen gave its handler.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, ActivityIndicator, Animated, StyleSheet, Text, View } from "react-native";
import { DEFAULT_LANGUAGE, LOADING_RULES, SKELETON_METRICS, STATE_METRICS, layout, loadingHoldMs, loadingLook, resolveScreenState, skeletonColor, skeletonPlan, space, stateColors, textStyles, writingDirectionFor, type EmptyWords, type ErrorWords, type LoadingLook, type ScreenStatus, type StateKind, type SuccessWords } from "@sis/ui";
import { useTheme } from "../theme";
import { useWords } from "../language";
import { Button } from "./Button";
import { Card, CardText } from "./Card";

const direction = writingDirectionFor(DEFAULT_LANGUAGE);
const FIRST_LINE_WIDTH = `${SKELETON_METRICS.firstLineRatio * 100}%` as const;
const SECOND_LINE_WIDTH = `${SKELETON_METRICS.secondLineRatio * 100}%` as const;

const styles = StyleSheet.create({
  stack: { width: "100%", gap: layout.itemGap },
  row: { flexDirection: "row", alignItems: "center", gap: space[2] },
  actions: { width: "100%", gap: layout.itemGap },
});

// ---------------------------------------------------------------- the panel and its texts

function Panel({ kind, children }: { readonly kind: StateKind; readonly children: ReactNode }) {
  const { colors } = useTheme();
  const look = stateColors(kind, colors);
  const accent = kind === "error" || kind === "success";
  return (
    <View
      style={{
        width: "100%", maxWidth: STATE_METRICS.maxWidth, alignSelf: "center", minHeight: STATE_METRICS.panelMinHeight,
        alignItems: "center", justifyContent: "center", padding: STATE_METRICS.padding, gap: STATE_METRICS.gap,
        backgroundColor: look.background, borderColor: look.border, borderWidth: STATE_METRICS.borderWidth, borderRadius: STATE_METRICS.borderRadius,
        ...(accent ? { borderStartWidth: STATE_METRICS.accentWidth } : {}),
      }}
    >
      {children}
    </View>
  );
}

function Title({ kind, children }: { readonly kind: StateKind; readonly children: string }) {
  const { colors } = useTheme();
  return <Text accessibilityRole="header" style={{ ...textStyles.title, color: stateColors(kind, colors).title, textAlign: "center", writingDirection: direction }}>{children}</Text>;
}

function Message({ kind, children }: { readonly kind: StateKind; readonly children: string }) {
  const { colors } = useTheme();
  return <Text style={{ ...textStyles.body, color: stateColors(kind, colors).message, textAlign: "center", writingDirection: direction }}>{children}</Text>;
}

// ---------------------------------------------------------------- loading

/** The timers of a load. Starts hidden, shows the indicator after a short wait, says "slow" after a long one, and holds an indicator that was shown. */
export function useLoadingLook(active: boolean): { readonly look: LoadingLook; readonly holding: boolean } {
  const [look, setLook] = useState<LoadingLook>("hidden");
  const [holding, setHolding] = useState(false);
  const shownAt = useRef<number | null>(null);

  useEffect(() => {
    if (!active) return undefined;
    shownAt.current = null;
    setLook(loadingLook(0));
    const first = setTimeout(() => { shownAt.current = Date.now(); setLook(loadingLook(LOADING_RULES.showAfterMs)); }, LOADING_RULES.showAfterMs);
    const slow = setTimeout(() => setLook(loadingLook(LOADING_RULES.slowAfterMs)), LOADING_RULES.slowAfterMs);
    return () => { clearTimeout(first); clearTimeout(slow); };
  }, [active]);

  useEffect(() => {
    if (active || shownAt.current === null) return undefined;
    const wait = loadingHoldMs(Date.now() - shownAt.current);
    shownAt.current = null;
    if (wait <= 0) return undefined;
    setHolding(true);
    const timer = setTimeout(() => setHolding(false), wait);
    return () => { clearTimeout(timer); setHolding(false); };
  }, [active]);

  return { look: active || holding ? look : "hidden", holding };
}

function SkeletonRows() {
  const { colors } = useTheme();
  const [reduceMotion, setReduceMotion] = useState(false);
  useEffect(() => {
    let alive = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((v) => { if (alive) setReduceMotion(v); }).catch(() => undefined);
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", setReduceMotion);
    return () => { alive = false; sub.remove(); };
  }, []);

  const plan = skeletonPlan(reduceMotion);
  const opacity = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    if (!plan.animate) { opacity.setValue(1); return undefined; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(opacity, { toValue: plan.opacityLow, duration: plan.periodMs / 2, useNativeDriver: true }),
      Animated.timing(opacity, { toValue: plan.opacityHigh, duration: plan.periodMs / 2, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [plan.animate, plan.opacityLow, plan.opacityHigh, plan.periodMs, opacity]);

  const block = { height: SKELETON_METRICS.lineHeight, borderRadius: SKELETON_METRICS.borderRadius, backgroundColor: skeletonColor(colors), alignSelf: "flex-start" } as const;
  return (
    <Animated.View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: "100%", gap: SKELETON_METRICS.rowGap, opacity }}>
      {Array.from({ length: SKELETON_METRICS.rows }, (_, i) => (
        <View
          key={i}
          style={{
            padding: SKELETON_METRICS.rowPadding, gap: SKELETON_METRICS.lineGap, backgroundColor: colors.surface,
            borderColor: colors.border, borderWidth: STATE_METRICS.borderWidth, borderRadius: STATE_METRICS.borderRadius,
          }}
        >
          <View style={[block, { width: FIRST_LINE_WIDTH }]} />
          <View style={[block, { width: SECOND_LINE_WIDTH }]} />
        </View>
      ))}
    </Animated.View>
  );
}

export interface LoadingStateProps {
  /** From useLoadingLook. "hidden" shows nothing (a short load must not flash). */
  readonly look: LoadingLook;
  /** "spinner" for a screen with one block of data, "skeleton" where a list or a table will be. */
  readonly variant?: "spinner" | "skeleton";
}

export function LoadingState({ look, variant = "spinner" }: LoadingStateProps) {
  const STATE_TEXT = useWords().state;
  const { colors } = useTheme();
  if (look === "hidden") return null;
  const label = look === "slow" ? STATE_TEXT.loadingSlow : STATE_TEXT.loading;
  const ink = stateColors("loading", colors);
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityState={{ busy: true }} accessibilityLiveRegion="polite" style={styles.stack}>
      {variant === "skeleton" ? (
        <>
          <SkeletonRows />
          {look === "slow" ? <Message kind="loading">{STATE_TEXT.loadingSlow}</Message> : null}
        </>
      ) : (
        <Panel kind="loading">
          <ActivityIndicator size="large" color={ink.indicator} />
          <Message kind="loading">{label}</Message>
        </Panel>
      )}
    </View>
  );
}

/** A slim bar over data that stays on screen while it is refreshed. */
function RefreshBar() {
  const STATE_TEXT = useWords().state;
  const { colors } = useTheme();
  const ink = stateColors("loading", colors);
  return (
    <View accessibilityLiveRegion="polite" style={styles.row}>
      <ActivityIndicator size="small" color={ink.indicator} />
      <Text style={{ ...textStyles.bodySmall, color: ink.message, writingDirection: direction }}>{STATE_TEXT.refreshing}</Text>
    </View>
  );
}

// ---------------------------------------------------------------- empty

export interface EmptyStateProps {
  readonly kind: "empty" | "emptyFiltered";
  readonly words?: EmptyWords | undefined;
  /** For "empty": starts the first item. For "emptyFiltered": clears the search and the filter. Without it no button is shown (never a dead button). */
  readonly onAction?: (() => void) | undefined;
}

export function EmptyState({ kind, words, onAction }: EmptyStateProps) {
  const emptyContent = useWords().empty;
  const content = emptyContent(kind, words);
  return (
    <Panel kind="empty">
      <Title kind="empty">{content.title}</Title>
      <Message kind="empty">{content.message}</Message>
      {content.actionLabel !== null && onAction !== undefined ? (
        <View style={styles.actions}><Button label={content.actionLabel} variant={kind === "emptyFiltered" ? "secondary" : "primary"} onPress={onAction} fullWidth /></View>
      ) : null}
    </Panel>
  );
}

// ---------------------------------------------------------------- error

export interface ErrorStateProps {
  /** "read": a failed load (says nothing was changed). "write": a failed save; its words MUST say what happened to the data, or it is not shown. */
  readonly kind: "read" | "write";
  readonly words?: ErrorWords | undefined;
  readonly onRetry?: (() => void) | undefined;
  /** The retry is running: the button shows a spinner and cannot be pressed twice. */
  readonly retrying?: boolean;
}

export function ErrorState({ kind, words, onRetry, retrying = false }: ErrorStateProps) {
  const errorContent = useWords().error;
  const content = errorContent(kind, words);
  if (content === undefined) return null; // an error that cannot say what happened to the data is never shown
  return (
    <View accessibilityLiveRegion="assertive" style={styles.stack}>
      <Panel kind="error">
        <Title kind="error">{content.heading}</Title>
        <Message kind="error">{content.message}</Message>
        {onRetry === undefined ? null : <View style={styles.actions}><Button label={content.retryLabel} onPress={onRetry} loading={retrying} fullWidth /></View>}
      </Panel>
    </View>
  );
}

/** Shown over data that is still on screen when its refresh failed: it warns that the data may be old. */
function StaleBanner({ onRetry }: { readonly onRetry: () => void }) {
  const { state: STATE_TEXT, withStatusWord } = useWords();
  return (
    <View accessibilityLiveRegion="polite">
      <Card status="warning" elevation="none">
        <CardText role="bodySmall">{withStatusWord("warning", STATE_TEXT.staleWarning)}</CardText>
        <Button label={STATE_TEXT.retry} variant="secondary" onPress={onRetry} />
      </Card>
    </View>
  );
}

// ---------------------------------------------------------------- success

export interface SuccessStateProps {
  readonly words: SuccessWords;
  /** The next step. Without it the next button is not shown. */
  readonly onNext?: (() => void) | undefined;
}

/** For a success that ENDS a task (a sale saved, goods received). A small success is a notification (3.9). It stays until the person moves on. */
export function SuccessState({ words, onNext }: SuccessStateProps) {
  const successContent = useWords().success;
  const content = successContent(words);
  if (content === undefined) return null; // a success that does not say what was done is never shown
  return (
    <View accessibilityLiveRegion="polite" style={styles.stack}>
      <Panel kind="success">
        <Title kind="success">{content.heading}</Title>
        {content.message === null ? null : <Message kind="success">{content.message}</Message>}
        {content.nextLabel !== null && onNext !== undefined ? <View style={styles.actions}><Button label={content.nextLabel} onPress={onNext} fullWidth /></View> : null}
      </Panel>
    </View>
  );
}

// ---------------------------------------------------------------- the frame of a data screen

export interface StateGateProps {
  readonly status: ScreenStatus;
  /** Items held now. null until a first answer arrives. */
  readonly itemCount: number | null;
  /** A search or a filter is active. */
  readonly filtered?: boolean | undefined;
  readonly loadingVariant?: "spinner" | "skeleton";
  readonly emptyWords?: EmptyWords | undefined;
  /** Starts the first item (empty list). */
  readonly onEmptyAction?: (() => void) | undefined;
  /** Clears the search and the filter (empty result). Always pass it when `filtered` can be true. */
  readonly onClearFilter?: (() => void) | undefined;
  readonly errorWords?: ErrorWords | undefined;
  readonly onRetry: () => void;
  /** The content. Rendered only when there are items. */
  readonly children: ReactNode;
}

export function StateGate({ status, itemCount, filtered, loadingVariant = "spinner", emptyWords, onEmptyAction, onClearFilter, errorWords, onRetry, children }: StateGateProps) {
  const view = resolveScreenState({ status, itemCount, filtered });
  const { look, holding } = useLoadingLook(view.kind === "loading");

  if (view.kind === "loading" || holding) return <LoadingState look={look} variant={loadingVariant} />;
  if (view.kind === "error") return <ErrorState kind="read" words={errorWords} onRetry={onRetry} />;
  return (
    <View style={styles.stack}>
      {view.refreshing ? <RefreshBar /> : view.failedRefresh ? <StaleBanner onRetry={onRetry} /> : null}
      {view.kind === "content" ? children : <EmptyState kind={view.kind} words={emptyWords} onAction={view.kind === "emptyFiltered" ? onClearFilter : onEmptyAction} />}
    </View>
  );
}
