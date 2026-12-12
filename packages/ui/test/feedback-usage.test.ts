import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "dialogs and notifications" (task 3.9). Textual scan, not a proof: the decisions are tested in feedback.test.ts,
// and how the dialogs and messages look and behave is checked on a device. It keeps the screens from drifting away from the rules.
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

test("no native Alert or Toast: they ignore the mode, RTL and the dialog rules", () => {
  const bad = mobile.filter((f) => /\b(?:Alert\s*\.\s*alert|ToastAndroid)\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length));
  assert.deepEqual(bad, []);
});

test("Dialog takes what it shows and what may close it from @sis/ui, and never lets a running action be closed or pressed twice", () => {
  const d = read("apps/mobile/src/components/Dialog.tsx");
  for (const name of ["dialogPlan", "dialogActionLabel", "dialogColors", "DIALOG_METRICS", "withStatusWord"]) assert.match(d, new RegExp(`\\b${name}\\b`));
  assert.match(d, /onRequestClose=\{\(\) => \{ if \(plan\.dismissOnBack\) onCancel\(\); \}\}/);
  assert.match(d, /if \(plan\.dismissOnScrim\) onCancel\(\)/);
  assert.match(d, /if \(busy\) return;/);
  assert.match(d, /labels\.some\(\(l\) => l === undefined\)\) return null/, "a dialog whose buttons cannot say what they do is not shown");
  assert.match(d, /<Modal\b/);
});

test("Notifications take their rules from @sis/ui, start every message with its status word, and announce errors at once", () => {
  const n = read("apps/mobile/src/components/Notifications.tsx");
  for (const name of ["enqueueNotification", "dismissNotification", "expireNotifications", "nextNotificationExpiry", "withStatusWord"]) assert.match(n, new RegExp(`\\b${name}\\b`));
  assert.match(n, /accessibilityLiveRegion=\{item\.status === "danger" \? "assertive" : "polite"\}/);
  assert.match(n, /clearTimeout\(timer\)/, "the timer is cleared");
  assert.match(n, /sub\.remove\(\)/, "the app-state listener is removed");
});

test("the app can show notifications over any screen: the provider sits inside the theme and around the root", () => {
  const app = read("apps/mobile/App.tsx");
  assert.match(app, /<ThemeProvider>\s*<NotificationProvider>\s*<Root \/>\s*<\/NotificationProvider>\s*<\/ThemeProvider>/);
});

test("the try-out card is temporary, says so, changes no data, and is used only by the temporary screen", () => {
  const p = read("apps/mobile/src/FeedbackPreview.tsx");
  assert.match(p, /مؤقت/);
  assert.doesNotMatch(p, /@sis\/db|@sis\/core|storage/);
  const users = mobile.filter((f) => /\bFeedbackPreview\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length)).sort();
  assert.deepEqual(users, ["apps/mobile/src/FeedbackPreview.tsx", "apps/mobile/src/SignedInScreen.tsx"]);
});

test("nothing is logged by the new files", () => {
  for (const f of ["apps/mobile/src/components/Dialog.tsx", "apps/mobile/src/components/Notifications.tsx", "apps/mobile/src/FeedbackPreview.tsx", "packages/ui/src/feedback.ts"]) {
    assert.doesNotMatch(read(f), /\bconsole\./, f);
  }
});
