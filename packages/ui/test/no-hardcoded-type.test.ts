import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "central type and direction" in app code. Textual scan, not a proof.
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

const RULES: [string, RegExp][] = [
  ["font size written by hand", /\bfontSize\s*:\s*\d/],
  ["font family written by hand", /\bfontFamily\s*:\s*["'`]/],
  ["fontWeight (use a family per weight)", /\bfontWeight\s*:/],
  ["letterSpacing (breaks Arabic joining)", /\bletterSpacing\s*:/],
  ["direction written by hand", /\bwritingDirection\s*:\s*["'`]/],
  ["physical side (use start/end)", /\b(?:margin|padding|border)(?:Left|Right)\w*\s*:/],
  ["physical position (use start/end)", /\b(?:left|right)\s*:\s*[\d-]/],
  ["physical alignment (use start/end)", /\btextAlign\s*:\s*["'](?:left|right)["']/],
];

test("no hand-written type or physical direction in the mobile app", () => {
  const bad: string[] = [];
  for (const f of files(join(root, "apps/mobile"))) {
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      for (const [why, re] of RULES) if (re.test(line)) bad.push(`${f.slice(root.length)}:${i + 1} ${why}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("the scan detects what it should and leaves tokens alone", () => {
  const hit = (s: string) => RULES.some(([, re]) => re.test(s));
  for (const s of ["fontSize: 16", 'fontFamily: "Cairo"', 'fontWeight: "700"', "letterSpacing: 1", 'writingDirection: "rtl"',
    "marginLeft: 8", "paddingRight: 4", "borderLeftWidth: 1", "left: 0", 'textAlign: "right"']) assert.ok(hit(s), s);
  for (const s of ["...textStyles.body", "writingDirection: writingDirectionFor(l)", "paddingStart: space[2]", 'textAlign: "center"', "marginEnd: 4"]) {
    assert.ok(!hit(s), s);
  }
});
