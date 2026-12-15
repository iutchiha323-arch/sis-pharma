// Task 4.22.5. Closing checks of the POS work (4.22.1 to 4.22.4): what must stay true as a WHOLE, and that the notes and the check list exist.
// Textual scans, not proofs: the behaviour is tested in the other pos-*.test.ts files and in packages/db/test/pos-flow.test.ts (real storage);
// how the screen looks and behaves on a device is only checked by docs/POS-CHECKLIST.md, which is a person's job.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { posCartWords, posSaveWords, posScreenWords, posSearchWords } from "../src/index.ts";

const root = (p: string) => new URL(`../../../${p}`, import.meta.url);
const read = (p: string) => readFileSync(root(p), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const POS_FILES = ["pos-cart", "pos-search", "pos-screen", "pos-save"] as const;

test("the four logic files are exported from @sis/ui", () => {
  const index = read("packages/ui/src/index.ts");
  for (const name of POS_FILES) assert.match(index, new RegExp(`export \\* from "\\./${name}\\.ts";`), name);
});

test("the logic files are PURE: they import only files of the same package, and read no clock, random, network, storage or log", () => {
  for (const name of POS_FILES) {
    const source = noComments(read(`packages/ui/src/${name}.ts`));
    for (const m of source.matchAll(/^\s*import\b[^;]*?from\s+"([^"]+)";/gm)) assert.match(m[1] as string, /^\.\/[a-z-]+\.ts$/, `${name} imports ${m[1]}`);
    assert.doesNotMatch(source, /\b(?:Date\.now|new Date|Math\.random|fetch|console|process|localStorage|sessionStorage|require)\b/, name);
  }
});

test("the sale is saved from ONE place: only the POS screen calls createSale in the app", () => {
  const dir = new URL("../../../apps/mobile/src/", import.meta.url);
  const callers = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f)).filter((f) => /\bcreateSale\(/.test(noComments(readFileSync(new URL(f, dir), "utf8"))));
  assert.deepEqual(callers, ["PosScreen.tsx"]);
});

test("the screen file holds no price field, no discount or tax of its own, and does not send what it shows", () => {
  const code = noComments(read("apps/mobile/src/PosScreen.tsx"));
  assert.equal((code.match(/<TextField\b/g) ?? []).length, 2, "the search field and the quantity field only");
  assert.doesNotMatch(code, /\b(?:invoiceDiscount|taxRateBasisPoints|unitPrice:\s*cart|\.unitPrice\s*\*)/);
  assert.match(code, /createSale\(storage, scope, \{[\s\S]*?customerId: selectedCustomer\?\.id \?\? null,[\s\S]*?payments: prepared\.payments/);
});

test("the four tables of words: the same keys in Arabic and English (also inside `errors`), no empty text, and no Arabic letter in English", () => {
  const tables = [posScreenWords, posSearchWords, posCartWords, posSaveWords] as const;
  const walk = (value: unknown, path: string, out: [string, string][]): [string, string][] => {
    if (typeof value === "string") out.push([path, value]);
    else if (value !== null && typeof value === "object") for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, out);
    return out;
  };
  let total = 0;
  for (const table of tables) {
    const ar = walk(table("ar"), "w", []);
    const en = walk(table("en"), "w", []);
    assert.deepEqual(en.map(([k]) => k), ar.map(([k]) => k));
    total += ar.length;
    for (const [k, text] of ar) assert.ok(text.trim().length > 0, `ar ${k}`);
    for (const [k, text] of en) { assert.ok(text.trim().length > 0, `en ${k}`); assert.doesNotMatch(text, /[\u0600-\u06FF]/, `en ${k}`); }
  }
  assert.ok(total >= 60, `only ${total} words found`);
});

test("the notes and the check list of the POS screen exist and are linked", () => {
  assert.ok(existsSync(root("docs/POS-CHECKLIST.md")));
  const list = read("docs/POS-CHECKLIST.md");
  assert.match(list, /^STATUS: /m, "the list says whether it was run");
  for (const part of ["## Before you start", "## A.", "## B.", "## C.", "## D.", "## E.", "## F."]) assert.ok(list.includes(part), part);
  assert.match(read("README.md"), /docs\/POS-CHECKLIST\.md/);
  assert.match(read("docs/ARCHITECTURE.md"), /4\.22\.5 adds/);
});
