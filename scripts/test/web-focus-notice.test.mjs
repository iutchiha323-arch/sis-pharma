// Static checks for task 3.16.6 (direction, focus rings, the limits notice on the first screens).
// Run: node --test scripts/test/web-focus-notice.test.mjs
// What these do NOT prove: that anything looks or behaves right in a browser. Nothing is opened in one. The browser check list is docs/WEB-CHECKLIST.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const noComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");
const walk = (dir, out = []) => {
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) { if (!["node_modules", "dist", ".expo", "android", "test"].includes(e.name)) walk(rel, out); }
    else if (/\.(ts|tsx)$/.test(e.name)) out.push(rel);
  }
  return out;
};
const app = [...walk("apps/mobile/src"), "apps/mobile/App.tsx"];
const exportsOf = (code) => [...code.matchAll(/export\s+(?:async\s+)?(?:function|const|interface|type|class)\s+(\w+)/g)].map((m) => m[1]).sort();

// ---------------------------------------------------------------- direction

test("the web has its own direction file with the same exports as the Android one", () => {
  const web = noComments(read("apps/mobile/src/rtl.web.ts"));
  const native = noComments(read("apps/mobile/src/rtl.ts"));
  assert.deepEqual(exportsOf(web), exportsOf(native));
  assert.deepEqual(exportsOf(web), ["LayoutDirection", "applyLayoutDirection"]);
});

test("the web direction file sets the page's direction, never asks for a restart, and does not touch I18nManager or react-native", () => {
  const web = noComments(read("apps/mobile/src/rtl.web.ts"));
  assert.match(web, /applyDocumentDirection\(pageRoot\(\), language\)/);
  assert.match(web, /restartNeeded: false/);
  assert.doesNotMatch(web, /I18nManager|react-native/);
});

test("I18nManager is touched by one file only: the Android direction file", () => {
  const users = app.filter((f) => /\bI18nManager\b/.test(noComments(read(f))));
  assert.deepEqual(users, ["apps/mobile/src/rtl.ts"]);
});

test("the language provider still gets its direction from ./rtl (Metro chooses the file per platform)", () => {
  assert.match(read("apps/mobile/src/language.tsx"), /from "\.\/rtl"/);
});

// ---------------------------------------------------------------- focus ring

test("the focus ring has an Android file and a web file with the same export", () => {
  const web = noComments(read("apps/mobile/src/focus-ring.web.ts"));
  const native = noComments(read("apps/mobile/src/focus-ring.ts"));
  assert.deepEqual(exportsOf(web), ["useFocusRing"]);
  assert.deepEqual(exportsOf(native), ["useFocusRing"]);
});

test("Android never draws a ring and never listens to the page; the web listens once, in the capture phase, to keys and pointers", () => {
  const native = noComments(read("apps/mobile/src/focus-ring.ts"));
  assert.match(native, /ringStyle: null/);
  assert.doesNotMatch(native, /document|addEventListener|react-native/);
  const web = noComments(read("apps/mobile/src/focus-ring.web.ts"));
  assert.match(web, /addEventListener\("keydown"/);
  for (const type of ["mousedown", "pointerdown", "touchstart"]) assert.match(web, new RegExp(`"${type}"`));
  assert.equal((web.match(/\.addEventListener\(/g) ?? []).length, 2, "one for keys, one in the pointer loop");
  assert.match(web, /, true\);/, "capture phase");
  assert.match(web, /if \(listening\) return;/);
  for (const name of ["createModalityTracker", "focusRingStyle", "ringVisible"]) assert.match(web, new RegExp(`\\b${name}\\b`));
});

test("only FocusPressable (and the dialog's invisible backdrop) use Pressable: every pressable control shows the ring", () => {
  const users = app.filter((f) => /<Pressable\b/.test(noComments(read(f)))).sort();
  assert.deepEqual(users, ["apps/mobile/src/components/Dialog.tsx", "apps/mobile/src/components/FocusPressable.tsx"]);
  const dialog = noComments(read("apps/mobile/src/components/Dialog.tsx"));
  assert.equal((dialog.match(/<Pressable\b/g) ?? []).length, 1);
  assert.match(dialog, /<Pressable\s+accessible=\{false\}/, "the backdrop is not a control: it takes no focus");
  for (const f of ["Button", "Card", "NavShell", "TextField", "DataList"]) assert.match(read(`apps/mobile/src/components/${f}.tsx`), /<FocusPressable\b/, f);
  assert.match(read("apps/mobile/src/ThemeSwitcher.tsx"), /<FocusPressable\b/);
});

test("FocusPressable keeps the caller's own focus handlers and style, and adds the ring last", () => {
  const f = noComments(read("apps/mobile/src/components/FocusPressable.tsx"));
  assert.match(f, /useFocusRing\(\)/);
  assert.match(f, /onFocus\?\.\(event\)/);
  assert.match(f, /onBlur\?\.\(event\)/);
  assert.match(f, /typeof style === "function" \? style\(state\) : style, ringStyle/);
});

test("the ring is never written by hand in the app: its look comes from @sis/ui", () => {
  const bad = app.filter((f) => /\boutline(?:Color|Width|Offset|Style)\s*:/.test(noComments(read(f))));
  assert.deepEqual(bad, []);
});

// ---------------------------------------------------------------- notice

test("the limits notice is shown by the frame of the first screens, so the sign-in and the owner setup both have it", () => {
  const layout = read("apps/mobile/src/auth/AuthLayout.tsx");
  assert.match(layout, /import \{ WebLimitNotice \} from "\.\/WebLimitNotice";/);
  assert.match(layout, /<WebLimitNotice \/>/);
  assert.ok(layout.indexOf("<WebLimitNotice />") < layout.indexOf('<Card elevation="medium">'), "the notice comes before the form");
  for (const screen of ["LoginScreen", "OwnerSetupScreen"]) assert.match(read(`apps/mobile/src/auth/${screen}.tsx`), /<AuthLayout\b/, screen);
});

test("the notice shows only where the platform needs it, uses the shared words, and never claims encryption", () => {
  const n = noComments(read("apps/mobile/src/auth/WebLimitNotice.tsx"));
  assert.match(n, /if \(!showsLimitNotice\) return null;/);
  for (const name of ["webLimitLines", "webLimitWords", "currentPlatform"]) assert.match(n, new RegExp(`\\b${name}\\b`));
  assert.doesNotMatch(n, /[؀-ۿ]/, "no Arabic text written in the screen: the words are in @sis/ui");
  assert.doesNotMatch(n, /\b(?:encrypted|encrypt)\b/i);
  assert.doesNotMatch(n, /Platform\.OS/);
});

test("the notice is a warning card with a title and one line per limit", () => {
  const n = read("apps/mobile/src/auth/WebLimitNotice.tsx");
  assert.match(n, /<Card status="warning" elevation="none">/);
  assert.match(n, /\.map\(\(line\) =>/);
});

// ---------------------------------------------------------------- exports, no new dependency, documents

test("@sis/ui exports the two new modules", () => {
  const index = read("packages/ui/src/index.ts");
  assert.match(index, /export \* from "\.\/web-direction\.ts"/);
  assert.match(index, /export \* from "\.\/focus-ring\.ts"/);
});

test("this task added no dependency", () => {
  const deps = JSON.parse(read("apps/mobile/package.json")).dependencies;
  for (const name of Object.keys(deps)) assert.ok(!/focus|a11y|aria|rtl|direction|polyfill/i.test(name), name);
});

test("the web check list exists, names the things that are NOT verified, and the architecture document says 3.16.6 is not run in a browser", () => {
  const list = read("docs/WEB-CHECKLIST.md");
  for (const must of ["crossOriginIsolated", "sis.language", "sis.theme.mode", "Tab", "dir", "OPFS|private file system"]) assert.match(list, new RegExp(must), must);
  const arch = read("docs/ARCHITECTURE.md");
  assert.match(arch, /3\.16\.6 done/);
  assert.doesNotMatch(arch, /3\.16\.6 not done/);
  assert.match(arch, /WEB-CHECKLIST\.md/);
});
