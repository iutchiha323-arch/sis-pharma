import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NAV_ITEMS, NAV_METRICS, layout, navBackTarget, navKindFor } from "../src/index.ts";

test("bottom bar on phones and unknown widths, rail from 600", () => {
  for (const w of [0, 360, 599, Number.NaN]) assert.equal(navKindFor(w), "bottom");
  for (const w of [600, 1280]) assert.equal(navKindFor(w), "rail");
});

test("items have unique ids and words, and are big enough to tap", () => {
  assert.equal(new Set(NAV_ITEMS.map((i) => i.id)).size, NAV_ITEMS.length);
  for (const i of NAV_ITEMS) assert.ok(i.label.trim() !== "");
  assert.ok(NAV_METRICS.itemMinHeight >= layout.touchTarget);
});

test("back returns home, and leaves home to the system", () => {
  assert.equal(navBackTarget("settings"), "home");
  assert.equal(navBackTarget("home"), null);
});

test("the screen uses the shell and every listed section has content", () => {
  const s = readFileSync(new URL("../../../apps/mobile/src/SignedInScreen.tsx", import.meta.url), "utf8");
  assert.match(s, /<NavShell /);
  for (const i of NAV_ITEMS) assert.ok(s.includes(`section === "${i.id}"`), i.id);
});
