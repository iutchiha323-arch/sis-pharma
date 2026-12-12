import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "central tokens": app code must not write a color. Textual scan (not a proof): it catches hex values,
// rgb()/hsl() calls and the common named colors in quotes. Only packages/ui/src/colors.ts may hold colors.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP = new Set(["node_modules", ".expo", "android", "build", "dist"]);
const EXT = new Set([".ts", ".tsx", ".js", ".jsx"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (SKIP.has(n)) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : EXT.has(extname(p)) ? [p] : [];
  });
}

const HEX = /#[0-9a-fA-F]{3,8}\b/;
const FUNC = /\b(?:rgb|rgba|hsl|hsla)\s*\(/;
const NAMED = /["'`](?:white|black|red|green|blue|gray|grey|orange|yellow|purple|teal|navy|transparent)["'`]/i;

test("no color literal in the mobile app", () => {
  const bad: string[] = [];
  for (const f of files(join(root, "apps/mobile"))) {
    const text = readFileSync(f, "utf8");
    text.split("\n").forEach((line, i) => {
      if (HEX.test(line) || FUNC.test(line) || NAMED.test(line)) bad.push(`${f.slice(root.length)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("in @sis/ui only colors.ts holds colors", () => {
  const bad: string[] = [];
  for (const f of files(join(root, "packages/ui/src"))) {
    if (f.endsWith("colors.ts")) continue;
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      if (HEX.test(line.replace(/#RRGGBB(AA)?/g, "")) || FUNC.test(line)) bad.push(`${f.slice(root.length)}:${i + 1}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("the scan itself detects what it should", () => {
  assert.ok(HEX.test('color: "#0b1f44"') && HEX.test("#FFF") && FUNC.test("rgba(0,0,0,.5)") && NAMED.test('"white"'));
  assert.ok(!NAMED.test("whiteSpace") && !HEX.test("const x = 5"));
});
