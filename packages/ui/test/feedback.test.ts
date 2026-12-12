import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DIALOG_KINDS, DIALOG_METRICS, EMPTY_NOTIFICATIONS, FEEDBACK_TEXT, NOTIFICATION_RULES, STATUS_KINDS, STATUS_WORDS, THEME_MODES, contrastRatio, getColors,
  dialogActionLabel, dialogColors, dialogPlan, dismissNotification, enqueueNotification, expireNotifications, layout, nextNotificationExpiry,
  notificationDuration, withStatusWord, type NotificationState,
} from "../src/index.ts";

// ---------------------------------------------------------------- dialogs

test("an information dialog has one button and may be closed by back and by a tap outside", () => {
  const p = dialogPlan("info", false);
  assert.deepEqual(p.actions.map((a) => a.role), ["close"]);
  assert.ok(p.dismissOnBack && p.dismissOnScrim);
});

test("a confirmation puts the action first and may be closed when idle", () => {
  const p = dialogPlan("confirm", false);
  assert.deepEqual(p.actions.map((a) => a.role), ["confirm", "cancel"]);
  assert.deepEqual(p.actions.map((a) => a.variant), ["primary", "secondary"]);
  assert.ok(p.dismissOnBack && p.dismissOnScrim);
});

test("a dangerous confirmation puts cancel first, uses the danger look, and a tap outside never decides", () => {
  const p = dialogPlan("danger", false);
  assert.deepEqual(p.actions.map((a) => a.role), ["cancel", "confirm"]);
  assert.equal(p.actions[1]?.variant, "danger");
  assert.equal(p.dismissOnScrim, false);
  assert.equal(p.dismissOnBack, true); // back = cancel: the safe choice
});

test("while the work runs nothing closes the dialog and the confirm button is the only one working, with a spinner", () => {
  for (const kind of ["confirm", "danger"] as const) {
    const p = dialogPlan(kind, true);
    assert.equal(p.dismissOnBack, false, kind);
    assert.equal(p.dismissOnScrim, false, kind);
    const confirm = p.actions.find((a) => a.role === "confirm");
    const cancel = p.actions.find((a) => a.role === "cancel");
    assert.ok(confirm?.loading, kind);
    assert.ok(cancel?.disabled, kind);
  }
  assert.ok(dialogPlan("info", true).dismissOnBack); // an information dialog has no work to protect
});

test("every dialog action is idle and not loading when not busy", () => {
  for (const kind of DIALOG_KINDS) for (const a of dialogPlan(kind, false).actions) assert.ok(!a.disabled && !a.loading, `${kind} ${a.role}`);
});

test("button words: defaults for cancel, close and a plain confirm; a danger confirm must bring its own words", () => {
  assert.equal(dialogActionLabel("confirm", "cancel", {}), FEEDBACK_TEXT.cancel);
  assert.equal(dialogActionLabel("info", "close", {}), FEEDBACK_TEXT.close);
  assert.equal(dialogActionLabel("confirm", "confirm", {}), FEEDBACK_TEXT.confirm);
  assert.equal(dialogActionLabel("danger", "confirm", {}), undefined);
  assert.equal(dialogActionLabel("danger", "confirm", { confirmLabel: "   " }), undefined);
  assert.equal(dialogActionLabel("danger", "confirm", { confirmLabel: " حذف المنتج " }), "حذف المنتج");
  assert.equal(dialogActionLabel("confirm", "cancel", { cancelLabel: "رجوع" }), "رجوع");
});

test("dialog colors are readable in all four modes and the scrim really dims", () => {
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    const d = dialogColors(c);
    assert.ok(contrastRatio(d.title, d.background) >= 4.5, `${mode} title`);
    assert.ok(contrastRatio(d.message, d.background) >= 4.5, `${mode} message`);
    assert.match(d.scrim, /^#[0-9A-Fa-f]{8}$/, mode);
    assert.ok(parseInt(d.scrim.slice(7, 9), 16) >= 0x66, `${mode} scrim at least 40% opaque`);
  }
});

test("dialog measures come from the tokens", () => {
  assert.equal(DIALOG_METRICS.maxWidth, layout.formMaxWidth);
  assert.equal(DIALOG_METRICS.margin, layout.screenPadding);
  assert.ok(DIALOG_METRICS.maxHeightRatio > 0 && DIALOG_METRICS.maxHeightRatio < 1);
  assert.ok(Object.isFrozen(DIALOG_METRICS));
});

// ---------------------------------------------------------------- words

test("every status has its own word, and the word comes first", () => {
  const words = STATUS_KINDS.map((k) => STATUS_WORDS[k]);
  assert.equal(new Set(words).size, STATUS_KINDS.length);
  for (const w of words) assert.ok(w.length > 0);
  assert.equal(withStatusWord("danger", "فشل الحفظ"), `${STATUS_WORDS.danger}: فشل الحفظ`);
});

// ---------------------------------------------------------------- notifications

const NOW = 1_000_000;
const add = (state: NotificationState, input: Parameters<typeof enqueueNotification>[1], now = NOW) => enqueueNotification(state, input, now);

test("duration: an error and a message with an action stay; a warning stays long; others follow their length, within limits", () => {
  assert.equal(notificationDuration("danger", "x", false), null);
  assert.equal(notificationDuration("info", "x", true), null);
  assert.equal(notificationDuration("warning", "x", false), NOTIFICATION_RULES.maxMs);
  assert.equal(notificationDuration("success", "x", false), NOTIFICATION_RULES.minMs + NOTIFICATION_RULES.perCharMs);
  assert.equal(notificationDuration("info", "ن".repeat(1000), false), NOTIFICATION_RULES.maxMs);
  assert.ok(notificationDuration("info", "قصير", false)! < notificationDuration("info", "نص أطول بكثير من السابق ".repeat(3), false)!);
});

test("a message is added with the time it ends; empty text and a bad clock add nothing", () => {
  const r = add(EMPTY_NOTIFICATIONS, { status: "success", text: "تم الحفظ" });
  assert.equal(r.id, 1);
  assert.equal(r.state.items.length, 1);
  assert.equal(r.state.items[0]?.expiresAt, NOW + notificationDuration("success", "تم الحفظ", false)!);
  for (const text of ["", "   ", "\n\t"]) {
    const e = add(EMPTY_NOTIFICATIONS, { status: "info", text });
    assert.equal(e.id, null);
    assert.equal(e.state, EMPTY_NOTIFICATIONS);
  }
  assert.equal(enqueueNotification(EMPTY_NOTIFICATIONS, { status: "info", text: "a" }, Number.NaN).id, null);
});

test("spaces are collapsed and a very long text is cut with a mark", () => {
  assert.equal(add(EMPTY_NOTIFICATIONS, { status: "info", text: "  a   b \n c " }).state.items[0]?.text, "a b c");
  const long = add(EMPTY_NOTIFICATIONS, { status: "info", text: "ب".repeat(NOTIFICATION_RULES.maxTextLength + 50) }).state.items[0]!.text;
  assert.equal([...long].length, NOTIFICATION_RULES.maxTextLength);
  assert.ok(long.endsWith("…"));
});

test("the same message does not pile up: it refreshes its time and counts", () => {
  const a = add(EMPTY_NOTIFICATIONS, { status: "info", text: "تم" }, NOW);
  const b = add(a.state, { status: "info", text: "تم" }, NOW + 3000);
  assert.equal(b.state.items.length, 1);
  assert.equal(b.id, a.id);
  assert.equal(b.state.items[0]?.count, 2);
  assert.ok((b.state.items[0]?.expiresAt ?? 0) > (a.state.items[0]?.expiresAt ?? 0));
  assert.equal(b.state.nextId, a.state.nextId); // no id was used up
});

test("a given key joins messages whose text differs", () => {
  const a = add(EMPTY_NOTIFICATIONS, { status: "info", text: "جارٍ الحفظ 1", key: "save" });
  const b = add(a.state, { status: "success", text: "تم الحفظ", key: "save" });
  assert.equal(b.state.items.length, 1);
  assert.equal(b.state.items[0]?.text, "تم الحفظ");
  assert.equal(b.state.items[0]?.status, "success");
});

test("more than the visible limit: the oldest passing message makes room, never an error or a message with an action", () => {
  let s = EMPTY_NOTIFICATIONS;
  s = add(s, { status: "danger", text: "خطأ 1" }).state;
  s = add(s, { status: "info", text: "معلومة 1" }).state;
  s = add(s, { status: "info", text: "معلومة 2" }).state;
  s = add(s, { status: "info", text: "معلومة 3" }).state;
  assert.equal(s.items.length, NOTIFICATION_RULES.maxVisible);
  assert.ok(s.items.some((i) => i.text === "خطأ 1"), "the error is still there");
  assert.ok(!s.items.some((i) => i.text === "معلومة 1"), "the oldest passing one went");
  assert.ok(s.items.some((i) => i.text === "معلومة 3"), "the new one is shown");
});

test("when every message is lasting, they are kept up to the hard limit, then the oldest goes", () => {
  let s = EMPTY_NOTIFICATIONS;
  for (let i = 1; i <= NOTIFICATION_RULES.hardMax + 2; i++) s = add(s, { status: "danger", text: `خطأ ${i}` }).state;
  assert.equal(s.items.length, NOTIFICATION_RULES.hardMax);
  assert.equal(s.items[0]?.text, "خطأ 3");
  assert.equal(s.items.at(-1)?.text, `خطأ ${NOTIFICATION_RULES.hardMax + 2}`);
});

test("closing a message removes only it; an unknown id changes nothing", () => {
  let s = add(EMPTY_NOTIFICATIONS, { status: "danger", text: "أ" }).state;
  const second = add(s, { status: "danger", text: "ب" });
  s = second.state;
  const after = dismissNotification(s, second.id!);
  assert.deepEqual(after.items.map((i) => i.text), ["أ"]);
  assert.equal(dismissNotification(s, 999), s);
});

test("expiry removes only the messages whose time is over, and gives the same object when none is", () => {
  let s = add(EMPTY_NOTIFICATIONS, { status: "info", text: "قصير" }, NOW).state;
  s = add(s, { status: "danger", text: "خطأ" }, NOW).state;
  const end = s.items[0]!.expiresAt!;
  assert.equal(expireNotifications(s, end - 1), s);
  const later = expireNotifications(s, end);
  assert.deepEqual(later.items.map((i) => i.text), ["خطأ"]);
  assert.equal(expireNotifications(s, Number.NaN), s);
});

test("the next expiry is the soonest one; lasting messages have none", () => {
  assert.equal(nextNotificationExpiry(EMPTY_NOTIFICATIONS), null);
  let s = add(EMPTY_NOTIFICATIONS, { status: "danger", text: "خطأ" }, NOW).state;
  assert.equal(nextNotificationExpiry(s), null);
  s = add(s, { status: "warning", text: "تنبيه" }, NOW).state;
  s = add(s, { status: "info", text: "x" }, NOW).state;
  assert.equal(nextNotificationExpiry(s), NOW + notificationDuration("info", "x", false)!);
});

test("an action label is kept as words; an empty one means no action", () => {
  assert.equal(add(EMPTY_NOTIFICATIONS, { status: "info", text: "حُذف", actionLabel: " تراجع " }).state.items[0]?.actionLabel, "تراجع");
  assert.equal(add(EMPTY_NOTIFICATIONS, { status: "info", text: "x", actionLabel: "  " }).state.items[0]?.actionLabel, null);
  assert.equal(add(EMPTY_NOTIFICATIONS, { status: "info", text: "x", actionLabel: "تراجع" }).state.items[0]?.expiresAt, null);
});

test("states are never changed in place", () => {
  const a = add(EMPTY_NOTIFICATIONS, { status: "info", text: "x" }).state;
  const snapshot = JSON.stringify(a);
  add(a, { status: "info", text: "x" });
  add(a, { status: "danger", text: "y" });
  dismissNotification(a, 1);
  expireNotifications(a, NOW + 10 ** 9);
  assert.equal(JSON.stringify(a), snapshot);
  assert.equal(EMPTY_NOTIFICATIONS.items.length, 0);
});
