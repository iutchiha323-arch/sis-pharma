// Task 4.19.4أ.3. The guard is tested for real; the component is checked by a textual scan (not a proof).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSubmitGuard, shiftCloseDialogState, type SubmitPhase } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");

test("many presses while closing run the close once", async () => {
  let runs = 0;
  let finish: (ok: boolean) => void = () => {};
  const guard = createSubmitGuard();
  const action = () => { runs++; return new Promise<boolean>((r) => { finish = r; }); };
  const first = guard.submit(action);
  assert.equal(guard.phase(), "busy");
  assert.deepEqual(await Promise.all([guard.submit(action), guard.submit(action)]), ["ignored", "ignored"]);
  finish(true);
  assert.equal(await first, "done");
  assert.equal(await guard.submit(action), "ignored");
  assert.equal(runs, 1);
});

test("a failure or an error frees the button for another try", async () => {
  const phases: SubmitPhase[] = [];
  const guard = createSubmitGuard((p) => phases.push(p));
  assert.equal(await guard.submit(() => false), "failed");
  assert.equal(await guard.submit(() => Promise.reject(new Error("x"))), "failed");
  assert.equal(await guard.submit(() => true), "done");
  assert.deepEqual(phases, ["busy", "idle", "busy", "idle", "busy", "done"]);
});

test("only a valid counted amount can be confirmed", () => {
  for (const text of ["", "  ", "-1", "1.5", "abc"]) assert.notEqual(shiftCloseDialogState(100, text).status, "ready", text);
  assert.equal(shiftCloseDialogState(100, "0").status, "ready");
  assert.equal(shiftCloseDialogState(Number.NaN, "5").status, "unavailable");
});

test("the dialog uses the guard and disables the button", () => {
  const c = read("ShiftCloseDialog.tsx");
  assert.match(c, /if \(state\.status !== "ready"\) return;/);
  assert.match(c, /guard\.submit\(\(\) => onConfirm\(amount\)\)/);
  assert.match(c, /busy=\{phase === "busy"\}/);
  assert.match(c, /confirmDisabled=\{state\.status !== "ready" \|\| phase === "done"\}/);
  assert.match(read("components/Dialog.tsx"), /a\.role === "confirm" && confirmDisabled/);
});
