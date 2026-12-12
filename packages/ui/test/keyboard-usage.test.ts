import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "fields, keyboard and scrolling" (task 3.8). Textual scan, not a proof: the decisions are tested in keyboard.test.ts,
// and how the screens behave with a real keyboard is checked on a device. It keeps the screens from drifting away from the rules.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP = new Set(["node_modules", ".expo", "android", "build", "dist"]);
const read = (path: string) => readFileSync(join(root, path), "utf8");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (SKIP.has(n)) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [".ts", ".tsx"].includes(extname(p)) ? [p] : [];
  });
}
const mobile = files(join(root, "apps/mobile"));

test("a screen with text fields scrolls through FormScroll, never a bare ScrollView", () => {
  const withFields = mobile.filter((f) => /<TextField\b/.test(readFileSync(f, "utf8")));
  assert.ok(withFields.length >= 2, "the sign-in and setup screens use TextField");
  for (const f of withFields) assert.doesNotMatch(readFileSync(f, "utf8"), /<ScrollView\b/, f.slice(root.length));
  assert.match(read("apps/mobile/src/auth/AuthLayout.tsx"), /<FormScroll\b/);
  assert.doesNotMatch(read("apps/mobile/src/auth/AuthLayout.tsx"), /<ScrollView\b/);
});

test("FormScroll keeps taps working with the keyboard open, closes it on drag, and uses the decisions of @sis/ui", () => {
  const f = read("apps/mobile/src/components/FormScroll.tsx");
  assert.match(f, /keyboardShouldPersistTaps="handled"/);
  assert.match(f, /keyboardDismissMode="on-drag"/);
  for (const name of ["scrollDeltaToReveal", "keyboardOverlap", "nextScrollOffset", "KEYBOARD_RULES"]) assert.match(f, new RegExp(`\\b${name}\\b`));
  assert.match(f, /keyboardDidShow/);
  assert.match(f, /keyboardDidHide/);
  assert.match(f, /\.remove\(\)/, "the keyboard listeners are removed");
  assert.match(f, /collapsable=\{false\}/, "a measured view must not be flattened away on Android");
});

test("TextField asks to be revealed, takes its keyboard and cleaning from @sis/ui, and keeps its password rules", () => {
  const t = read("apps/mobile/src/components/TextField.tsx");
  for (const name of ["fieldInputProfile", "sanitizeFieldText", "submitBehaviorFor", "useFieldReveal"]) assert.match(t, new RegExp(`\\b${name}\\b`));
  assert.match(t, /scroller\?\.reveal\(frameRef\)/);
  assert.match(t, /scroller\?\.release\(frameRef\)/);
  assert.match(t, /collapsable=\{false\}/);
  assert.match(t, /secureTextEntry=\{secure && !shown\}/);
  assert.match(t, /autoCorrect=\{false\}/);
  assert.match(t, /autoCapitalize="none"/);
  assert.match(t, /spellCheck=\{false\}/);
});

test("every scrolling screen ends with the navigation-bar clearance from the layout tokens", () => {
  for (const f of ["apps/mobile/src/auth/AuthLayout.tsx", "apps/mobile/src/SignedInScreen.tsx"]) {
    assert.match(read(f), /paddingBottom:\s*layout\.scrollBottomClearance/, f);
  }
});

test("nothing typed is logged by the new files", () => {
  for (const f of ["apps/mobile/src/components/FormScroll.tsx", "apps/mobile/src/components/TextField.tsx", "packages/ui/src/keyboard.ts"]) {
    assert.doesNotMatch(read(f), /\bconsole\./, f);
  }
});
