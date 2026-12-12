import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BUTTON_SIZES, BUTTON_STATES, BUTTON_VARIANTS, CARD_METRICS, CARD_VARIANTS, ELEVATION_LEVELS, STATUS_KINDS, THEME_MODES,
  buttonColors, buttonMetrics, cardColors, contrastRatio, elevationFor, getColors, isDarkMode, layout, radius, space, statusColors, textStyles,
  type ButtonColors, type ColorTokens,
} from "../src/index.ts";

/** Every surface a button without a fill can sit on. */
const surfacesOf = (c: Readonly<ColorTokens>) => [c.background, c.backgroundAlt, c.surface, c.surfaceMuted];
const behind = (b: ButtonColors, c: Readonly<ColorTokens>) => (b.background === null ? surfacesOf(c) : [b.background]);

for (const mode of THEME_MODES) {
  const c = getColors(mode);

  test(`${mode}: button text is readable in every variant, normal and pressed (AA 4.5), also on every surface when there is no fill`, () => {
    for (const v of BUTTON_VARIANTS) for (const s of ["default", "pressed"] as const) {
      const b = buttonColors(v, s, c);
      for (const bg of behind(b, c)) assert.ok(contrastRatio(b.text, bg) >= 4.5, `${mode} ${v} ${s} ${contrastRatio(b.text, bg).toFixed(2)}`);
    }
  });

  test(`${mode}: a button with a border can be seen against the canvas (3.0)`, () => {
    for (const v of BUTTON_VARIANTS) for (const s of ["default", "pressed"] as const) {
      const b = buttonColors(v, s, c);
      if (b.border !== null) for (const bg of [c.background, c.surface]) assert.ok(contrastRatio(b.border, bg) >= 3, `${mode} ${v} ${s}`);
    }
  });

  test(`${mode}: filled buttons can be seen against the canvas and cards (3.0), except where a border does that`, () => {
    for (const v of ["primary", "danger"] as const) {
      const b = buttonColors(v, "default", c);
      assert.ok(b.background !== null);
      for (const bg of [c.background, c.surface]) assert.ok(contrastRatio(b.background, bg) >= 3, `${mode} ${v} ${contrastRatio(b.background, bg).toFixed(2)}`);
    }
  });

  test(`${mode}: pressed and disabled really look different from the normal state`, () => {
    for (const v of BUTTON_VARIANTS) {
      const normal = JSON.stringify(buttonColors(v, "default", c));
      assert.notEqual(JSON.stringify(buttonColors(v, "pressed", c)), normal, `${mode} ${v} pressed`);
      assert.notEqual(JSON.stringify(buttonColors(v, "disabled", c)), normal, `${mode} ${v} disabled`);
    }
  });

  test(`${mode}: disabled text is dimmer than normal text but not invisible (2.5)`, () => {
    for (const v of BUTTON_VARIANTS) {
      const d = buttonColors(v, "disabled", c);
      for (const bg of behind(d, c)) assert.ok(contrastRatio(d.text, bg) >= 2.5, `${mode} ${v} disabled ${contrastRatio(d.text, bg).toFixed(2)}`);
      const n = buttonColors(v, "default", c);
      assert.notEqual(d.text, n.text, `${mode} ${v}`);
    }
  });

  test(`${mode}: card text is readable on every card look (AA 4.5)`, () => {
    for (const v of CARD_VARIANTS) for (const pressed of [false, true]) {
      const k = cardColors(v, pressed, c);
      assert.ok(contrastRatio(k.text, k.background) >= 4.5, `${mode} ${v} ${pressed}`);
      assert.ok(contrastRatio(k.textMuted, k.background) >= 4.5, `${mode} ${v} ${pressed} muted`);
      assert.notEqual(k.border, k.background);
    }
  });

  test(`${mode}: status cards are readable and their bar is visible (text 4.5, bar 3.0)`, () => {
    for (const kind of STATUS_KINDS) {
      const s = statusColors(kind, c);
      assert.ok(contrastRatio(s.text, s.background) >= 4.5, `${mode} ${kind} text`);
      assert.ok(contrastRatio(s.accent, s.background) >= 3, `${mode} ${kind} bar ${contrastRatio(s.accent, s.background).toFixed(2)}`);
    }
    assert.equal(new Set(STATUS_KINDS.map((k) => statusColors(k, c).background)).size, 4, `${mode}: four different tints`);
  });
}

test("every button is at least the 48 touch target; the large one is taller; padding is on the 4-point scale", () => {
  const scale = new Set<number>(Object.values(space));
  for (const size of BUTTON_SIZES) {
    const m = buttonMetrics(size);
    assert.ok(m.minHeight >= layout.touchTarget, size);
    assert.ok(scale.has(m.paddingHorizontal) && scale.has(m.paddingVertical), size);
    assert.equal(m.borderRadius, radius.md);
    assert.ok(m.textRole in textStyles, size);
  }
  assert.equal(buttonMetrics("regular").minHeight, layout.touchTarget);
  assert.ok(buttonMetrics("large").minHeight > buttonMetrics("regular").minHeight);
});

test("states, variants and sizes are the expected lists", () => {
  assert.deepEqual([...BUTTON_VARIANTS], ["primary", "secondary", "danger", "ghost"]);
  assert.deepEqual([...BUTTON_STATES], ["default", "pressed", "disabled"]);
  assert.deepEqual([...BUTTON_SIZES], ["regular", "large"]);
  assert.deepEqual([...CARD_VARIANTS], ["default", "muted"]);
  assert.deepEqual([...STATUS_KINDS], ["info", "success", "warning", "danger"]);
});

test("card measures come from the scales", () => {
  assert.equal(CARD_METRICS.padding, layout.cardPadding);
  assert.equal(CARD_METRICS.borderRadius, radius.lg);
  assert.ok(CARD_METRICS.accentWidth > 0 && CARD_METRICS.accentWidth < CARD_METRICS.padding);
});

test("radius scale: ascending, small steps on the 4-point scale, pill is fully round", () => {
  const v = [radius.none, radius.sm, radius.md, radius.lg, radius.pill];
  assert.deepEqual([...v].sort((a, b) => a - b), v);
  for (const x of [radius.sm, radius.md, radius.lg]) assert.equal(x % 4, 0);
  assert.ok(radius.pill >= 999);
  assert.ok(Object.isFrozen(radius));
});

test("elevation: light modes lift in steps, dark modes never use a shadow", () => {
  assert.deepEqual([...ELEVATION_LEVELS], ["none", "low", "medium"]);
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    const [none, low, medium] = ELEVATION_LEVELS.map((l) => elevationFor(mode, l, c));
    assert.ok(none && low && medium);
    assert.equal(none.elevation, 0); assert.equal(none.shadowOpacity, 0);
    for (const e of [none, low, medium]) assert.equal(e.shadowColor, c.text, `${mode}: the shadow color is a palette color`);
    if (isDarkMode(mode)) {
      for (const e of [low, medium]) { assert.equal(e.elevation, 0, mode); assert.equal(e.shadowOpacity, 0, mode); assert.equal(e.shadowRadius, 0, mode); }
    } else {
      assert.ok(low.elevation > none.elevation && medium.elevation > low.elevation, mode);
      assert.ok(low.shadowOpacity > 0 && medium.shadowOpacity >= low.shadowOpacity && medium.shadowOpacity <= 0.2, mode);
      assert.ok(medium.shadowRadius > low.shadowRadius && medium.shadowOffset.height > low.shadowOffset.height, mode);
    }
    assert.ok(Object.isFrozen(low) && Object.isFrozen(low.shadowOffset));
  }
});
