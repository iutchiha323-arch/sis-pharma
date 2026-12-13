import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FOCUS_RING_METRICS, THEME_MODES, contrastRatio, createModalityTracker, focusRingStyle, modalityAfterKey, palettes, ringVisible,
} from "../src/index.ts";

test("a key moves the input mode to keyboard; a lone modifier or a shortcut does not", () => {
  for (const key of ["Tab", "ArrowDown", "Enter", " ", "a", "ء", "Escape", "Home"]) assert.equal(modalityAfterKey("unknown", key), "keyboard", key);
  for (const key of ["Shift", "Control", "Alt", "AltGraph", "Meta", "CapsLock", "Dead", "Unidentified"]) {
    assert.equal(modalityAfterKey("pointer", key), "pointer", key);
    assert.equal(modalityAfterKey("unknown", key), "unknown", key);
  }
  assert.equal(modalityAfterKey("pointer", "c", { ctrl: true }), "pointer");
  assert.equal(modalityAfterKey("pointer", "Tab", { alt: true }), "pointer");
  assert.equal(modalityAfterKey("pointer", "r", { meta: true }), "pointer");
  assert.equal(modalityAfterKey("pointer", "Tab", { ctrl: false, alt: false, meta: false }), "keyboard");
});

test("Shift+Tab (going back) is the keyboard", () => {
  assert.equal(modalityAfterKey("pointer", "Tab"), "keyboard");
});

test("a bad key leaves the mode as it was", () => {
  for (const bad of [undefined, null, 42, {}, "", []]) {
    assert.equal(modalityAfterKey("keyboard", bad), "keyboard");
    assert.equal(modalityAfterKey("pointer", bad), "pointer");
    assert.equal(modalityAfterKey("unknown", bad), "unknown");
  }
});

test("the ring shows only for a focused control that was reached by keyboard", () => {
  assert.equal(ringVisible(true, "keyboard"), true);
  assert.equal(ringVisible(true, "pointer"), false);
  assert.equal(ringVisible(true, "unknown"), false);
  assert.equal(ringVisible(false, "keyboard"), false);
  assert.equal(ringVisible(false, "pointer"), false);
});

test("the tracker follows the last device used: Tab, then a click, then Tab again", () => {
  const t = createModalityTracker();
  assert.equal(t.current(), "unknown");
  t.keyDown("Shift");
  assert.equal(t.current(), "unknown");
  t.keyDown("Tab");
  assert.equal(t.current(), "keyboard");
  t.pointer();
  assert.equal(t.current(), "pointer");
  t.keyDown("c", { ctrl: true });
  assert.equal(t.current(), "pointer");
  t.keyDown("Tab", { ctrl: false });
  assert.equal(t.current(), "keyboard");
});

test("two trackers do not share state", () => {
  const a = createModalityTracker();
  const b = createModalityTracker();
  a.keyDown("Tab");
  assert.equal(b.current(), "unknown");
});

test("no ring means null, and a ring is an outside outline in the palette's focus color, in all four modes", () => {
  for (const mode of THEME_MODES) {
    const c = palettes[mode];
    assert.equal(focusRingStyle(c, false), null, mode);
    const ring = focusRingStyle(c, true)!;
    assert.equal(ring.outlineColor, c.focusRing, mode);
    assert.equal(ring.outlineStyle, "solid");
    assert.equal(ring.outlineWidth, FOCUS_RING_METRICS.width);
    assert.equal(ring.outlineOffset, FOCUS_RING_METRICS.offset);
    assert.ok(Object.isFrozen(ring));
  }
});

test("the ring is at least 2 thick, sits outside the control, and is seen against the canvas and cards (3:1) in every mode", () => {
  assert.ok(FOCUS_RING_METRICS.width >= 2);
  assert.ok(FOCUS_RING_METRICS.offset >= 1, "an outline with no gap would touch the control's own border");
  for (const mode of THEME_MODES) {
    const c = palettes[mode];
    for (const bg of [c.background, c.surface, c.surfaceMuted]) {
      const r = contrastRatio(c.focusRing, bg);
      assert.ok(r >= 3, `${mode}: focus ring on ${bg} = ${r.toFixed(2)}`);
    }
  }
});

test("the metrics cannot be changed", () => {
  assert.ok(Object.isFrozen(FOCUS_RING_METRICS));
});
