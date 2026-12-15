import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DASHBOARD_TEXT, DASHBOARD_TILES, dashboardColumns } from "../src/index.ts";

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

test("dashboard chart and alerts remain reserved for task 4.28", () => {
  const screen = read("apps/mobile/src/DashboardScreen.tsx");
  assert.match(screen, /DASHBOARD_PANELS/);
  assert.match(screen, /dashboard\.panel/);
});
