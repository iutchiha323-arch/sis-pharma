import { test } from "node:test";
import assert from "node:assert/strict";
import {
  LOADING_RULES, SKELETON_METRICS, STATE_METRICS, STATE_TEXT, STATUS_WORDS, THEME_MODES, contrastRatio, emptyContent, errorContent, getColors,
  layout, loadingHoldMs, loadingLook, resolveScreenState, skeletonColor, skeletonPlan, space, stateColors, successContent, successSurface,
  type ScreenStatus,
} from "../src/index.ts";

// ---------------------------------------------------------------- which state a data screen shows

test("nothing held yet: loading and idle wait, a failure is an error", () => {
  assert.deepEqual(resolveScreenState({ status: "loading", itemCount: null }), { kind: "loading" });
  assert.deepEqual(resolveScreenState({ status: "idle", itemCount: null }), { kind: "loading" });
  assert.deepEqual(resolveScreenState({ status: "failed", itemCount: null }), { kind: "error" });
});

test("empty is never shown before the first answer and never after a failed first load", () => {
  for (const status of ["idle", "loading", "failed"] as ScreenStatus[]) {
    const v = resolveScreenState({ status, itemCount: null });
    assert.ok(v.kind === "loading" || v.kind === "error", status);
  }
});

test("'loaded' without a count is a mistake of the caller and is never shown as empty", () => {
  assert.deepEqual(resolveScreenState({ status: "loaded", itemCount: null }), { kind: "error" });
});

test("a bad count (negative, fractional, NaN, infinite) counts as nothing held", () => {
  for (const itemCount of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(resolveScreenState({ status: "loaded", itemCount }), { kind: "error" }, String(itemCount));
    assert.deepEqual(resolveScreenState({ status: "loading", itemCount }), { kind: "loading" }, String(itemCount));
  }
});

test("loaded: content when there are items, empty when none, and empty-filtered when a search or filter is active", () => {
  assert.deepEqual(resolveScreenState({ status: "loaded", itemCount: 3 }), { kind: "content", refreshing: false, failedRefresh: false });
  assert.deepEqual(resolveScreenState({ status: "loaded", itemCount: 0 }), { kind: "empty", refreshing: false, failedRefresh: false });
  assert.deepEqual(resolveScreenState({ status: "loaded", itemCount: 0, filtered: true }), { kind: "emptyFiltered", refreshing: false, failedRefresh: false });
  assert.deepEqual(resolveScreenState({ status: "loaded", itemCount: 3, filtered: true }), { kind: "content", refreshing: false, failedRefresh: false });
});

test("a screen with data keeps it while refreshing", () => {
  assert.deepEqual(resolveScreenState({ status: "loading", itemCount: 3 }), { kind: "content", refreshing: true, failedRefresh: false });
  assert.deepEqual(resolveScreenState({ status: "loading", itemCount: 0 }), { kind: "empty", refreshing: true, failedRefresh: false });
});

test("a failed refresh keeps the data and warns, it never blanks the screen", () => {
  assert.deepEqual(resolveScreenState({ status: "failed", itemCount: 3 }), { kind: "content", refreshing: false, failedRefresh: true });
  assert.deepEqual(resolveScreenState({ status: "failed", itemCount: 0 }), { kind: "empty", refreshing: false, failedRefresh: true });
});

test("every status with every count gives an answer, and 'idle' with data shows the data", () => {
  for (const status of ["idle", "loading", "loaded", "failed"] as ScreenStatus[]) {
    for (const itemCount of [null, 0, 1, 100]) {
      for (const filtered of [undefined, false, true]) assert.ok(resolveScreenState({ status, itemCount, filtered }).kind);
    }
  }
  assert.deepEqual(resolveScreenState({ status: "idle", itemCount: 2 }), { kind: "content", refreshing: false, failedRefresh: false });
});

// ---------------------------------------------------------------- loading time

test("a short load shows nothing, a long one an indicator, a very long one says it is slow", () => {
  assert.equal(loadingLook(0), "hidden");
  assert.equal(loadingLook(LOADING_RULES.showAfterMs - 1), "hidden");
  assert.equal(loadingLook(LOADING_RULES.showAfterMs), "indicator");
  assert.equal(loadingLook(LOADING_RULES.slowAfterMs - 1), "indicator");
  assert.equal(loadingLook(LOADING_RULES.slowAfterMs), "slow");
  assert.equal(loadingLook(10 * 60 * 1000), "slow");
});

test("a bad clock never leaves the screen blank", () => {
  for (const bad of [-5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(loadingLook(bad), "indicator", String(bad));
});

test("an indicator that was shown stays a little, so it does not blink", () => {
  assert.equal(loadingHoldMs(0), LOADING_RULES.minVisibleMs);
  assert.equal(loadingHoldMs(200), LOADING_RULES.minVisibleMs - 200);
  assert.equal(loadingHoldMs(LOADING_RULES.minVisibleMs), 0);
  assert.equal(loadingHoldMs(60_000), 0);
  for (const bad of [-1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(loadingHoldMs(bad), 0, String(bad));
});

test("the timing rules are in order", () => {
  assert.ok(LOADING_RULES.showAfterMs > 0 && LOADING_RULES.showAfterMs < LOADING_RULES.slowAfterMs);
  assert.ok(LOADING_RULES.minVisibleMs > 0 && LOADING_RULES.minVisibleMs < LOADING_RULES.slowAfterMs);
});

// ---------------------------------------------------------------- skeleton

test("reduced motion gives still blocks; otherwise a gentle pulse that never goes invisible", () => {
  const still = skeletonPlan(true);
  assert.equal(still.animate, false);
  assert.equal(still.opacityLow, 1);
  const moving = skeletonPlan(false);
  assert.ok(moving.animate && moving.periodMs > 0);
  assert.ok(moving.opacityLow >= 0.4 && moving.opacityLow < moving.opacityHigh && moving.opacityHigh <= 1);
});

test("skeleton measures sit on the tokens", () => {
  assert.ok(SKELETON_METRICS.rows >= 3 && SKELETON_METRICS.rows <= 8);
  const scale = Object.values(space) as number[];
  for (const v of [SKELETON_METRICS.lineHeight, SKELETON_METRICS.lineGap, SKELETON_METRICS.rowPadding, SKELETON_METRICS.rowGap]) assert.ok(scale.includes(v), String(v));
  assert.ok(SKELETON_METRICS.firstLineRatio > SKELETON_METRICS.secondLineRatio && SKELETON_METRICS.firstLineRatio < 1);
});

// ---------------------------------------------------------------- empty

test("an empty list has words, and offers an action only when the screen gave one", () => {
  const plain = emptyContent("empty");
  assert.equal(plain.title, STATE_TEXT.emptyTitle);
  assert.equal(plain.message, STATE_TEXT.emptyMessage);
  assert.equal(plain.actionLabel, null);
  assert.equal(plain.action, null);
  const own = emptyContent("empty", { title: " لا توجد منتجات ", message: "أضف أول منتج لتبدأ.", actionLabel: " إضافة منتج " });
  assert.deepEqual(own, { title: "لا توجد منتجات", message: "أضف أول منتج لتبدأ.", actionLabel: "إضافة منتج", action: "create" });
  assert.equal(emptyContent("empty", { actionLabel: "   " }).action, null);
});

test("an empty search or filter ALWAYS offers to clear it, whatever the screen said", () => {
  const f = emptyContent("emptyFiltered");
  assert.equal(f.action, "clearFilter");
  assert.equal(f.actionLabel, STATE_TEXT.clearFilter);
  const g = emptyContent("emptyFiltered", { actionLabel: "إضافة منتج", title: "لا منتجات بهذا الاسم" });
  assert.equal(g.action, "clearFilter");
  assert.equal(g.actionLabel, STATE_TEXT.clearFilter);
  assert.equal(g.title, "لا منتجات بهذا الاسم");
});

// ---------------------------------------------------------------- error

test("a failed read has fixed words that say nothing was changed, and a retry button", () => {
  const e = errorContent("read");
  assert.ok(e !== undefined);
  assert.equal(e.heading, `${STATUS_WORDS.danger}: ${STATE_TEXT.errorTitle}`);
  assert.equal(e.message, STATE_TEXT.errorReadMessage);
  assert.equal(e.retryLabel, STATE_TEXT.retry);
  assert.match(STATE_TEXT.errorReadMessage, /لم يتغيّر/);
});

test("a failed WRITE must say what happened to the data, otherwise it is not shown", () => {
  assert.equal(errorContent("write"), undefined);
  assert.equal(errorContent("write", { title: "تعذّر الحفظ" }), undefined);
  assert.equal(errorContent("write", { message: "   " }), undefined);
  const e = errorContent("write", { title: "تعذّر حفظ الفاتورة", message: "لم يُحفظ شيء ولم يُخصم أي مخزون." });
  assert.ok(e !== undefined);
  assert.equal(e.heading, "خطأ: تعذّر حفظ الفاتورة");
  assert.equal(e.message, "لم يُحفظ شيء ولم يُخصم أي مخزون.");
});

test("an error always begins with the status word, so it is not color alone", () => {
  for (const kind of ["read", "write"] as const) {
    const e = errorContent(kind, { title: "أي عنوان", message: "أي رسالة" });
    assert.ok(e?.heading.startsWith(`${STATUS_WORDS.danger}:`), kind);
  }
});

// ---------------------------------------------------------------- success

test("a success says what was done and begins with the status word", () => {
  assert.equal(successContent({ title: "حفظ الفاتورة" })?.heading, "تم: حفظ الفاتورة");
  assert.equal(successContent({ title: "تم حفظ الفاتورة" })?.heading, "تم حفظ الفاتورة");
  assert.equal(successContent({ title: "تم: حفظ الفاتورة" })?.heading, "تم: حفظ الفاتورة");
  assert.equal(successContent({ title: "تمّ" })?.heading, "تم: تمّ");
  assert.deepEqual(successContent({ title: "تم الاستلام", message: " رقم الاستلام 12 ", nextLabel: " استلام جديد " }), { heading: "تم الاستلام", message: "رقم الاستلام 12", nextLabel: "استلام جديد" });
  assert.deepEqual(successContent({ title: "تم الحفظ" }), { heading: "تم الحفظ", message: null, nextLabel: null });
});

test("a success without words that say what was done is not shown", () => {
  assert.equal(successContent({ title: "" }), undefined);
  assert.equal(successContent({ title: "   " }), undefined);
});

test("a small success is a notification, a success that ends a task is a screen", () => {
  assert.equal(successSurface(false), "notification");
  assert.equal(successSurface(true), "screen");
});

// ---------------------------------------------------------------- colors and measures in the four modes

test("text of every state is readable (4.5:1) on its own background in all four modes", () => {
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    for (const kind of ["loading", "empty", "error", "success"] as const) {
      const s = stateColors(kind, c);
      assert.ok(contrastRatio(s.title, s.background) >= 4.5, `${mode} ${kind} title`);
      assert.ok(contrastRatio(s.message, s.background) >= 4.5, `${mode} ${kind} message`);
    }
  }
});

test("the panel of every state stands out from the canvas, and its spinner or bar is visible (3:1)", () => {
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    for (const kind of ["loading", "empty", "error", "success"] as const) {
      const s = stateColors(kind, c);
      assert.ok(contrastRatio(s.border, c.background) >= 1.2 || contrastRatio(s.background, c.background) >= 1.05, `${mode} ${kind} panel`);
      assert.ok(contrastRatio(s.indicator, s.background) >= 3, `${mode} ${kind} indicator`);
    }
  }
});

test("an error and a success are told apart by tint and by words, and from a plain panel", () => {
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    const e = stateColors("error", c);
    const s = stateColors("success", c);
    const p = stateColors("empty", c);
    assert.notEqual(e.background, s.background, mode);
    assert.notEqual(e.background, p.background, mode);
    assert.notEqual(s.background, p.background, mode);
  }
  assert.notEqual(STATUS_WORDS.danger, STATUS_WORDS.success);
});

test("skeleton blocks are visible on the canvas and on cards in all four modes", () => {
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    assert.ok(contrastRatio(skeletonColor(c), c.background) >= 1.2, `${mode} canvas`);
    assert.ok(contrastRatio(skeletonColor(c), c.surface) >= 1.2, `${mode} card`);
  }
});

test("state measures sit on the tokens", () => {
  const scale = Object.values(space) as number[];
  assert.ok(scale.includes(STATE_METRICS.padding) && scale.includes(STATE_METRICS.gap) && scale.includes(STATE_METRICS.accentWidth));
  assert.equal(STATE_METRICS.maxWidth, layout.formMaxWidth);
  assert.ok(STATE_METRICS.panelMinHeight >= layout.touchTarget * 2);
});

test("all fixed words are Arabic text with no empty entry", () => {
  for (const [k, v] of Object.entries(STATE_TEXT)) {
    assert.ok(v.trim() !== "", k);
    assert.match(v, /[\u0600-\u06FF]/, k);
  }
});
