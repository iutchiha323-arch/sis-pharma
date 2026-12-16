import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NAV_ITEMS, NAV_METRICS, layout, navBackTarget, navKindFor } from "../src/index.ts";

test("bottom bar on phones, small tablets and unknown widths, sidebar from 900", () => {
  for (const w of [0, 360, 599, 600, 899, Number.NaN]) assert.equal(navKindFor(w), "bottom");
  for (const w of [900, 1280]) assert.equal(navKindFor(w), "rail");
});

test("the sidebar is wide enough for a branded menu and the workspace fits the desktop dashboard", () => {
  assert.equal(NAV_METRICS.railMinWidth, 900);
  assert.ok(NAV_METRICS.railWidth >= 200);
  assert.ok(layout.maxContentWidth >= 1200);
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
