import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Task 3.15.5: the real screens take their words from @sis/ui. Previews and verify*.ts are temporary or diagnostic.
const root = fileURLToPath(new URL("../../../apps/mobile/", import.meta.url));
const SCREENS = [
  "src/SignedInScreen.tsx", "src/ThemeSwitcher.tsx", "src/auth/AuthLayout.tsx", "src/auth/LoginScreen.tsx", "src/auth/OwnerSetupScreen.tsx",
  "src/components/NavShell.tsx", "src/components/StateViews.tsx", "src/components/ConnectionViews.tsx", "src/components/TextField.tsx", "src/components/Notifications.tsx",
];

test("no hand-written Arabic in the real screens", () => {
  for (const file of SCREENS) {
    const code = readFileSync(root + file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    assert.doesNotMatch(code, /[\u0621-\u064A]/, file);
  }
});
