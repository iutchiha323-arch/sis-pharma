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

test("no storage, no core, no Arabic and no color written by hand", () => {
  assert.doesNotMatch(code, /@sis\/db|@sis\/core|storage|console\./);
  assert.doesNotMatch(code, /[\u0621-\u064A]/);
  assert.doesNotMatch(code, /#[0-9a-fA-F]{3,8}\b|rgba?\(/);
});

test("the figures come from the shared logic and follow the typing", () => {
  assert.match(code, /shiftCloseDialogState\(expected, counted\)/);
  assert.match(code, /onChangeText=\{\(value\) => \{ setCounted\(value\); onClearError\(\); \}\}/);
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
