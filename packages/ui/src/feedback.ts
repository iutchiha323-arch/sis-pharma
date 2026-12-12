// Dialogs and notifications (task 3.9). Pure functions, no React Native: Node tests cover every decision here.
// The app side (apps/mobile/src/components/Dialog.tsx and Notifications.tsx) only shows what these functions decide.
//
// Rules:
// - A dialog has buttons with WORDS that say what they do ("حذف", "إلغاء"), never a bare "OK". The caller must give the words.
// - A dangerous confirmation puts "cancel" first, never closes by a tap on the dimmed area (an accidental tap must not decide), and uses the danger look.
// - While a dialog's work runs, nothing can close it and nothing can be pressed twice.
// - A status is never color alone: every message starts with a word (information, done, warning, error).
// - An error stays on screen until the person closes it. A warning stays long. Information and success read for a time that follows their length.
// - A message that carries an action button stays until it is used or closed.
// - The same message shown again does not pile up: it refreshes and counts. An error is never dropped silently to make room.
// - Time is passed in (never read here), so every rule is testable.

import type { StatusKind } from "./components.ts";
import type { ButtonVariant } from "./components.ts";
import type { ColorTokens } from "./colors.ts";
import { layout, space } from "./spacing.ts";
import { radius } from "./radius.ts";

// ---------------------------------------------------------------- words

export const STATUS_WORDS: Readonly<Record<StatusKind, string>> = Object.freeze({
  info: "معلومة",
  success: "تم",
  warning: "تنبيه",
  danger: "خطأ",
});

export const FEEDBACK_TEXT = Object.freeze({
  close: "إغلاق",
  cancel: "إلغاء",
  confirm: "تأكيد",
  dismiss: "إغلاق الإشعار",
} as const);

/** "خطأ: النص". The word comes first, so the kind is known by reading, not by color. */
export function withStatusWord(kind: StatusKind, text: string): string {
  return `${STATUS_WORDS[kind]}: ${text}`;
}

// ---------------------------------------------------------------- dialogs

export const DIALOG_KINDS = ["info", "confirm", "danger"] as const;
export type DialogKind = (typeof DIALOG_KINDS)[number];

export type DialogActionRole = "close" | "cancel" | "confirm";

export interface DialogAction {
  readonly role: DialogActionRole;
  readonly variant: ButtonVariant;
  readonly disabled: boolean;
  /** A spinner on the button whose work is running. */
  readonly loading: boolean;
}

export interface DialogPlan {
  /** In the order they are shown, top to bottom (stacked: the same on a phone and a tablet, in either direction). */
  readonly actions: readonly DialogAction[];
  /** The system back button closes the dialog (it counts as "cancel", or "close" for information). */
  readonly dismissOnBack: boolean;
  /** A tap on the dimmed area closes the dialog. */
  readonly dismissOnScrim: boolean;
}

export function dialogPlan(kind: DialogKind, busy: boolean): DialogPlan {
  const idle = !busy;
  switch (kind) {
    case "info":
      return { actions: [{ role: "close", variant: "primary", disabled: false, loading: false }], dismissOnBack: true, dismissOnScrim: true };
    case "confirm":
      return {
        actions: [
          { role: "confirm", variant: "primary", disabled: false, loading: busy },
          { role: "cancel", variant: "secondary", disabled: busy, loading: false },
        ],
        dismissOnBack: idle,
        dismissOnScrim: idle,
      };
    case "danger":
      return {
        actions: [
          { role: "cancel", variant: "secondary", disabled: busy, loading: false },
          { role: "confirm", variant: "danger", disabled: false, loading: busy },
        ],
        dismissOnBack: idle,
        dismissOnScrim: false,
      };
  }
}

export interface DialogWords { readonly confirmLabel?: string | undefined; readonly cancelLabel?: string | undefined; readonly closeLabel?: string | undefined }

/**
 * The words of an action. A danger confirmation MUST bring its own words (what exactly will happen): the general "تأكيد" is refused
 * with undefined, and the screen must not open the dialog.
 */
export function dialogActionLabel(kind: DialogKind, role: DialogActionRole, words: DialogWords): string | undefined {
  const clean = (v: string | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
  switch (role) {
    case "cancel": return clean(words.cancelLabel) ?? FEEDBACK_TEXT.cancel;
    case "close": return clean(words.closeLabel) ?? FEEDBACK_TEXT.close;
    case "confirm": return kind === "danger" ? clean(words.confirmLabel) : (clean(words.confirmLabel) ?? FEEDBACK_TEXT.confirm);
  }
}

export interface DialogColors {
  readonly scrim: string;
  readonly background: string;
  readonly border: string;
  readonly title: string;
  readonly message: string;
}

export function dialogColors(c: Readonly<ColorTokens>): DialogColors {
  return { scrim: c.scrim, background: c.surface, border: c.border, title: c.text, message: c.textMuted };
}

export const DIALOG_METRICS = Object.freeze({
  maxWidth: layout.formMaxWidth,
  padding: space[6],
  gap: space[4],
  actionsGap: space[3],
  borderRadius: radius.lg,
  borderWidth: 1,
  /** Space kept between the dialog and the edges of the screen. */
  margin: layout.screenPadding,
  /** The message scrolls when it is taller than this share of the window. */
  maxHeightRatio: 0.8,
} as const);

// ---------------------------------------------------------------- notifications

export const NOTIFICATION_RULES = Object.freeze({
  /** Shown together; more than this and the oldest one that can expire makes room. */
  maxVisible: 3,
  /** Never more than this, even if all are lasting: the oldest goes (it was already shown the longest). */
  hardMax: 5,
  minMs: 4000,
  perCharMs: 60,
  maxMs: 12000,
  maxTextLength: 300,
} as const);

export interface NotificationInput {
  readonly status: StatusKind;
  readonly text: string;
  /** Words of one action button (for example "تراجع"). The action itself is kept by the app, not here. */
  readonly actionLabel?: string | undefined;
  /** Same key = same message: it refreshes instead of piling up. Default: the status and the text. */
  readonly key?: string | undefined;
}

export interface NotificationItem {
  readonly id: number;
  readonly key: string;
  readonly status: StatusKind;
  readonly text: string;
  readonly actionLabel: string | null;
  /** How many times the same message was sent while it was shown. */
  readonly count: number;
  /** null = stays until closed. */
  readonly expiresAt: number | null;
}

export interface NotificationState {
  readonly items: readonly NotificationItem[];
  readonly nextId: number;
}

export const EMPTY_NOTIFICATIONS: NotificationState = Object.freeze({ items: Object.freeze([]) as readonly NotificationItem[], nextId: 1 });

const collapse = (text: string): string => text.normalize("NFC").replace(/\s+/gu, " ").trim();

/** How long a message stays, in ms; null = until closed. */
export function notificationDuration(status: StatusKind, text: string, hasAction: boolean): number | null {
  if (status === "danger" || hasAction) return null;
  if (status === "warning") return NOTIFICATION_RULES.maxMs;
  const reading = NOTIFICATION_RULES.minMs + [...text].length * NOTIFICATION_RULES.perCharMs;
  return Math.min(NOTIFICATION_RULES.maxMs, reading);
}

export interface EnqueueResult { readonly state: NotificationState; /** The id the message has now (new or the one it joined); null when nothing was added. */ readonly id: number | null }

export function enqueueNotification(state: NotificationState, input: NotificationInput, now: number): EnqueueResult {
  let text = collapse(typeof input.text === "string" ? input.text : "");
  if (text === "" || !Number.isFinite(now)) return { state, id: null };
  const chars = [...text];
  if (chars.length > NOTIFICATION_RULES.maxTextLength) text = `${chars.slice(0, NOTIFICATION_RULES.maxTextLength - 1).join("")}…`;
  const actionLabel = typeof input.actionLabel === "string" && collapse(input.actionLabel) !== "" ? collapse(input.actionLabel) : null;
  const key = typeof input.key === "string" && input.key !== "" ? input.key : `${input.status}|${text}`;
  const duration = notificationDuration(input.status, text, actionLabel !== null);
  const expiresAt = duration === null ? null : now + duration;

  const same = state.items.find((i) => i.key === key);
  if (same !== undefined) {
    const items = state.items.map((i) => (i.id === same.id ? { ...i, count: i.count + 1, expiresAt, text, status: input.status, actionLabel } : i));
    return { state: { items, nextId: state.nextId }, id: same.id };
  }

  const item: NotificationItem = { id: state.nextId, key, status: input.status, text, actionLabel, count: 1, expiresAt };
  let items: NotificationItem[] = [...state.items, item];
  // Make room: first the oldest that would expire anyway, so an error or a message with an action is never lost to a passing one.
  while (items.length > NOTIFICATION_RULES.maxVisible) {
    const idx = items.findIndex((i) => i.expiresAt !== null && i.id !== item.id);
    if (idx === -1) break;
    items.splice(idx, 1);
  }
  while (items.length > NOTIFICATION_RULES.hardMax) items.shift();
  return { state: { items, nextId: state.nextId + 1 }, id: item.id };
}

export function dismissNotification(state: NotificationState, id: number): NotificationState {
  return state.items.some((i) => i.id === id) ? { items: state.items.filter((i) => i.id !== id), nextId: state.nextId } : state;
}

/** Removes the messages whose time is over. Same object back when nothing expired (so a screen does not redraw for nothing). */
export function expireNotifications(state: NotificationState, now: number): NotificationState {
  if (!Number.isFinite(now)) return state;
  const items = state.items.filter((i) => i.expiresAt === null || i.expiresAt > now);
  return items.length === state.items.length ? state : { items, nextId: state.nextId };
}

/** When the next message expires (to set one timer), or null when none will. */
export function nextNotificationExpiry(state: NotificationState): number | null {
  let soonest: number | null = null;
  for (const i of state.items) if (i.expiresAt !== null && (soonest === null || i.expiresAt < soonest)) soonest = i.expiresAt;
  return soonest;
}
