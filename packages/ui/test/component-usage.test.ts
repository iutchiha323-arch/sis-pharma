import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "central look of buttons and cards" (task 3.4). Textual scan, not a proof.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP = new Set(["node_modules", ".expo", "android", "build", "dist"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (SKIP.has(n)) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [".ts", ".tsx"].includes(extname(p)) ? [p] : [];
  });
}

const RULES: [string, RegExp][] = [
  ["radius written by hand (use radius.*)", /\bborderRadius\s*:\s*\d/],
  ["shadow written by hand (use elevationFor)", /\b(?:shadowOpacity|shadowRadius|shadowOffset|elevation)\s*:\s*[\d{]/],
  ["touch size written by hand (use layout.touchTarget)", /\b(?:minHeight|minWidth)\s*:\s*\d/],
];

test("no hand-written radius, shadow or touch size in the mobile app", () => {
  const bad: string[] = [];
  for (const f of files(join(root, "apps/mobile"))) {
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      for (const [why, re] of RULES) if (re.test(line)) bad.push(`${f.slice(root.length)}:${i + 1} ${why}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("Button and Card exist and take their look from @sis/ui", () => {
  const button = join(root, "apps/mobile/src/components/Button.tsx");
  const card = join(root, "apps/mobile/src/components/Card.tsx");
  assert.ok(existsSync(button) && existsSync(card));
  const b = readFileSync(button, "utf8");
  const c = readFileSync(card, "utf8");
  for (const name of ["buttonColors", "buttonMetrics"]) assert.match(b, new RegExp(`\\b${name}\\b`));
  for (const name of ["cardColors", "statusColors", "elevationFor", "CARD_METRICS"]) assert.match(c, new RegExp(`\\b${name}\\b`));
});

test("a button cannot be pressed while loading or disabled and says so to screen readers", () => {
  const b = readFileSync(join(root, "apps/mobile/src/components/Button.tsx"), "utf8");
  assert.match(b, /disabled=\{inactive\}/);
  assert.match(b, /accessibilityState=\{\{\s*disabled:\s*inactive,\s*busy:\s*loading\s*\}\}/);
  assert.match(b, /accessibilityRole="button"/);
  assert.match(b, /accessibilityLabel=\{label\}/);
});

test("the scan detects what it should", () => {
  const hit = (s: string) => RULES.some(([, re]) => re.test(s));
  for (const s of ["borderRadius: 12", "elevation: 3", "shadowOpacity: 0.1", "shadowOffset: { width: 0 }", "minHeight: 44"]) assert.ok(hit(s), s);
  for (const s of ["borderRadius: radius.md", "minHeight: layout.touchTarget", "...elevationFor(mode, \"low\", colors)", "borderRadius: metrics.borderRadius"]) assert.ok(!hit(s), s);
});
