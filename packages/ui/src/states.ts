// Loading, empty, error and success states (task 3.10). Pure functions, no React Native: Node tests cover every decision here.
// The app side (apps/mobile/src/components/StateViews.tsx) only shows what these functions decide.
//
// Rules:
// - "Empty" is never shown while loading and never shown after a failed load. A failed read must not look like "there is nothing":
//   in a pharmacy that could mean a drawer of stock that seems to be gone.
// - A screen that has data keeps it while it refreshes, and keeps it (with a plain warning) when the refresh fails. It never blanks out.
// - A short load shows nothing (no flash); a long one shows an indicator; a very long one says it is slow. An indicator that was shown
//   stays a little, so it does not blink.
// - An empty list says why it is empty and what to do next. An empty result of a search or filter always offers to clear it.
// - An error shows fixed words, never the raw text of an exception (it could carry a path, a key or a name). A failed READ says nothing was
//   changed; a failed WRITE must say in words what happened to the data, or it is not shown.
// - A success says what was done. A small success is a passing notification (3.9); a success that ends a task stays until the person moves on.
// - A state is never color alone: a status word comes first (خطأ، تم).
// - Time is passed in (never read here), so every rule is testable.

import type { ColorTokens } from "./colors.ts";
import { statusColors, type StatusColors } from "./components.ts";
import { STATUS_WORDS, withStatusWord } from "./feedback.ts";
import { layout, space } from "./spacing.ts";
import { radius } from "./radius.ts";

// ---------------------------------------------------------------- words

export const STATE_TEXT = Object.freeze({
  loading: "جارٍ التحميل…",
  loadingSlow: "يستغرق التحميل وقتاً أطول من المعتاد. انتظر قليلاً ولا تُغلق التطبيق.",
  refreshing: "جارٍ التحديث…",
  retry: "إعادة المحاولة",
  errorTitle: "تعذّر التحميل",
  errorReadMessage: "لم يتغيّر أي شيء في بياناتك. حاول مرة أخرى.",
  staleWarning: "تعذّر التحديث. المعروض هو آخر ما حُمِّل، وقد لا يكون الأحدث.",
  emptyTitle: "لا توجد عناصر بعد",
  emptyMessage: "لم يُضَف شيء هنا حتى الآن.",
  emptyFilteredTitle: "لا نتائج مطابقة",
  emptyFilteredMessage: "لا يوجد ما يطابق البحث أو التصفية الحالية.",
  clearFilter: "مسح البحث والتصفية",
} as const);

const clean = (v: string | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);

// ---------------------------------------------------------------- which state a data screen shows

export const SCREEN_STATUSES = ["idle", "loading", "loaded", "failed"] as const;
export type ScreenStatus = (typeof SCREEN_STATUSES)[number];

export interface ScreenStateInput {
  readonly status: ScreenStatus;
  /** How many items the screen holds right now (also from an earlier load). null = nothing was ever loaded. */
  readonly itemCount: number | null;
  /** A search or a filter is active. */
  readonly filtered?: boolean | undefined;
}

export type ScreenView =
  /** Nothing to show yet, and the answer is on its way. */
  | { readonly kind: "loading" }
  /** Nothing to show, and the load failed. */
  | { readonly kind: "error" }
  | {
      readonly kind: "content" | "empty" | "emptyFiltered";
      /** A refresh is running: say so, keep what is shown. */
      readonly refreshing: boolean;
      /** The last refresh failed: keep what is shown and warn that it may be old. */
      readonly failedRefresh: boolean;
    };

const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

export function resolveScreenState(input: ScreenStateInput): ScreenView {
  if (!isCount(input.itemCount)) {
    // Nothing is held. Only "loading" and "idle" wait for an answer. "loaded" with no count is a mistake of the caller:
    // it is never shown as "empty" (that would claim something nobody checked); it is shown as an error.
    return input.status === "loading" || input.status === "idle" ? { kind: "loading" } : { kind: "error" };
  }
  const kind = input.itemCount > 0 ? "content" : input.filtered === true ? "emptyFiltered" : "empty";
  return { kind, refreshing: input.status === "loading", failedRefresh: input.status === "failed" };
}

// ---------------------------------------------------------------- loading time

export const LOADING_RULES = Object.freeze({
  /** A load shorter than this shows nothing at all (no flash of an indicator). */
  showAfterMs: 300,
  /** Once shown, the indicator stays at least this long (no blink). */
  minVisibleMs: 500,
  /** After this the screen says the load is slow. */
  slowAfterMs: 8000,
} as const);

export type LoadingLook = "hidden" | "indicator" | "slow";

/** What a load that has been running for `elapsedMs` shows. A bad number never leaves the screen blank: it shows the indicator. */
export function loadingLook(elapsedMs: number): LoadingLook {
  if (!Number.isFinite(elapsedMs) || elapsedMs < 0) return "indicator";
  if (elapsedMs < LOADING_RULES.showAfterMs) return "hidden";
  return elapsedMs >= LOADING_RULES.slowAfterMs ? "slow" : "indicator";
}

/** How much longer to keep an indicator that has been on screen for `shownForMs` when the load has already ended. */
export function loadingHoldMs(shownForMs: number): number {
  if (!Number.isFinite(shownForMs) || shownForMs < 0) return 0;
  return Math.max(0, LOADING_RULES.minVisibleMs - shownForMs);
}

// ---------------------------------------------------------------- skeleton (grey blocks where a list will be)

export const SKELETON_METRICS = Object.freeze({
  rows: 5,
  lineHeight: space[4],
  lineGap: space[2],
  rowPadding: layout.cardPadding,
  rowGap: layout.itemGap,
  borderRadius: radius.sm,
  /** Width of the first and second line of a row, as a share of the row. */
  firstLineRatio: 0.7,
  secondLineRatio: 0.45,
} as const);

export interface SkeletonPlan { readonly animate: boolean; readonly opacityLow: number; readonly opacityHigh: number; readonly periodMs: number }

/** A person who asked the system to reduce motion gets still blocks. */
export function skeletonPlan(reduceMotion: boolean): SkeletonPlan {
  return reduceMotion
    ? { animate: false, opacityLow: 1, opacityHigh: 1, periodMs: 0 }
    : { animate: true, opacityLow: 0.5, opacityHigh: 1, periodMs: 1200 };
}

// ---------------------------------------------------------------- empty

export interface EmptyWords { readonly title?: string | undefined; readonly message?: string | undefined; /** Words of the first action (for example "إضافة منتج"). */ readonly actionLabel?: string | undefined }

export interface EmptyContent {
  readonly title: string;
  readonly message: string;
  readonly actionLabel: string | null;
  /** What the action does: starts the first item, or clears the search and the filter. */
  readonly action: "create" | "clearFilter" | null;
}

/** Words of an empty list. A search or filter that found nothing ALWAYS offers to clear it, so the person is never stuck. */
export function emptyContent(kind: "empty" | "emptyFiltered", words: EmptyWords = {}): EmptyContent {
  if (kind === "emptyFiltered") {
    return {
      title: clean(words.title) ?? STATE_TEXT.emptyFilteredTitle,
      message: clean(words.message) ?? STATE_TEXT.emptyFilteredMessage,
      actionLabel: STATE_TEXT.clearFilter,
      action: "clearFilter",
    };
  }
  const actionLabel = clean(words.actionLabel);
  return {
    title: clean(words.title) ?? STATE_TEXT.emptyTitle,
    message: clean(words.message) ?? STATE_TEXT.emptyMessage,
    actionLabel: actionLabel ?? null,
    action: actionLabel === undefined ? null : "create",
  };
}

// ---------------------------------------------------------------- error

export interface ErrorWords { readonly title?: string | undefined; readonly message?: string | undefined }

export interface ErrorContent {
  /** Starts with the status word: the kind is read, not only seen. */
  readonly heading: string;
  readonly message: string;
  readonly retryLabel: string;
}

/**
 * Words of an error screen. Only fixed words are accepted, never an exception.
 * - "read": a failed load. The default message says nothing was changed (reading changes nothing).
 * - "write": a failed save or action. The screen MUST say what happened to the data ("لم يُحفظ شيء" or "حُفظ جزء منه"):
 *   without its own message it returns undefined and the screen must not show it, because a bare "failed" leaves the person guessing.
 */
export function errorContent(kind: "read" | "write", words: ErrorWords = {}): ErrorContent | undefined {
  const message = clean(words.message) ?? (kind === "read" ? STATE_TEXT.errorReadMessage : undefined);
  if (message === undefined) return undefined;
  return { heading: withStatusWord("danger", clean(words.title) ?? STATE_TEXT.errorTitle), message, retryLabel: STATE_TEXT.retry };
}

// ---------------------------------------------------------------- success

export interface SuccessWords { readonly title: string; readonly message?: string | undefined; /** Words of the next step (for example "فاتورة جديدة"). */ readonly nextLabel?: string | undefined }

export interface SuccessContent { readonly heading: string; readonly message: string | null; readonly nextLabel: string | null }

/** "تم حفظ الفاتورة" stays as it is; "حفظ الفاتورة" becomes "تم: حفظ الفاتورة". A success without words that say what was done is not shown. */
export function successContent(words: SuccessWords): SuccessContent | undefined {
  const title = clean(words.title);
  if (title === undefined) return undefined;
  const word = STATUS_WORDS.success;
  const heading = title === word || title.startsWith(`${word} `) || title.startsWith(`${word}:`) ? title : withStatusWord("success", title);
  return { heading, message: clean(words.message) ?? null, nextLabel: clean(words.nextLabel) ?? null };
}

/** A small success is a passing notification (3.9). A success that ends a task (a sale saved, goods received) stays on a screen until the person moves on. */
export function successSurface(endsATask: boolean): "notification" | "screen" {
  return endsATask ? "screen" : "notification";
}

// ---------------------------------------------------------------- colors and measures

export type StateKind = "loading" | "empty" | "error" | "success";

export interface StateColors {
  readonly background: string;
  readonly border: string;
  readonly title: string;
  readonly message: string;
  /** Spinner and skeleton accent. */
  readonly indicator: string;
}

export function stateColors(kind: StateKind, c: Readonly<ColorTokens>): StateColors {
  switch (kind) {
    case "loading":
    case "empty":
      return { background: c.surface, border: c.border, title: c.text, message: c.textMuted, indicator: c.primary };
    case "error": {
      const s: StatusColors = statusColors("danger", c);
      return { background: s.background, border: s.accent, title: s.text, message: s.text, indicator: s.accent };
    }
    case "success": {
      const s: StatusColors = statusColors("success", c);
      return { background: s.background, border: s.accent, title: s.text, message: s.text, indicator: s.accent };
    }
  }
}

/** The grey blocks of a skeleton. Taken from the border color, which is visible on the canvas and on cards in the four modes. */
export function skeletonColor(c: Readonly<ColorTokens>): string {
  return c.border;
}

export const STATE_METRICS = Object.freeze({
  padding: space[6],
  gap: space[3],
  borderRadius: radius.lg,
  borderWidth: 1,
  maxWidth: layout.formMaxWidth,
  /** A state panel is at least this high, so a short message does not look lost on a tall screen. */
  panelMinHeight: layout.touchTarget * 3,
  /** Width of the solid bar at the start edge of an error or success panel. */
  accentWidth: space[1],
} as const);
