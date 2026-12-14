# 4.19.4a.2.2: shift-close dialog component (display only). Safe to run twice. Never closes your terminal (run it with bash).
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 1
for f in packages/ui/src/shift-close-dialog.ts apps/mobile/src/components/Dialog.tsx apps/mobile/src/components/FormScroll.tsx; do
  [ -f "$f" ] || { echo "ERROR: $f not found. Finish 4.19.4a.1 and run from the repo."; exit 1; }
done

echo "== 1/4 small edits"
python3 - <<'PY' || { echo "ERROR: edits failed, nothing was changed."; exit 1; }
import re, sys
def load(p): return open(p, encoding="utf-8").read()
out = {}
def edit(p, old, new, mark):
    s = out.get(p) or load(p)
    if mark not in s:
        if s.count(old) != 1: sys.exit(f"anchor not found in {p}: {old[:60]}")
        s = s.replace(old, new)
    out[p] = s

D = "apps/mobile/src/components/Dialog.tsx"
if "KeyboardAvoidingView" not in load(D):
    edit(D, "// This version holds words only. A dialog with fields inside needs the keyboard frame of 3.8 and is made when the first screen asks for it.",
            "// `children` (4.19.4) may hold fields: they scroll with the message and the whole card stays above the keyboard.", "// `children` (4.19.4)")
    edit(D, 'import { Modal, Pressable, ScrollView,', 'import type { ReactNode } from "react";\nimport { KeyboardAvoidingView, Modal, Pressable, ScrollView,', "type { ReactNode }")
    edit(D, 'import { Button } from "./Button";', 'import { Button } from "./Button";\nimport { NoFieldReveal } from "./FormScroll";', "NoFieldReveal }")
    edit(D, "  readonly onCancel: () => void;\n}", "  readonly onCancel: () => void;\n  /** Extra content under the message, for example a field. */\n  readonly children?: ReactNode;\n}", "readonly children?")
    edit(D, "const styles = StyleSheet.create({\n", "const styles = StyleSheet.create({\n  fill: { flex: 1 },\n", "fill: { flex: 1 }")
    edit(D, "busy = false, onConfirm, onCancel }", "busy = false, onConfirm, onCancel, children }", "onCancel, children }")
    edit(D, "      <View style={[styles.root, { backgroundColor: look.scrim }]}>", '      <KeyboardAvoidingView behavior="padding" style={styles.fill}>\n      <View style={[styles.root, { backgroundColor: look.scrim }]}>', '<KeyboardAvoidingView behavior')
    edit(D, "padding: DIALOG_METRICS.padding, gap: DIALOG_METRICS.gap,\n", "padding: DIALOG_METRICS.padding, gap: DIALOG_METRICS.gap, flexShrink: 1,\n", "DIALOG_METRICS.gap, flexShrink: 1,")
    edit(D, "<ScrollView style={{ flexShrink: 1 }}>", '<ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ gap: DIALOG_METRICS.gap }} keyboardShouldPersistTaps="handled">', "keyboardShouldPersistTaps")
    edit(D, "{message}</Text>\n", "{message}</Text>\n            {children === undefined ? null : <NoFieldReveal>{children}</NoFieldReveal>}\n", "<NoFieldReveal>")
    edit(D, "      </View>\n    </Modal>", "      </View>\n      </KeyboardAvoidingView>\n    </Modal>", "</KeyboardAvoidingView>")

F = "apps/mobile/src/components/FormScroll.tsx"
edit(F, "export interface FormScrollProps {", "/** For fields in a layer above the screen (a dialog): they must not scroll the screen behind it. */\nexport function NoFieldReveal({ children }: { readonly children: ReactNode }) {\n  return <RevealContext.Provider value={null}>{children}</RevealContext.Provider>;\n}\n\nexport interface FormScrollProps {", "function NoFieldReveal")

W = "packages/ui/src/shift-close-dialog.ts"
edit(W, 'const AR = {\n', 'const AR = {\n  title: "إقفال الوردية",\n  note: "أدخل المبلغ المعدود وراجع الفرق.",\n  close: "إغلاق",\n', 'title: "إقفال الوردية"')
edit(W, 'const EN: typeof AR = {\n', 'const EN: typeof AR = {\n  title: "Close shift",\n  note: "Enter the counted amount and check the difference.",\n  close: "Close",\n', 'title: "Close shift"')

for p, s in out.items(): open(p, "w", encoding="utf-8").write(s)
PY

echo "== 2/4 new files"
cat > apps/mobile/src/ShiftCloseDialog.tsx <<'SIS_EOF'
// Task 4.19.4أ.2. The shift-close dialog, DISPLAY ONLY: the counted amount, the expected cash and the difference while the person types.
// All figures and words come from @sis/ui (4.19.4أ.1). No storage and no confirm button here (4.19.4أ.3 and 4.19.4أ.4).
import { useState } from "react";
import { formatCashAmount, formatCloseDifference, shiftCloseDialogState, shiftCloseDialogWords, type CloseDifferenceKind, type StatusKind } from "@sis/ui";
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
}

const STATUS: Readonly<Record<CloseDifferenceKind, StatusKind>> = { balanced: "success", surplus: "warning", shortage: "danger" };
// Keeps a minus or plus sign on the correct side of the number inside an Arabic line.
const LTR = "\u200E";

/** Mounted only while open, so every opening starts with an empty box. */
export function ShiftCloseDialog(props: ShiftCloseDialogProps) {
  return props.visible ? <OpenDialog {...props} /> : null;
}

function OpenDialog({ expected, onCancel }: ShiftCloseDialogProps) {
  const words = shiftCloseDialogWords(useLanguage().language);
  const [counted, setCounted] = useState("");
  const state = shiftCloseDialogState(expected, counted);

  return (
    <Dialog visible kind="info" title={words.title} message={words.note} closeLabel={words.close} onCancel={onCancel}>
      {state.status === "unavailable" ? (
        <NoticeCard notice={{ status: "danger", text: words.unavailable }} />
      ) : (
        <>
          <CardText role="label">{`${words.expected}: ${LTR}${formatCashAmount(state.expected)}`}</CardText>
          {/* kind "text" on purpose: a number field would drop "." and "-" silently and turn 1.5 into 15 */}
          <TextField label={words.counted} value={counted} onChangeText={setCounted} keyboardType="number-pad" contentLanguage="en"
            hint={words.countedHint} error={state.status === "invalid" ? words.countedErrors[state.error] : undefined} maxLength={30} />
          <CardText role="label">{`${words.difference}: ${state.status === "ready" ? `${LTR}${formatCloseDifference(state.difference)}` : "—"}`}</CardText>
          {state.status === "ready" ? <NoticeCard notice={{ status: STATUS[state.kind], text: `${words.kinds[state.kind]}: ${words.kindHints[state.kind]}` }} /> : null}
        </>
      )}
    </Dialog>
  );
}
SIS_EOF

cat > packages/ui/test/shift-close-dialog-view.test.ts <<'SIS_EOF'
// Task 4.19.4أ.2. The dialog component. Textual scan, not a proof: the figures are tested in shift-close-dialog.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { shiftCloseDialogWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = noComments(read("ShiftCloseDialog.tsx"));

test("every word the component uses exists in both languages", () => {
  const used = [...code.matchAll(/\bwords\.([a-zA-Z]+)/g)].map((m) => m[1] as string);
  assert.ok(used.length >= 10);
  for (const language of ["ar", "en"] as const) {
    for (const w of used) assert.ok(w in shiftCloseDialogWords(language), `${language} ${w}`);
  }
});

test("display only: no storage, no core, no confirm, no Arabic and no color written by hand", () => {
  assert.doesNotMatch(code, /@sis\/db|@sis\/core|storage|onConfirm|console\./);
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test("the figures come from the shared logic and follow the typing", () => {
  assert.match(code, /shiftCloseDialogState\(expected, counted\)/);
  assert.match(code, /onChangeText=\{setCounted\}/);
  assert.match(code, /formatCloseDifference\(state\.difference\)/);
});

test("the typed text is not cleaned away, and each opening starts empty", () => {
  assert.doesNotMatch(code, /kind="(integer|decimal)"/);
  assert.match(code, /props\.visible \? <OpenDialog/);
});

test("the dialog holds the field above the keyboard and does not scroll the screen behind", () => {
  const d = read("components/Dialog.tsx");
  assert.match(d, /<KeyboardAvoidingView behavior="padding"/);
  assert.match(d, /keyboardShouldPersistTaps="handled"/);
  assert.match(d, /<NoFieldReveal>\{children\}<\/NoFieldReveal>/);
});
SIS_EOF

if [ ! -d node_modules ]; then echo "Files written, but node_modules is missing. Run 'pnpm install' then run this script again."; exit 0; fi
R_TEST=NO; R_UI=NO; R_APP=NO
echo "== 3/4 tests"
timeout 280 pnpm --filter @sis/ui test </dev/null >/tmp/sis-4194a22-test.log 2>&1 && R_TEST=YES || grep -E "^not ok|error:|^# fail" /tmp/sis-4194a22-test.log | head -n 25
echo "== 4/4 typecheck"
timeout 250 pnpm --filter @sis/ui typecheck </dev/null >/tmp/sis-4194a22-ui.log 2>&1 && R_UI=YES || head -n 20 /tmp/sis-4194a22-ui.log
timeout 280 pnpm --filter @sis/mobile typecheck </dev/null >/tmp/sis-4194a22-app.log 2>&1 && R_APP=YES || head -n 20 /tmp/sis-4194a22-app.log
echo
echo "RESULT: tests=$R_TEST | typecheck ui=$R_UI | typecheck app=$R_APP"
if [ "$R_TEST$R_UI$R_APP" = "YESYESYES" ]; then
  echo 'All passed. Save with:'
  echo '  git add -A && git commit -m "4.19.4a.2: shift-close dialog component (display only)"'
else
  echo "Do NOT commit. Copy the lines above into the chat."
fi
