import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "permission-denied, offline and sync states" (task 3.11). Textual scan, not a proof: the decisions are tested in connectivity.test.ts,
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
const VIEWS = "apps/mobile/src/components/ConnectionViews.tsx";
const PREVIEW = "apps/mobile/src/ConnectionPreview.tsx";

test("ConnectionViews takes every decision from @sis/ui", () => {
  const s = read(VIEWS);
  for (const name of ["connectionStatus", "deniedContent", "offlineBlockedContent", "hiddenValue"]) assert.match(s, new RegExp(`\\b${name}\\b`), name);
});

test("the views never read the clock, the network, the permissions or the database: the screen passes in what it knows", () => {
  const s = read(VIEWS);
  assert.doesNotMatch(s, /Date\.now\(|new Date\(|fetch\(|XMLHttpRequest|navigator\.onLine/);
  assert.doesNotMatch(s, /@sis\/db|@sis\/core|\bstorage\b|PERMISSIONS|hasPermission/);
});

test("no dead button: an action is drawn only when its handler exists", () => {
  const s = read(VIEWS);
  assert.match(s, /view\.actionLabel !== null && handler !== undefined/);
  assert.match(s, /content\.backLabel !== null && onBack !== undefined/);
  assert.match(s, /onRetry === undefined \? null/);
});

test("a refusal has no retry, and a value hidden by permission is drawn only through hiddenValue()", () => {
  const s = read(VIEWS);
  const denied = s.slice(s.indexOf("export function AccessDeniedState"), s.indexOf("// ---------------------------------------------------------------- a value hidden"));
  assert.doesNotMatch(denied, /onRetry|retryLabel/);
  assert.match(s, /const hidden = hiddenValue\(\);/);
  assert.match(s, /accessibilityLabel=\{hidden\.accessibilityLabel\}/);
});

test("a change of state is announced: assertive for a refusal, polite or assertive by the decision for the connection", () => {
  const s = read(VIEWS);
  assert.match(s, /accessibilityLiveRegion="assertive"/);
  assert.match(s, /accessibilityLiveRegion=\{view\.live\}/);
  assert.match(s, /accessibilityLiveRegion="polite"/);
});

test("the views show fixed words only, log nothing and never show an exception text", () => {
  for (const f of [VIEWS, PREVIEW, "packages/ui/src/connectivity.ts"]) {
    const s = read(f);
    assert.doesNotMatch(s, /\bconsole\./, f);
    assert.doesNotMatch(s, /\b(?:error|err|e)\.message\b/, f);
  }
});

test("@sis/ui decides without the clock or chance: time is passed in", () => {
  assert.doesNotMatch(read("packages/ui/src/connectivity.ts"), /Date\.now\(|new Date\(|Math\.random\(/);
});

test("until the server exists the real default is 'sync is not set up', never a success", () => {
  const ui = read("packages/ui/src/connectivity.ts");
  assert.match(ui, /export const NO_SYNC[^\n]*notConfigured/);
  assert.match(read(PREVIEW), /sync: NO_SYNC/);
});

test("the try-out card is temporary, says it is simulated, touches no data, and is used only by the temporary screen", () => {
  const p = read(PREVIEW);
  assert.match(p, /مؤقت/);
  assert.match(p, /محاكاة/);
  assert.doesNotMatch(p, /@sis\/db|@sis\/core|storage|fetch\(/);
  const users = mobile.filter((f) => /\bConnectionPreview\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length)).sort();
  assert.deepEqual(users, ["apps/mobile/src/ConnectionPreview.tsx", "apps/mobile/src/SignedInScreen.tsx"]);
});

test("the try-out card invents no medicine data", () => {
  assert.doesNotMatch(read(PREVIEW), /باراسيتامول|أموكسيسيلين|ملغ|mg\b/i);
});
