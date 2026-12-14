# 4.19.4.4: confirm button of the shift-close dialog + repeated-close guard. Safe to run twice.
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 1
for f in packages/ui/src/shift-close-dialog.ts apps/mobile/src/ShiftCloseDialog.tsx apps/mobile/src/components/Dialog.tsx packages/ui/test/shift-close-dialog-view.test.ts; do
  [ -f "$f" ] || { echo "ERROR: $f not found. Finish the previous part and run from the repo."; exit 1; }
done

echo "== 1/4 edits"
python3 - <<'PY' || { echo "ERROR: edits failed, nothing was changed."; exit 1; }
import sys
out = {}
def load(p): return out[p] if p in out else open(p, encoding="utf-8").read()
def edit(p, old, new, mark):
    s = load(p)
    if mark not in s:
        if s.count(old) != 1: sys.exit(f"anchor not found in {p}: {old[:60]}")
        s = s.replace(old, new)
    out[p] = s

W = "packages/ui/src/shift-close-dialog.ts"
edit(W, '  close: "إغلاق",\n', '  close: "إغلاق",\n  confirm: "إقفال الوردية",\n  closing: "جارٍ الإقفال…",\n  cancel: "إلغاء",\n', 'closing: "جارٍ')
edit(W, '  close: "Close",\n', '  close: "Close",\n  confirm: "Close shift",\n  closing: "Closing…",\n  cancel: "Cancel",\n', 'closing: "Closing')

I = "packages/ui/src/index.ts"
edit(I, 'export * from "./shift-close-dialog.ts";', 'export * from "./shift-close-dialog.ts";\nexport * from "./submit-guard.ts";', "submit-guard")

D = "apps/mobile/src/components/Dialog.tsx"
edit(D, "  readonly busy?: boolean;\n", "  readonly busy?: boolean;\n  /** The main action is not possible yet (for example a field is empty or wrong). */\n  readonly confirmDisabled?: boolean;\n", "readonly confirmDisabled")
edit(D, "busy = false, onConfirm,", "busy = false, confirmDisabled = false, onConfirm,", "confirmDisabled = false")
edit(D, "disabled={a.disabled}", 'disabled={a.disabled || (a.role === "confirm" && confirmDisabled)}', 'a.role === "confirm" && confirmDisabled')

A = "docs/ARCHITECTURE.md"
s = load(A)
if "4.19.4a.3 adds" not in s:
    out[A] = s.rstrip("\n") + "\n- 4.19.4a.3 adds the confirm button to `ShiftCloseDialog` and `packages/ui/src/submit-guard.ts`: one run at a time, locked after a success, released after a failure. `onConfirm(counted)` returns true only when the shift was closed. `Dialog` gets `confirmDisabled`. Calling `closeShift` and showing its errors is 4.19.4a.4.\n"

for p, s in out.items():
    open(p, "w", encoding="utf-8").write(s)
PY

echo "== 2/4 files"
cat > packages/ui/src/submit-guard.ts <<'SIS_EOF'
// Task 4.19.4أ.3. Lets an action run ONCE: a second press while it runs, or after it succeeded, is ignored.
// The check is immediate (not a screen state), so two presses before the screen redraws cannot both run.
export type SubmitPhase = "idle" | "busy" | "done";
export type SubmitResult = "done" | "failed" | "ignored";

export interface SubmitGuard {
  phase(): SubmitPhase;
  /** `action` returns true when the work was done. false or an error frees the button for another try. Never throws. */
  submit(action: () => boolean | Promise<boolean>): Promise<SubmitResult>;
}

export function createSubmitGuard(onPhase?: (phase: SubmitPhase) => void): SubmitGuard {
  let current: SubmitPhase = "idle";
  const move = (next: SubmitPhase) => {
    current = next;
    onPhase?.(next);
  };
  return {
    phase: () => current,
    async submit(action) {
      if (current !== "idle") return "ignored";
      move("busy");
      let ok = false;
      try {
        ok = (await action()) === true;
      } catch {
        ok = false;
      }
      move(ok ? "done" : "idle");
      return ok ? "done" : "failed";
    },
  };
}
SIS_EOF

cat > apps/mobile/src/ShiftCloseDialog.tsx <<'SIS_EOF'
// The shift-close dialog (4.19.4أ.2 display, 4.19.4أ.3 confirm button and repeated-close guard).
// All figures and words come from @sis/ui. No storage here: `onConfirm` does the close (4.19.4أ.4).
import { useState } from "react";
import { createSubmitGuard, formatCashAmount, formatCloseDifference, shiftCloseDialogState, shiftCloseDialogWords, type CloseDifferenceKind, type StatusKind, type SubmitPhase } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { CardText } from "./components/Card";
import { Dialog } from "./components/Dialog";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";

export interface ShiftCloseDialogProps {
  readonly visible: boolean;
  /** Opening + movements of the shift, worked out by the core. */
  readonly expected: number;
  readonly onCancel: () => void;
  /** Closes the shift with the counted amount. Returns true only when it was closed. */
  readonly onConfirm: (counted: number) => Promise<boolean>;
}

const STATUS: Readonly<Record<CloseDifferenceKind, StatusKind>> = { balanced: "success", surplus: "warning", shortage: "danger" };
// Keeps a minus or plus sign on the correct side of the number inside an Arabic line.
const LTR = "\u200E";

/** Mounted only while open, so every opening starts with an empty box and a fresh guard. */
export function ShiftCloseDialog(props: ShiftCloseDialogProps) {
  return props.visible ? <OpenDialog {...props} /> : null;
}

function OpenDialog({ expected, onCancel, onConfirm }: ShiftCloseDialogProps) {
  const words = shiftCloseDialogWords(useLanguage().language);
  const [counted, setCounted] = useState("");
  const [phase, setPhase] = useState<SubmitPhase>("idle");
  const [guard] = useState(() => createSubmitGuard(setPhase));
  const state = shiftCloseDialogState(expected, counted);

  const confirm = () => {
    if (state.status !== "ready") return;
    const amount = state.counted;
    void guard.submit(() => onConfirm(amount));
  };

  return (
    <Dialog visible kind="confirm" title={words.title} message={words.note} cancelLabel={words.cancel} onCancel={onCancel}
      confirmLabel={phase === "busy" ? words.closing : words.confirm} onConfirm={confirm}
      busy={phase === "busy"} confirmDisabled={state.status !== "ready" || phase === "done"}>
      {state.status === "unavailable" ? (
        <NoticeCard notice={{ status: "danger", text: words.unavailable }} />
      ) : (
        <>
          <CardText role="label">{`${words.expected}: ${LTR}${formatCashAmount(state.expected)}`}</CardText>
          {/* kind "text" on purpose: a number field would drop "." and "-" silently and turn 1.5 into 15 */}
          <TextField label={words.counted} value={counted} onChangeText={setCounted} keyboardType="number-pad" contentLanguage="en" disabled={phase !== "idle"}
            hint={words.countedHint} error={state.status === "invalid" ? words.countedErrors[state.error] : undefined} maxLength={30} />
          <CardText role="label">{`${words.difference}: ${state.status === "ready" ? `${LTR}${formatCloseDifference(state.difference)}` : "—"}`}</CardText>
          {state.status === "ready" ? <NoticeCard notice={{ status: STATUS[state.kind], text: `${words.kinds[state.kind]}: ${words.kindHints[state.kind]}` }} /> : null}
        </>
      )}
    </Dialog>
  );
}
SIS_EOF

python3 - <<'PY' || { echo "ERROR: test update failed."; exit 1; }
p = "packages/ui/test/shift-close-dialog-view.test.ts"
s = open(p, encoding="utf-8").read()
s = s.replace('display only: no storage, no core, no confirm,', 'no storage, no core,').replace('|storage|onConfirm|console', '|storage|console')
open(p, "w", encoding="utf-8").write(s)
PY

cat > packages/ui/test/shift-close-confirm.test.ts <<'SIS_EOF'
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
SIS_EOF

if [ ! -d node_modules ]; then echo "Files written, but node_modules is missing. Run 'pnpm install' then run this script again."; exit 0; fi
R_TEST=NO; R_UI=NO; R_APP=NO
echo "== 3/4 tests"
timeout 280 pnpm --filter @sis/ui test </dev/null >/tmp/sis-41944-test.log 2>&1 && R_TEST=YES || grep -E "^not ok|error:|^# fail" /tmp/sis-41944-test.log | head -n 25
echo "== 4/4 typecheck"
timeout 250 pnpm --filter @sis/ui typecheck </dev/null >/tmp/sis-41944-ui.log 2>&1 && R_UI=YES || head -n 20 /tmp/sis-41944-ui.log
timeout 280 pnpm --filter @sis/mobile typecheck </dev/null >/tmp/sis-41944-app.log 2>&1 && R_APP=YES || head -n 20 /tmp/sis-41944-app.log
echo
echo "RESULT: tests=$R_TEST | typecheck ui=$R_UI | typecheck app=$R_APP"
if [ "$R_TEST$R_UI$R_APP" = "YESYESYES" ]; then
  echo 'All passed. Save with:'
  echo '  git add -A && git commit -m "4.19.4a.3: confirm button and repeated-close guard"'
else
  echo "Do NOT commit. Copy the lines above into the chat."
fi
