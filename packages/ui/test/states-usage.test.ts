import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "loading, empty, error and success states" (task 3.10). Textual scan, not a proof: the decisions are tested in states.test.ts,
// and how the states look and behave is checked on a device. It keeps the screens from drifting away from the rules.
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

test("StateViews takes every decision from @sis/ui", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  for (const name of ["resolveScreenState", "loadingLook", "loadingHoldMs", "skeletonPlan", "skeletonColor", "stateColors", "emptyContent", "errorContent", "successContent", "STATE_METRICS", "STATE_TEXT", "withStatusWord"]) {
    assert.match(s, new RegExp(`\\b${name}\\b`), name);
  }
});

test("a failed load is shown as an error, never as an empty list", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.match(s, /view\.kind === "error"\) return <ErrorState kind="read"/);
  assert.match(s, /view\.kind === "content" \? children : <EmptyState/);
  // the gate decides only through resolveScreenState: it never compares the item count itself
  assert.doesNotMatch(s, /itemCount\s*(?:===|!==|<|>|<=|>=)\s*0/);
});

test("the loading timers are cleared, and an indicator that was shown is held", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.match(s, /clearTimeout\(first\)/);
  assert.match(s, /clearTimeout\(slow\)/);
  assert.match(s, /clearTimeout\(timer\)/);
  assert.match(s, /loadingHoldMs\(Date\.now\(\) - shownAt\.current\)/);
  assert.match(s, /if \(view\.kind === "loading" \|\| holding\) return <LoadingState/);
});

test("the skeleton honours reduced motion, stops its loop, and is hidden from screen readers", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.match(s, /isReduceMotionEnabled\(\)/);
  assert.match(s, /reduceMotionChanged/);
  assert.match(s, /skeletonPlan\(reduceMotion\)/);
  assert.match(s, /loop\.stop\(\)/);
  assert.match(s, /importantForAccessibility="no-hide-descendants"/);
  assert.match(s, /accessibilityRole="progressbar"/);
});

test("an error is announced at once, a success politely, and neither can be shown without its words", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.match(s, /accessibilityLiveRegion="assertive"/);
  assert.match(s, /if \(content === undefined\) return null; \/\/ an error that cannot say/);
  assert.match(s, /if \(content === undefined\) return null; \/\/ a success that does not say/);
});

test("the retry button of an error shows a spinner and blocks a second press while it runs", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.match(s, /loading=\{retrying\}/);
});

test("no dead button: an action is drawn only when its handler exists", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.match(s, /content\.actionLabel !== null && onAction !== undefined/);
  assert.match(s, /content\.nextLabel !== null && onNext !== undefined/);
  assert.match(s, /onRetry === undefined \? null/);
});

test("a state never shows the text of an exception: it takes fixed words only", () => {
  const s = read("apps/mobile/src/components/StateViews.tsx");
  assert.doesNotMatch(s, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(s, /\bunknown\b/);
  assert.doesNotMatch(s, /\bError\b(?!State)/);
});

test("the try-out card is temporary, says so, changes no data, and is used only by the temporary screen", () => {
  const p = read("apps/mobile/src/StatesPreview.tsx");
  assert.match(p, /مؤقت/);
  assert.doesNotMatch(p, /@sis\/db|@sis\/core|storage|fetch\(/);
  const users = mobile.filter((f) => /\bStatesPreview\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length)).sort();
  assert.deepEqual(users, ["apps/mobile/src/SignedInScreen.tsx", "apps/mobile/src/StatesPreview.tsx"]);
});

test("the try-out card invents no medicine data: its list is placeholder words", () => {
  const p = read("apps/mobile/src/StatesPreview.tsx");
  assert.match(p, /عنصر تجريبي/);
  assert.doesNotMatch(p, /باراسيتامول|أموكسيسيلين|ملغ|mg\b/i);
});

test("nothing is logged by the new files", () => {
  for (const f of ["apps/mobile/src/components/StateViews.tsx", "apps/mobile/src/StatesPreview.tsx", "packages/ui/src/states.ts"]) {
    assert.doesNotMatch(read(f), /\bconsole\./, f);
  }
});
