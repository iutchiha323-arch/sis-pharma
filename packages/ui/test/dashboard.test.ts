import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DASHBOARD_TEXT, DASHBOARD_TILES, dashboardBarHeight, dashboardColumns, dashboardDayLabel } from "../src/index.ts";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

test("dashboard tiles per row follow the available width", () => {
  assert.equal(dashboardColumns(0), 1);
  assert.equal(dashboardColumns(Number.NaN), 1);
  assert.equal(dashboardColumns(360), 2);
  assert.equal(dashboardColumns(800), 4);
});

test("dashboard keeps four unique, real-data tiles without fabricated zeroes", () => {
  assert.equal(new Set(DASHBOARD_TILES.map((tile) => tile.id)).size, 4);
  assert.deepEqual(DASHBOARD_TILES.map((tile) => tile.id), ["salesToday", "purchasesToday", "lowStock", "expiring"]);
  assert.doesNotMatch(DASHBOARD_TEXT.unavailable, /\d/);
});

test("mobile dashboard reads through the scoped core service and receives storage", () => {
  const screen = read("apps/mobile/src/DashboardScreen.tsx");
  const signedIn = read("apps/mobile/src/SignedInScreen.tsx");
  assert.match(screen, /getCurrentSession\(storage\)/);
  assert.match(screen, /getDashboardNumbers\(storage/);
  assert.match(screen, /from "@sis\/core"/);
  assert.match(screen, /from "@sis\/db"/);
  assert.doesNotMatch(screen, /storage\.(?:transaction|insert|update|remove)\s*\(/);
  assert.match(signedIn, /<DashboardScreen displayName=\{displayName\} storage=\{storage\} \/>/);
});

test("dashboard chart and alerts use the separate read-only activity service", () => {
  const screen = read("apps/mobile/src/DashboardScreen.tsx");
  const core = read("packages/core/src/dashboard-activity.ts");
  assert.match(screen, /getDashboardActivity\(storage/);
  assert.match(screen, /dashboardBarHeight/);
  assert.match(screen, /dashboardDayLabel/);
  assert.match(screen, /renderSalesChart/);
  assert.match(screen, /renderAlerts/);
  assert.doesNotMatch(screen, /dashboard\.panel/);
  assert.doesNotMatch(screen, /storage\.(?:transaction|insert|update|remove)\s*\(/);
  assert.match(core, /reader\.can\("sales\.view"\)/);
  assert.match(core, /reader\.can\("inventory\.view"\)/);
  assert.match(core, /reader\.can\("products\.view"\)/);
  assert.match(core, /DASHBOARD_CHART_DAYS = 7/);
});

test("dashboard chart geometry handles zero and negative net amounts", () => {
  assert.equal(dashboardBarHeight(0, 0), 2);
  assert.equal(dashboardBarHeight(50, 100), 50);
  assert.equal(dashboardBarHeight(-100, 100), 100);
  assert.equal(dashboardBarHeight(1, 100), 6);
  assert.equal(dashboardBarHeight(Number.NaN, 100), 0);
});

test("dashboard day labels reject malformed dates and respect the selected language", () => {
  assert.equal(dashboardDayLabel("bad-date", "en"), DASHBOARD_TEXT.unavailable);
  assert.match(dashboardDayLabel("2026-12-15", "en"), /15/);
  assert.notEqual(dashboardDayLabel("2026-12-15", "ar"), "2026-12-15");
});
