// Task 4.19.4a.4 / 4.19.4b. Screen wiring: close through core, own-shift reading, fixed errors and a result summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const screen = noComments(read("CashDrawerSection.tsx"));
const dialog = noComments(read("ShiftCloseDialog.tsx"));

test("closing permission allows the cashier to read her own shift's expected balance", () => {
  assert.match(screen, /granted\.has\("shifts\.close"\)/);
  assert.match(screen, /const canReadOwnDrawer = canMove \|\| canClose/);
  assert.match(screen, /if \(!canOpen && !canMove && !canClose\)/);
  assert.match(screen, /if \(canReadOwnDrawer\)/);
  assert.match(screen, /getCashDrawer\(storage, scope\)/);
});

test("the close button is only shown when the user can close and the drawer summary is readable", () => {
  assert.match(screen, /data\.canClose && data\.drawer !== null/);
  assert.match(screen, /expected=\{data\.drawer\.summary\.balance\}/);
  assert.match(screen, /closeShiftWithMessage\(storage, scope, \{ shiftId, countedAmount \}/);
});

test("the screen rechecks the session, shows fixed errors, and refreshes after a successful close", () => {
  assert.match(screen, /getCurrentSession\(storage\)/);
  assert.match(screen, /shiftCloseErrorMessage\(code, language\)/);
  assert.match(screen, /setCloseError\(outcome\.message\)/);
  assert.match(screen, /notify\(\{ status: "success", text: shiftCloseSummaryWords\(language\)\.success \}\)/);
  assert.match(screen, /setClosedSummary\(\{ result: outcome\.result, registerName, openedAt \}\)/);
  assert.match(dialog, /text: closeError/);
  assert.doesNotMatch(screen, /�console\./);
  assert.doesNotMatch(screen, /�(?:error|err|e)\.message�/);
});

test("closing refreshes the active shift view and shows an immediate read-only summary", () => {
  assert.match(screen, /<ShiftCloseSummary summary=\{closedSummary\} \/>/);
  assert.match(screen, /refresh\(\);\s*return true;/);
  assert.match(read("ShiftCloseSummary.tsx"), /<Card status=\{STATUS\[result\.kind\]\}>/);
});

test("cash movement entry remains separate from shift closing permission", () => {
  assert.match(screen, /data\.canMove && figures !== null/);
  assert.match(screen, /recordCashMovement\(storage, scope,/);
  assert.doesNotMatch(screen, /storage\.transaction|storage\.insert|storage\.update/);
});
