import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

// Guard for the sign-in and setup screens (task 3.5). Textual scan, not a proof: the behaviour itself is tested in auth-screen.test.ts
// (decisions) and on a device (the screens). It keeps the screens from drifting away from the rules they were built on.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const SCREENS = ["apps/mobile/src/auth/LoginScreen.tsx", "apps/mobile/src/auth/OwnerSetupScreen.tsx"];
const SECRET_FACING = [...SCREENS, "apps/mobile/src/auth/AuthLayout.tsx", "apps/mobile/src/auth/Notice.tsx", "apps/mobile/src/components/TextField.tsx", "apps/mobile/src/SignedInScreen.tsx", "apps/mobile/App.tsx"];

test("the screens and the field exist, and the 3.4 preview is gone", () => {
  for (const f of [...SECRET_FACING, "apps/mobile/src/ThemeSwitcher.tsx"]) assert.ok(existsSync(join(root, f)), f);
  assert.ok(!existsSync(join(root, "apps/mobile/src/ComponentPreview.tsx")));
  assert.doesNotMatch(read("apps/mobile/App.tsx"), /ComponentPreview/);
});

test("password fields are hidden, and the field never suggests, corrects or capitalizes", () => {
  assert.equal((read("apps/mobile/src/auth/LoginScreen.tsx").match(/\bsecure\b/g) ?? []).length, 1);
  assert.equal((read("apps/mobile/src/auth/OwnerSetupScreen.tsx").match(/\bsecure\b/g) ?? []).length, 2);
  const f = read("apps/mobile/src/components/TextField.tsx");
  assert.match(f, /secureTextEntry=\{secure && !shown\}/);
  assert.match(f, /autoCorrect=\{false\}/);
  assert.match(f, /autoCapitalize="none"/);
  assert.match(f, /spellCheck=\{false\}/);
});

test("nothing typed or secret is written to a log by these screens", () => {
  for (const f of SECRET_FACING) assert.doesNotMatch(read(f), /\bconsole\./, f);
});

test("the screens do not check passwords themselves: they use signIn and createFirstOwnerAccount", () => {
  const login = read("apps/mobile/src/auth/LoginScreen.tsx");
  assert.match(login, /\bsignIn\(storage,/);
  for (const f of SCREENS) assert.doesNotMatch(read(f), /\b(?:hashPassword|verifyPassword|loginWithPassword|authenticate|getPasswordDeps)\b/, f);
  assert.match(read("apps/mobile/src/auth/OwnerSetupScreen.tsx"), /\bcreateFirstOwnerAccount\(storage,/);
});

test("the password is emptied after an answer, and a running check blocks the button (no double attempt)", () => {
  const login = read("apps/mobile/src/auth/LoginScreen.tsx");
  assert.ok((login.match(/setPassword\(""\)/g) ?? []).length >= 2, "emptied on an answer and on an error");
  assert.match(login, /if \(busy\) return;/);
  assert.match(login, /loading=\{busy\}/);
  const owner = read("apps/mobile/src/auth/OwnerSetupScreen.tsx");
  assert.match(owner, /if \(busy\) return;/);
  assert.match(owner, /loading=\{busy\}/);
});

test("the app opens on the gate decided by bootGate, checks the saved session, and never runs the device check by itself", () => {
  const app = read("apps/mobile/App.tsx");
  for (const name of ["bootGate", "openAppStorage", "getCurrentSession", "needsFirstOwner", "sessionEndNotice"]) assert.match(app, new RegExp(`\\b${name}\\b`));
  assert.doesNotMatch(app, /\brunChecks\b/);
  assert.match(read("apps/mobile/src/SignedInScreen.tsx"), /onPress=\{\(\) => \{ void check\(\); \}\}/);
});

test("a failed open of the database only offers a retry: nothing is deleted or recreated", () => {
  const app = read("apps/mobile/App.tsx");
  assert.doesNotMatch(app, /\b(?:deleteDatabase|deleteItemAsync|\.delete\(|unlink|rm\()/);
});

test("sign-out failure is shown, not hidden", () => {
  const home = read("apps/mobile/src/SignedInScreen.tsx");
  assert.match(home, /setLeaveFailed\(true\)/);
  assert.match(home, /await signOut\(storage\);\s*onSignedOut\(\);/);
});
