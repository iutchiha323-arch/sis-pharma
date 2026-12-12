import { test } from "node:test";
import assert from "node:assert/strict";
import { space, layout } from "../src/index.ts";

test("spacing is one 4-point scale, strictly increasing", () => {
  const values = Object.entries(space).sort(([a], [b]) => Number(a) - Number(b)).map(([, v]) => v);
  assert.equal(values[0], 0);
  for (const v of values) assert.equal(v % 4, 0);
  for (let i = 1; i < values.length; i++) assert.ok((values[i] ?? 0) > (values[i - 1] ?? 0));
  assert.equal(space[1], 4);
});

test("layout measures come from the scale and respect touch size", () => {
  const scale = new Set<number>(Object.values(space));
  for (const k of ["screenPadding", "screenPaddingWide", "sectionGap", "itemGap", "cardPadding", "touchTarget"] as const) {
    assert.ok(scale.has(layout[k]), k);
  }
  assert.ok(layout.touchTarget >= 48);
  assert.ok(layout.screenPaddingWide > layout.screenPadding);
  assert.ok(layout.sectionGap >= layout.itemGap);
});

test("scale and layout cannot be changed at runtime", () => {
  assert.ok(Object.isFrozen(space) && Object.isFrozen(layout));
  assert.throws(() => { (space as { 4: number })[4] = 5; }, TypeError);
});
