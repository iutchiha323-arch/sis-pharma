// Notifications (task 3.9): short messages that appear at the top of the screen, over any screen, and go away by themselves or are closed.
// Every decision (how long, what is dropped, what counts as the same message) is in @sis/ui feedback.ts and is tested there.
// Here: the clock, one timer for the next expiry, the list on screen, and the action each message may carry.
// - A message always starts with a word (خطأ, تنبيه, تم, معلومة): the kind is never color alone.
// - An error stays until it is closed and is announced at once (assertive); others are announced politely.
// - Messages must never carry a password, a key or a token: callers pass fixed words (the same rule as the screens of 3.5).
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, StatusBar, StyleSheet, View } from "react-native";
import { EMPTY_NOTIFICATIONS, dismissNotification, enqueueNotification, expireNotifications, layout, nextNotificationExpiry, space, type NotificationInput, type NotificationItem, type NotificationState } from "@sis/ui";
import { Button } from "./Button";
import { Card, CardText } from "./Card";
import { useWords } from "../language";

export interface NotifyRequest extends NotificationInput {
  /** What the action button does. Only used when `actionLabel` is given. */
  readonly onAction?: (() => void) | undefined;
}

export interface Notify {
  readonly notify: (request: NotifyRequest) => void;
  readonly dismiss: (id: number) => void;
}

const NotifyContext = createContext<Notify | null>(null);

export function useNotify(): Notify {
  const value = useContext(NotifyContext);
  if (value === null) throw new Error("useNotify must be used inside NotificationProvider");
  return value;
}

const TIMER_MARGIN_MS = 50;

const styles = StyleSheet.create({
  host: { position: "absolute", start: layout.screenPadding, end: layout.screenPadding },
  column: { width: "100%", maxWidth: layout.formMaxWidth, alignSelf: "center", gap: layout.itemGap },
  actions: { flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap },
});

function NotificationCard({ item, onAction, onClose }: { readonly item: NotificationItem; readonly onAction: (() => void) | undefined; readonly onClose: () => void }) {
  const { feedback: FEEDBACK_TEXT, withStatusWord } = useWords();
  const text = withStatusWord(item.status, item.text);
  return (
    <View accessibilityLiveRegion={item.status === "danger" ? "assertive" : "polite"}>
      <Card status={item.status} elevation="medium">
        <CardText role="bodySmall">{item.count > 1 ? `${text} (×${item.count})` : text}</CardText>
        <View style={styles.actions}>
          {item.actionLabel !== null && onAction !== undefined ? <Button label={item.actionLabel} variant="secondary" onPress={onAction} /> : null}
          <Button label={FEEDBACK_TEXT.dismiss} variant="secondary" onPress={onClose} />
        </View>
      </Card>
    </View>
  );
}

export function NotificationProvider({ children }: { readonly children: ReactNode }) {
  const [state, setState] = useState<NotificationState>(EMPTY_NOTIFICATIONS);
  const current = useRef<NotificationState>(EMPTY_NOTIFICATIONS);
  const actions = useRef(new Map<number, () => void>());

  const commit = useCallback((next: NotificationState) => {
    if (next === current.current) return;
    current.current = next;
    const alive = new Set(next.items.map((i) => i.id));
    for (const id of [...actions.current.keys()]) if (!alive.has(id)) actions.current.delete(id);
    setState(next);
  }, []);

  const notify = useCallback((request: NotifyRequest) => {
    const { onAction, ...input } = request;
    const result = enqueueNotification(current.current, input, Date.now());
    if (result.id !== null) {
      if (onAction !== undefined && input.actionLabel !== undefined) actions.current.set(result.id, onAction);
      else actions.current.delete(result.id);
    }
    commit(result.state);
  }, [commit]);

  const dismiss = useCallback((id: number) => commit(dismissNotification(current.current, id)), [commit]);

  // One timer, for the soonest expiry. When the app comes back to the foreground, anything that ended meanwhile goes at once.
  useEffect(() => {
    const at = nextNotificationExpiry(state);
    if (at === null) return undefined;
    const timer = setTimeout(() => commit(expireNotifications(current.current, Date.now())), Math.max(0, at - Date.now()) + TIMER_MARGIN_MS);
    return () => clearTimeout(timer);
  }, [state, commit]);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => { if (s === "active") commit(expireNotifications(current.current, Date.now())); });
    return () => sub.remove();
  }, [commit]);

  const value = useMemo<Notify>(() => ({ notify, dismiss }), [notify, dismiss]);

  return (
    <NotifyContext.Provider value={value}>
      {children}
      {state.items.length === 0 ? null : (
        <View pointerEvents="box-none" style={[styles.host, { top: (StatusBar.currentHeight ?? 0) + space[2] }]}>
          <View pointerEvents="box-none" style={styles.column}>
            {state.items.map((item) => (
              <NotificationCard key={item.id} item={item} onAction={actions.current.get(item.id)} onClose={() => dismiss(item.id)} />
            ))}
          </View>
        </View>
      )}
    </NotifyContext.Provider>
  );
}
