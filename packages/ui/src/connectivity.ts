// Permission-denied, offline and sync states (task 3.11). Pure functions, no React Native: Node tests cover every decision here.
// The app side (apps/mobile/src/components/ConnectionViews.tsx) only shows what these functions decide.
//
// Rules:
// - Working offline is the NORMAL mode of this app (the data lives on the device). Being offline is information, never an error,
//   and it never blocks a screen that does not need a connection.
// - Sync does not exist yet (the server is the last stage, 13). Until a sync source says otherwise the phase is "notConfigured", and the words
//   say so plainly: the data is on this device only. A success (the word "تم") is shown ONLY for a real last success time, with nothing waiting and
//   no conflict. Without a real time, or with a time in the future, or with a bad count, it is never shown as a success.
// - A conflict is never resolved by words: it says that nothing was replaced and that the person decides (never silently overwrite).
// - A failed sync says what happened to the data (it stays on the device) and how many changes still wait.
// - A refusal for lack of permission says what happened to the data (nothing), never shows the permission code, and has no retry
//   (a retry cannot succeed). A value hidden by permission is never drawn as 0 or as an empty cell.
// - A state is never color alone: a status word comes first (معلومة، تنبيه، تم).
// - Time is passed in (never read here), so every rule is testable.

import type { StatusKind } from "./components.ts";
import { withStatusWord } from "./feedback.ts";

const clean = (v: string | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const isCount = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0;

// ---------------------------------------------------------------- Arabic counts

export interface CountForms {
  /** 1 (alone, without the number): "تغيير واحد". */
  readonly one: string;
  /** 2 (alone, without the number): "تغييران". */
  readonly two: string;
  /** 3 to 10 (after the number): "تغييرات". */
  readonly few: string;
  /** 11 and more (after the number): "تغييراً". */
  readonly many: string;
}

/** A counted noun in Arabic: 1 and 2 are words, 3-10 take the plural, 11+ the singular (by the last two digits for 100 and more). */
export function arabicCount(n: number, forms: CountForms): string {
  if (!isCount(n)) return "";
  if (n === 1) return forms.one;
  if (n === 2) return forms.two;
  const last = n % 100;
  return last >= 3 && last <= 10 ? `${n} ${forms.few}` : `${n} ${forms.many}`;
}

const CHANGE: CountForms = { one: "تغيير واحد", two: "تغييران", few: "تغييرات", many: "تغييراً" };
const CONFLICT: CountForms = { one: "تعارض واحد", two: "تعارضان", few: "تعارضات", many: "تعارضاً" };
const MINUTE: CountForms = { one: "دقيقة", two: "دقيقتين", few: "دقائق", many: "دقيقة" };
const HOUR: CountForms = { one: "ساعة", two: "ساعتين", few: "ساعات", many: "ساعة" };
const DAY: CountForms = { one: "يوم", two: "يومين", few: "أيام", many: "يوماً" };

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** A last-sync time this far ahead of the clock is treated as unknown (the clock or the record is wrong), never as "just now". */
const CLOCK_TOLERANCE_MS = MINUTE_MS;

/** "قبل 5 دقائق". null when a time is missing, not a number, or ahead of the clock: the caller must not claim a success then. */
export function timeAgoText(thenMs: number | null, nowMs: number): string | null {
  if (typeof thenMs !== "number" || !Number.isFinite(thenMs) || !Number.isFinite(nowMs)) return null;
  const diff = nowMs - thenMs;
  if (diff < -CLOCK_TOLERANCE_MS) return null;
  if (diff < MINUTE_MS) return "قبل لحظات";
  if (diff < HOUR_MS) return `قبل ${arabicCount(Math.floor(diff / MINUTE_MS), MINUTE)}`;
  if (diff < DAY_MS) return `قبل ${arabicCount(Math.floor(diff / HOUR_MS), HOUR)}`;
  return `قبل ${arabicCount(Math.floor(diff / DAY_MS), DAY)}`;
}

// ---------------------------------------------------------------- connection and sync

export const CONNECTIVITIES = ["online", "offline", "unknown"] as const;
/** "unknown" = no source tells (never claimed as online or offline). */
export type Connectivity = (typeof CONNECTIVITIES)[number];

export const SYNC_PHASES = ["notConfigured", "idle", "syncing", "failed"] as const;
export type SyncPhase = (typeof SYNC_PHASES)[number];

export interface SyncSnapshot {
  readonly phase: SyncPhase;
  /** Changes saved on this device that are not sent yet. */
  readonly pendingCount: number;
  /** Conflicts that wait for a person to decide. */
  readonly conflictCount: number;
  /** Time (ms) of the last REAL successful sync. null = there was none. */
  readonly lastSyncedAt: number | null;
}

/** What the app knows until the server stage (13) exists: nothing is configured, nothing is waiting, nothing ever synced. */
export const NO_SYNC: SyncSnapshot = Object.freeze({ phase: "notConfigured", pendingCount: 0, conflictCount: 0, lastSyncedAt: null });

export interface ConnectionInput {
  readonly connectivity: Connectivity;
  readonly sync: SyncSnapshot;
  /** Now, in ms. Passed in so the rules stay testable. */
  readonly now: number;
}

export type ConnectionAction = "retry" | "review";

export type ConnectionCode =
  | "notConfigured" | "unknown" | "conflict" | "failed" | "offline" | "syncing" | "pending" | "neverSynced" | "unknownTime" | "upToDate";

export interface ConnectionView {
  /** Which case this is, so another language can word it without deciding again (3.15.3). */
  readonly code: ConnectionCode;
  /** "banner": a card the person must notice. "quiet": a small line that is always allowed to be there. */
  readonly presentation: "banner" | "quiet";
  readonly status: StatusKind;
  /** Starts with the status word. */
  readonly heading: string;
  readonly message: string;
  readonly action: ConnectionAction | null;
  readonly actionLabel: string | null;
  /** How a screen reader announces a change. */
  readonly live: "polite" | "assertive";
}

export const CONNECTION_TEXT = Object.freeze({
  retrySync: "إعادة المحاولة",
  reviewConflicts: "مراجعة التعارضات",
} as const);

function view(code: ConnectionCode, status: StatusKind, title: string, message: string, presentation: ConnectionView["presentation"], action: ConnectionAction | null = null): ConnectionView {
  const actionLabel = action === "retry" ? CONNECTION_TEXT.retrySync : action === "review" ? CONNECTION_TEXT.reviewConflicts : null;
  return { code, presentation, status, heading: withStatusWord(status, title), message, action, actionLabel, live: status === "warning" || status === "danger" ? "assertive" : "polite" };
}

const waiting = (pending: number): string => (pending === 0 ? "" : pending === 1 ? "يوجد تغيير واحد محفوظ على هذا الجهاز وينتظر الإرسال." : `يوجد ${arabicCount(pending, CHANGE)} محفوظة على هذا الجهاز وتنتظر الإرسال.`);

/**
 * What the connection and the sync say right now. Order of importance: conflict, failed sync, offline (when a sync is set up),
 * then the quiet lines (syncing, waiting, last success, never synced, not set up).
 */
export function connectionStatus(input: ConnectionInput): ConnectionView {
  const { connectivity, sync, now } = input;

  if (sync.phase === "notConfigured") {
    // Nothing depends on a connection yet: no offline banner, no counts. Just the plain truth.
    return view("notConfigured", "info", "المزامنة غير مفعّلة", "بياناتك محفوظة على هذا الجهاز فقط، ولا توجد نسخة منها على جهاز آخر.", "quiet");
  }

  if (!isCount(sync.pendingCount) || !isCount(sync.conflictCount)) {
    // A bad number is not read as zero: nothing is claimed.
    return view("unknown", "info", "حالة المزامنة غير معروفة", "تعذّر معرفة ما ينتظر الإرسال. بياناتك محفوظة على هذا الجهاز.", "quiet");
  }

  if (sync.conflictCount > 0) {
    return view(
      "conflict",
      "warning",
      `يوجد ${arabicCount(sync.conflictCount, CONFLICT)} في المزامنة`,
      "لن يُستبدل أي إصدار قبل أن تقرّر أنت. بياناتك على هذا الجهاز كما هي.",
      "banner",
      "review",
    );
  }

  if (sync.phase === "failed") {
    return view("failed", "warning", "تعذّرت المزامنة", `بياناتك محفوظة على هذا الجهاز ولم تُفقد. ${waiting(sync.pendingCount)}`.trim(), "banner", "retry");
  }

  if (connectivity === "offline") {
    const tail = sync.pendingCount === 0 ? "يمكنك متابعة العمل، وما تفعله يُحفظ على هذا الجهاز ويُرسل عند عودة الاتصال." : `${waiting(sync.pendingCount)} تُرسل عند عودة الاتصال.`;
    return view("offline", "info", "أنت تعمل دون اتصال", tail, "banner");
  }

  if (sync.phase === "syncing") return view("syncing", "info", "جارٍ المزامنة", "لا تُغلق التطبيق حتى تنتهي.", "quiet");

  if (sync.pendingCount > 0) return view("pending", "info", "تغييرات تنتظر الإرسال", waiting(sync.pendingCount), "quiet");

  const ago = timeAgoText(sync.lastSyncedAt, now);
  if (sync.lastSyncedAt === null) return view("neverSynced", "info", "لم تتم أي مزامنة بعد", "بياناتك محفوظة على هذا الجهاز.", "quiet");
  // A success needs a real, valid time. A bad or future time is not claimed as one.
  if (ago === null) return view("unknownTime", "info", "وقت آخر مزامنة غير معروف", "بياناتك محفوظة على هذا الجهاز.", "quiet");
  return view("upToDate", "success", "المزامنة محدّثة", `آخر مزامنة ناجحة ${ago}.`, "quiet");
}

// ---------------------------------------------------------------- a feature that needs a connection

export interface OfflineBlockedWords {
  /** The feature, for example "إرسال واتساب". */
  readonly feature?: string | undefined;
  /** Replaces the default message. A feature that queues its work MUST say so here (what happens to the data). */
  readonly message?: string | undefined;
}

export interface OfflineBlockedContent { readonly heading: string; readonly message: string; readonly retryLabel: string }

/** For a feature that cannot work without the internet. It says that nothing was changed, and it is not an error screen of the whole app. */
export function offlineBlockedContent(words: OfflineBlockedWords = {}): OfflineBlockedContent {
  const feature = clean(words.feature);
  const subject = feature === undefined ? "هذه الميزة تحتاج" : `${feature} تحتاج`;
  const message = clean(words.message) ?? `${subject} اتصالاً بالإنترنت، وهو غير متاح الآن. لم يتغيّر أي شيء في بياناتك، وبقية التطبيق يعمل كالمعتاد.`;
  return { heading: withStatusWord("warning", "لا يوجد اتصال"), message, retryLabel: CONNECTION_TEXT.retrySync };
}

// ---------------------------------------------------------------- denied for lack of permission

export const ACCESS_TEXT = Object.freeze({
  deniedTitle: "لا تملك صلاحية",
  askOwner: "إن كنت تحتاجها فاطلب من مالك الصيدلية أو المدير منحك الصلاحية.",
  back: "رجوع",
  /** A value hidden by permission: a dash, never 0 and never an empty cell. */
  hiddenValue: "—",
  hiddenValueLabel: "مخفي حسب صلاحيتك",
} as const);

export interface DeniedWords {
  /** The Arabic description of the permission (for example "عرض المنتجات"). A code such as products.view is ignored: it is never shown. */
  readonly permissionLabel?: string | undefined;
}

export interface DeniedContent {
  readonly heading: string;
  readonly message: string;
  /** "رجوع" for a whole screen. null for one action: the person stays where they are. There is never a retry. */
  readonly backLabel: string | null;
}

const LOOKS_LIKE_CODE = /^[A-Za-z0-9_.:-]+$/u;

/** The permission description when it is words, and undefined when it is empty or looks like a code (a code is for developers, not for the person). */
export function safePermissionLabel(label: string | undefined): string | undefined {
  const text = clean(label);
  return text === undefined || LOOKS_LIKE_CODE.test(text) ? undefined : text;
}

/**
 * A refusal for lack of permission. It always says that nothing was changed, so the person is never left guessing.
 * - "screen": the whole screen is refused. Offers a way back.
 * - "action": one action (a button, a save) is refused. The person stays on the screen and nothing was done.
 */
export function deniedContent(kind: "screen" | "action", words: DeniedWords = {}): DeniedContent {
  const label = safePermissionLabel(words.permissionLabel);
  const need = label === undefined ? "" : ` تحتاج هذه ${kind === "screen" ? "الشاشة" : "العملية"} صلاحية «${label}».`;
  const happened = kind === "screen" ? "لم يتغيّر أي شيء." : "لم يُنفَّذ أي شيء ولم تتغيّر بياناتك.";
  return {
    heading: withStatusWord("warning", ACCESS_TEXT.deniedTitle),
    message: `${happened}${need} ${ACCESS_TEXT.askOwner}`,
    backLabel: kind === "screen" ? ACCESS_TEXT.back : null,
  };
}

export interface HiddenValue { readonly text: string; readonly accessibilityLabel: string }

/** What to draw where a value is hidden for lack of permission (for example the purchase price). */
export function hiddenValue(): HiddenValue {
  return { text: ACCESS_TEXT.hiddenValue, accessibilityLabel: ACCESS_TEXT.hiddenValueLabel };
}
