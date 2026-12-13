// Shared states, connectivity, permission, list and feedback words in both languages (task 3.15.3).
// The DECISIONS stay in states.ts, connectivity.ts, lists.ts and feedback.ts; only the words change here. Screens use it from 3.15.4.
// Words that a screen passes in (titles, messages, labels) are shown as given.
import type { StatusKind } from "./components.ts";
import {
  ACCESS_TEXT, CONNECTION_TEXT, connectionStatus, deniedContent, hiddenValue, offlineBlockedContent, safePermissionLabel, timeAgoText,
  type ConnectionCode, type ConnectionInput, type ConnectionView, type DeniedContent, type DeniedWords, type HiddenValue,
  type OfflineBlockedContent, type OfflineBlockedWords,
} from "./connectivity.ts";
import {
  FEEDBACK_TEXT, STATUS_WORDS, dialogActionLabel, withStatusWord,
  type DialogActionRole, type DialogKind, type DialogWords,
} from "./feedback.ts";
import {
  LIST_TEXT, cellView, itemCountText, listErrorWords, rowLabel, sortControlLabel,
  type CellView, type ColumnDef, type ListProblem, type SortDirection,
} from "./lists.ts";
import {
  STATE_TEXT, emptyContent, errorContent, successContent,
  type EmptyContent, type EmptyWords, type ErrorContent, type ErrorWords, type SuccessContent, type SuccessWords,
} from "./states.ts";

const clean = (v: string | undefined): string | undefined => (typeof v === "string" && v.trim() !== "" ? v.trim() : undefined);
const unit = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

// ---------------------------------------------------------------- fixed words

const STATE_EN: Readonly<Record<keyof typeof STATE_TEXT, string>> = Object.freeze({
  loading: "Loading…",
  loadingSlow: "Loading is taking longer than usual. Wait a moment and do not close the app.",
  refreshing: "Refreshing…",
  retry: "Retry",
  errorTitle: "Could not load",
  errorReadMessage: "Nothing in your data was changed. Try again.",
  staleWarning: "Could not refresh. This is the last data that was loaded and may not be the latest.",
  emptyTitle: "No items yet",
  emptyMessage: "Nothing has been added here yet.",
  emptyFilteredTitle: "No matching results",
  emptyFilteredMessage: "Nothing matches the current search or filter.",
  clearFilter: "Clear search and filter",
});

const STATUS_EN: Readonly<Record<StatusKind, string>> = Object.freeze({ info: "Info", success: "Done", warning: "Warning", danger: "Error" });
const FEEDBACK_EN: Readonly<Record<keyof typeof FEEDBACK_TEXT, string>> = Object.freeze({
  close: "Close", cancel: "Cancel", confirm: "Confirm", dismiss: "Close notification",
});
const CONNECTION_EN: Readonly<Record<keyof typeof CONNECTION_TEXT, string>> = Object.freeze({ retrySync: "Retry", reviewConflicts: "Review conflicts" });
const ACCESS_EN: Readonly<Record<keyof typeof ACCESS_TEXT, string>> = Object.freeze({
  deniedTitle: "No permission",
  askOwner: "If you need it, ask the pharmacy owner or manager to give you the permission.",
  back: "Back",
  hiddenValue: ACCESS_TEXT.hiddenValue,
  hiddenValueLabel: "Hidden by your permission",
});
const LIST_EN: Readonly<Record<keyof typeof LIST_TEXT, string>> = Object.freeze({
  missing: "Not set",
  invalid: "Invalid",
  invalidLabel: "Invalid value",
  noItems: "No items",
  sortBy: "Sort by",
  sortedAscending: "sorted ascending",
  sortedDescending: "sorted descending",
  pressToAscending: "Press to sort ascending",
  pressToDescending: "Press to sort descending",
  pressToClear: "Press to clear sorting",
  listSeparator: ",",
  errorTitle: "Could not show the list",
  errorRowsMessage: "Some items have no identifier or a repeated one, so the list was not shown, to avoid an item disappearing or appearing twice. Nothing in your data was changed.",
  errorColumnsMessage: "The column settings of this list are wrong, so the list was not shown. Nothing in your data was changed.",
});

const statusEn = (kind: StatusKind, text: string): string => `${STATUS_EN[kind]}: ${text}`;

// ---------------------------------------------------------------- states

function emptyEn(kind: "empty" | "emptyFiltered", words: EmptyWords = {}): EmptyContent {
  const filtered = kind === "emptyFiltered";
  const base = emptyContent(kind, words);
  return {
    title: clean(words.title) ?? (filtered ? STATE_EN.emptyFilteredTitle : STATE_EN.emptyTitle),
    message: clean(words.message) ?? (filtered ? STATE_EN.emptyFilteredMessage : STATE_EN.emptyMessage),
    actionLabel: filtered ? STATE_EN.clearFilter : base.actionLabel,
    action: base.action,
  };
}

function errorEn(kind: "read" | "write", words: ErrorWords = {}): ErrorContent | undefined {
  if (errorContent(kind, words) === undefined) return undefined;
  return {
    heading: statusEn("danger", clean(words.title) ?? STATE_EN.errorTitle),
    message: clean(words.message) ?? STATE_EN.errorReadMessage,
    retryLabel: STATE_EN.retry,
  };
}

function successEn(words: SuccessWords): SuccessContent | undefined {
  const base = successContent(words);
  const title = clean(words.title);
  if (base === undefined || title === undefined) return undefined;
  const word = STATUS_EN.success;
  const heading = title === word || title.startsWith(`${word} `) || title.startsWith(`${word}:`) ? title : statusEn("success", title);
  return { heading, message: base.message, nextLabel: base.nextLabel };
}

// ---------------------------------------------------------------- connection and permission

/** null exactly when the Arabic words are null (missing or future time). */
function timeAgoEn(thenMs: number | null, nowMs: number): string | null {
  if (thenMs === null || timeAgoText(thenMs, nowMs) === null) return null;
  const minutes = Math.floor((nowMs - thenMs) / 60_000);
  if (minutes < 1) return "moments ago";
  if (minutes < 60) return `${unit(minutes, "minute")} ago`;
  if (minutes < 1440) return `${unit(Math.floor(minutes / 60), "hour")} ago`;
  return `${unit(Math.floor(minutes / 1440), "day")} ago`;
}

const waitingEn = (n: number): string => (n === 0 ? "" : `${unit(n, "change")} saved on this device ${n === 1 ? "is" : "are"} waiting to be sent.`);

const CONNECTION_WORDS: Readonly<Record<ConnectionCode, (input: ConnectionInput) => readonly [title: string, message: string]>> = {
  notConfigured: () => ["Sync is not set up", "Your data is saved on this device only. There is no copy of it on another device."],
  unknown: () => ["Sync status unknown", "Could not tell what is waiting to be sent. Your data is saved on this device."],
  conflict: ({ sync }) => [
    `${unit(sync.conflictCount, "sync conflict")}`,
    "No version will be replaced before you decide. Your data on this device is unchanged.",
  ],
  failed: ({ sync }) => ["Sync failed", `Your data is saved on this device and was not lost. ${waitingEn(sync.pendingCount)}`.trim()],
  offline: ({ sync }) => [
    "You are working offline",
    sync.pendingCount === 0
      ? "You can keep working. What you do is saved on this device and sent when the connection returns."
      : `${waitingEn(sync.pendingCount)} Sending resumes when the connection returns.`,
  ],
  syncing: () => ["Syncing", "Do not close the app until it finishes."],
  pending: ({ sync }) => ["Changes waiting to be sent", waitingEn(sync.pendingCount)],
  neverSynced: () => ["No sync has happened yet", "Your data is saved on this device."],
  unknownTime: () => ["Time of last sync unknown", "Your data is saved on this device."],
  upToDate: ({ sync, now }) => ["Sync is up to date", `Last successful sync ${timeAgoEn(sync.lastSyncedAt, now)}.`],
};

function connectionEn(input: ConnectionInput): ConnectionView {
  const base = connectionStatus(input);
  const [title, message] = CONNECTION_WORDS[base.code](input);
  const actionLabel = base.action === "retry" ? CONNECTION_EN.retrySync : base.action === "review" ? CONNECTION_EN.reviewConflicts : null;
  return { ...base, heading: statusEn(base.status, title), message, actionLabel };
}

function offlineBlockedEn(words: OfflineBlockedWords = {}): OfflineBlockedContent {
  const feature = clean(words.feature);
  const message = clean(words.message) ??
    `${feature ?? "This feature"} needs an internet connection, which is not available now. Nothing in your data was changed, and the rest of the app works as usual.`;
  return { heading: statusEn("warning", "No connection"), message, retryLabel: CONNECTION_EN.retrySync };
}

function deniedEn(kind: "screen" | "action", words: DeniedWords = {}): DeniedContent {
  const label = safePermissionLabel(words.permissionLabel);
  const need = label === undefined ? "" : ` This ${kind} needs the permission “${label}”.`;
  const happened = kind === "screen" ? "Nothing was changed." : "Nothing was done and your data was not changed.";
  return {
    heading: statusEn("warning", ACCESS_EN.deniedTitle),
    message: `${happened}${need} ${ACCESS_EN.askOwner}`,
    backLabel: kind === "screen" ? ACCESS_EN.back : null,
  };
}

const hiddenEn = (): HiddenValue => ({ text: ACCESS_EN.hiddenValue, accessibilityLabel: ACCESS_EN.hiddenValueLabel });

// ---------------------------------------------------------------- dialogs

function dialogLabelEn(kind: DialogKind, role: DialogActionRole, words: DialogWords): string | undefined {
  switch (role) {
    case "cancel": return clean(words.cancelLabel) ?? FEEDBACK_EN.cancel;
    case "close": return clean(words.closeLabel) ?? FEEDBACK_EN.close;
    case "confirm": return kind === "danger" ? clean(words.confirmLabel) : (clean(words.confirmLabel) ?? FEEDBACK_EN.confirm);
  }
}

// ---------------------------------------------------------------- lists

function cellEn<Row>(column: ColumnDef<Row>, row: Row): CellView {
  const view = cellView(column, row);
  switch (view.kind) {
    case "value": return view;
    case "missing": return { ...view, text: LIST_EN.missing, label: LIST_EN.missing };
    case "invalid": return { ...view, text: LIST_EN.invalid, label: LIST_EN.invalidLabel };
    case "hidden": return { ...view, label: ACCESS_EN.hiddenValueLabel };
  }
}

const rowLabelEn = <Row>(columns: readonly ColumnDef<Row>[], row: Row): string =>
  columns.map((c) => `${c.header}: ${cellEn(c, row).label}`).join(`${LIST_EN.listSeparator} `);

function listErrorEn(problem: ListProblem): { readonly title: string; readonly message: string } {
  const columns = problem === "noColumns" || problem === "badColumn";
  return { title: LIST_EN.errorTitle, message: columns ? LIST_EN.errorColumnsMessage : LIST_EN.errorRowsMessage };
}

function sortLabelEn(header: string, direction: SortDirection | null): string {
  if (direction === "asc") return `${header}, ${LIST_EN.sortedAscending}. ${LIST_EN.pressToDescending}`;
  if (direction === "desc") return `${header}, ${LIST_EN.sortedDescending}. ${LIST_EN.pressToClear}`;
  return `${LIST_EN.sortBy} ${header}. ${LIST_EN.pressToAscending}`;
}

/** "5 items". A bad count says nothing. */
function itemCountEn(count: number, forms: { readonly one: string; readonly many: string } = { one: "item", many: "items" }): string {
  if (!Number.isInteger(count) || count < 0) return "";
  return count === 0 ? LIST_EN.noItems : unit(count, forms.one, forms.many);
}

// ---------------------------------------------------------------- the two languages

const AR = Object.freeze({
  state: STATE_TEXT as Readonly<Record<keyof typeof STATE_TEXT, string>>,
  status: STATUS_WORDS,
  feedback: FEEDBACK_TEXT as Readonly<Record<keyof typeof FEEDBACK_TEXT, string>>,
  connectionText: CONNECTION_TEXT as Readonly<Record<keyof typeof CONNECTION_TEXT, string>>,
  access: ACCESS_TEXT as Readonly<Record<keyof typeof ACCESS_TEXT, string>>,
  list: LIST_TEXT as Readonly<Record<keyof typeof LIST_TEXT, string>>,
  withStatusWord, empty: emptyContent, error: errorContent, success: successContent,
  connection: connectionStatus, timeAgo: timeAgoText, offlineBlocked: offlineBlockedContent, denied: deniedContent, hiddenValue,
  dialogLabel: dialogActionLabel, cell: cellView, rowLabel, listError: listErrorWords, sortLabel: sortControlLabel,
  itemCount: (count: number, _forms?: { readonly one: string; readonly many: string }): string => itemCountText(count),
});
const EN: typeof AR = Object.freeze({
  state: STATE_EN, status: STATUS_EN, feedback: FEEDBACK_EN, connectionText: CONNECTION_EN, access: ACCESS_EN, list: LIST_EN,
  withStatusWord: statusEn, empty: emptyEn, error: errorEn, success: successEn,
  connection: connectionEn, timeAgo: timeAgoEn, offlineBlocked: offlineBlockedEn, denied: deniedEn, hiddenValue: hiddenEn,
  dialogLabel: dialogLabelEn, cell: cellEn, rowLabel: rowLabelEn, listError: listErrorEn, sortLabel: sortLabelEn,
  itemCount: itemCountEn,
});

/** Every shared word, in one language. Anything but "en" gives Arabic. */
export function stateWords(language: string): typeof AR {
  return language === "en" ? EN : AR;
}
