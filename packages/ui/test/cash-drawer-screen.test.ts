// Task 4.18.4. The cash drawer screen: it asks for its permissions, goes through the core for every write, makes one request id per form,
// keeps older answers out, never shows an exception, and holds no Arabic of its own. Textual scan, not a proof: the rules are tested in the core.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { cashDrawerWords } from "../src/index.ts";

const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const code = noComments(read("CashDrawerSection.tsx"));

test("every word the screen uses exists in the words, in both languages", () => {
  const used = [...code.matchAll(/\bwords\.([a-zA-Z]+)/g)].map((m) => m[1] as string);
  assert.ok(used.length >= 25);
  for (const language of ["ar", "en"] as const) {
    const words = cashDrawerWords(language) as unknown as Record<string, unknown>;
    for (const w of used) assert.ok(w in words, `${language} ${w}`);
  }
});

test("the screen asks for its permissions and goes through the core for every read and write", () => {
  assert.match(code, /has\("shifts\.open"\)/);
  assert.match(code, /has\("cash\.movements"\)/);
  assert.match(code, /has\("shifts\.close"\)/);
  assert.match(code, /if \(!canOpen && !canMove && !canClose\) return show\(\{ name: "hidden" \}\);/);
  assert.match(code, /if \(load\.name === "hidden"\) return null;/);
  for (const fn of ["getCurrentShift", "getCashDrawer", "listCashMovements", "listCashRegisters", "openShift", "recordCashMovement", "closeShiftWithMessage"]) assert.match(code, new RegExp(`\\b${fn}\\(`), fn);
  assert.doesNotMatch(code, /\.insert\(|\.update\(|\.transaction\(|\.remove\(|\.delete\(/);
});

test("the withdrawal and the deposit buttons exist only for a person with cash.movements and a readable balance", () => {
  assert.match(code, /data\.canMove && figures !== null/);
});

test("one request id for each form, made when the form opens and never inside the save", () => {
  assert.match(code, /const \[requestId\] = useState\(\(\) => newRequestId\(\)\);/);
  assert.equal((code.match(/newRequestId\(\)/g) ?? []).length, 1, "made in one place only");
  assert.match(code, /recordCashMovement\(storage, scope, \{ requestId, kind,/);
  assert.match(code, /<MovementForm key=\{form\}/, "a new form is a new id");
  assert.match(read("request-id.ts"), /uuidV4FromBytes\(Crypto\.getRandomBytes\(16\)\)/);
});

test("a repeat or a gone shift shows what is true now instead of an error under the form", () => {
  assert.match(code, /code === "duplicate_request" \|\| code === "no_open_shift"/);
  assert.match(code, /code === "user_has_open_shift"/);
});

test("a press cannot run twice, and the typed values are never shown or logged", () => {
  assert.ok((code.match(/if \(busy\) return;/g) ?? []).length >= 4);
  assert.match(code, /loading=\{busy\}/);
  assert.doesNotMatch(code, /\bconsole\./);
  assert.doesNotMatch(code, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(code, /String\(error\)|JSON\.stringify\(error\)/);
  assert.doesNotMatch(code, /[\u0621-\u064A]/, "no Arabic of its own");
});

test("older, slower answers are kept out, and the pages asked for are the ones the core accepts", () => {
  assert.match(code, /let active = true/);
  assert.match(code, /return \(\) => \{ active = false; \};/);
  assert.match(code, /Math\.min\(CASH_MOVEMENTS_PAGE_MAX,/);
});

test("the screen is on the home screen of the signed-in person, and uses the central components", () => {
  assert.match(read("SignedInScreen.tsx"), /<CashDrawerSection storage=\{storage\} \/>/);
  for (const name of ["Button", "Card", "DataList", "TextField", "NoticeCard", "useNotify"]) assert.match(code, new RegExp(`\\b${name}\\b`));
  assert.doesNotMatch(code, /<ScrollView\b|Alert\.alert|ToastAndroid/);
});
