import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DASHBOARD_TEXT, DASHBOARD_TILES, dashboardColumns } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../${p}`, import.meta.url), "utf8");

test("tiles per row follow the width", () => {
  assert.equal(dashboardColumns(0), 1);
  assert.equal(dashboardColumns(Number.NaN), 1);
  assert.equal(dashboardColumns(360), 2);
  assert.equal(dashboardColumns(800), 4);
});

test("no invented figures and no data access", () => {
  assert.doesNotMatch(DASHBOARD_TEXT.unavailable, /\d/);
  assert.equal(new Set(DASHBOARD_TILES.map((t) => t.id)).size, DASHBOARD_TILES.length);
  assert.doesNotMatch(read("apps/mobile/src/DashboardScreen.tsx"), /@sis\/db|@sis\/core|\bstorage\b|fetch\(/);
});

test("home shows the dashboard", () => {
  assert.match(read("apps/mobile/src/SignedInScreen.tsx"), /<DashboardScreen /);
});
