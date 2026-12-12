import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "the mode is switchable" (task 3.3). Textual scan, not a proof.
// A screen that fixes its palette once at load time can never change with the mode, so only theme.tsx may call getColors.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP = new Set(["node_modules", ".expo", "android", "build", "dist"]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (SKIP.has(n)) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [".ts", ".tsx"].includes(extname(p)) ? [p] : [];
  });
}

const GET_COLORS = /\bgetColors\s*\(/;
const MODULE_LEVEL_COLORS = /^(?:export\s+)?const\s+colors\s*=/m;

test("only apps/mobile/src/theme.tsx calls getColors; screens read colors from useTheme", () => {
  const users = files(join(root, "apps/mobile")).filter((f) => GET_COLORS.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length));
  assert.deepEqual(users, ["apps/mobile/src/theme.tsx"]);
});

test("no screen keeps a module-level `colors` constant", () => {
  const bad = files(join(root, "apps/mobile")).filter((f) => MODULE_LEVEL_COLORS.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length));
  assert.deepEqual(bad, []);
});

test("the app is wrapped in the theme provider and the first screens (3.5) show the switcher", () => {
  const app = readFileSync(join(root, "apps/mobile/App.tsx"), "utf8");
  assert.match(app, /<ThemeProvider>/);
  const frame = readFileSync(join(root, "apps/mobile/src/auth/AuthLayout.tsx"), "utf8");
  assert.match(frame, /<ThemeSwitcher\s*\/>/);
});

test("the scan detects what it should", () => {
  assert.ok(GET_COLORS.test("const c = getColors(mode);") && MODULE_LEVEL_COLORS.test("import x;\nconst colors = getColors(a);"));
  assert.ok(!MODULE_LEVEL_COLORS.test("  const { colors } = useTheme();") && !GET_COLORS.test("const colors = useTheme().colors;"));
});
