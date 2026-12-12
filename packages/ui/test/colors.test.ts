import { test } from "node:test";
import assert from "node:assert/strict";
import {
  THEME_MODES, DEFAULT_THEME_MODE, palettes, getColors, isThemeMode, isHexColor, contrastRatio,
  type ColorTokens, type ThemeMode,
} from "../src/index.ts";

const modes: readonly ThemeMode[] = THEME_MODES;
const entries = (t: ColorTokens): [string, string][] =>
  Object.entries(t).flatMap(([k, v]) => (Array.isArray(v) ? v.map((c, i): [string, string] => [`${k}[${i}]`, c]) : [[k, v as string]]));

test("four modes, White is the default", () => {
  assert.deepEqual([...THEME_MODES].sort(), ["black", "day", "night", "white"]);
  assert.equal(DEFAULT_THEME_MODE, "white");
  assert.equal(getColors(undefined), palettes.white);
  assert.equal(getColors("purple"), palettes.white);
  assert.equal(getColors("night"), palettes.night);
  assert.equal(isThemeMode("black"), true);
  assert.equal(isThemeMode("Black"), false);
});

test("every mode has exactly the same tokens", () => {
  const keys = Object.keys(palettes.white).sort();
  for (const m of modes) assert.deepEqual(Object.keys(palettes[m]).sort(), keys, m);
  for (const m of modes) assert.equal(palettes[m].chart.length, 6, m);
});

test("every value is a hex color; only scrim has an alpha part", () => {
  for (const m of modes) {
    for (const [name, value] of entries(palettes[m])) {
      assert.ok(isHexColor(value), `${m}.${name} = ${value}`);
      if (!name.startsWith("scrim")) assert.equal(value.length, 7, `${m}.${name}`);
      else assert.equal(value.length, 9, `${m}.${name}`);
    }
  }
});

test("palettes cannot be changed at runtime", () => {
  for (const m of modes) {
    assert.ok(Object.isFrozen(palettes[m]), m);
    assert.ok(Object.isFrozen(palettes[m].chart), m);
  }
  assert.throws(() => { (palettes.white as { text: string }).text = "#000000"; }, TypeError);
});

test("modes really differ: dark modes are dark, light modes are light", () => {
  const l = (m: ThemeMode) => contrastRatio(palettes[m].background, "#000000");
  assert.equal(palettes.white.background, "#FFFFFF");
  assert.equal(palettes.black.background, "#000000");
  assert.ok(l("white") > l("day") && l("day") > 10);
  assert.ok(l("night") < 3 && l("black") < l("night"));
  assert.notEqual(palettes.day.background, palettes.white.background);
});

test("contrast of the known extremes", () => {
  assert.ok(Math.abs(contrastRatio("#000000", "#FFFFFF") - 21) < 0.001);
  assert.ok(Math.abs(contrastRatio("#FFFFFF", "#FFFFFF") - 1) < 0.001);
  assert.equal(contrastRatio("#123456", "#FEDCBA"), contrastRatio("#FEDCBA", "#123456"));
  assert.throws(() => contrastRatio("red", "#FFFFFF"));
});

// WCAG AA: 4.5 for text, 3 for large text and interface parts.
for (const m of modes) {
  test(`${m}: text is readable on every canvas and card (AA 4.5)`, () => {
    const c = palettes[m];
    for (const bg of [c.background, c.backgroundAlt, c.surface, c.surfaceMuted]) {
      for (const fg of [c.text, c.textMuted]) {
        const r = contrastRatio(fg, bg);
        assert.ok(r >= 4.5, `${m}: ${fg} on ${bg} = ${r.toFixed(2)}`);
      }
    }
  });

  test(`${m}: text on solid colors and on soft tints (AA 4.5)`, () => {
    const c = palettes[m];
    for (const solid of [c.primary, c.primaryPressed, c.accent, c.success, c.warning, c.danger]) {
      const r = contrastRatio(c.onSolid, solid);
      assert.ok(r >= 4.5, `${m}: onSolid on ${solid} = ${r.toFixed(2)}`);
    }
    const pairs: [string, string][] = [
      [c.onPrimarySoft, c.primarySoft], [c.onAccentSoft, c.accentSoft], [c.onSuccessSoft, c.successSoft],
      [c.onWarningSoft, c.warningSoft], [c.onDangerSoft, c.dangerSoft],
    ];
    for (const [fg, bg] of pairs) {
      const r = contrastRatio(fg, bg);
      assert.ok(r >= 4.5, `${m}: ${fg} on ${bg} = ${r.toFixed(2)}`);
    }
  });

  test(`${m}: interface parts are visible against the canvas and cards (3.0)`, () => {
    const c = palettes[m];
    for (const bg of [c.background, c.surface]) {
      for (const [name, fg] of [["primary", c.primary], ["accent", c.accent], ["focusRing", c.focusRing],
        ["borderStrong", c.borderStrong], ...c.chart.map((v, i): [string, string] => [`chart${i}`, v])] as [string, string][]) {
        const r = contrastRatio(fg, bg);
        assert.ok(r >= 3, `${m}: ${name} ${fg} on ${bg} = ${r.toFixed(2)}`);
      }
    }
  });

  test(`${m}: disabled text is dimmer than muted text but not invisible`, () => {
    const c = palettes[m];
    assert.ok(contrastRatio(c.textDisabled, c.surface) < contrastRatio(c.textMuted, c.surface));
    assert.ok(contrastRatio(c.textDisabled, c.surface) >= 2.5);
  });
}
