import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { fontFamily, fontSize, textStyles } from "../src/index.ts";

test("four font families, one per weight, in the Cairo naming", () => {
  const names = Object.values(fontFamily);
  assert.equal(new Set(names).size, 4);
  for (const n of names) assert.match(n, /^Cairo_[1-9]00[A-Za-z]+$/);
});

test("the size scale grows in the documented order", () => {
  const order = ["caption", "bodySmall", "body", "bodyLarge", "title", "heading", "display"] as const;
  for (let i = 1; i < order.length; i++) assert.ok(fontSize[order[i] ?? "caption"] > fontSize[order[i - 1] ?? "caption"], order[i]);
  assert.ok(fontSize.caption >= 12);
  assert.ok(fontSize.body >= 16);
});

test("every role uses a known family and an Arabic-safe line height", () => {
  const families = new Set<string>(Object.values(fontFamily));
  for (const [role, s] of Object.entries(textStyles)) {
    assert.ok(families.has(s.fontFamily), role);
    assert.ok(Object.values(fontSize).includes(s.fontSize as never), `${role} size is not on the scale`);
    assert.ok(s.lineHeight >= s.fontSize * 1.4, `${role} line height too tight`);
    assert.ok(s.lineHeight <= s.fontSize * 2, `${role} line height too loose`);
    assert.deepEqual(Object.keys(s).sort(), ["fontFamily", "fontSize", "lineHeight"], `${role} has an extra property (no fontWeight, no letterSpacing)`);
    assert.ok(Object.isFrozen(s), role);
  }
  assert.ok(Object.isFrozen(textStyles) && Object.isFrozen(fontFamily) && Object.isFrozen(fontSize));
});

test("headings are heavier than body text", () => {
  assert.equal(textStyles.body.fontFamily, fontFamily.regular);
  assert.equal(textStyles.heading.fontFamily, fontFamily.bold);
  assert.equal(textStyles.label.fontFamily, fontFamily.semibold);
});

// The family names must be exactly what the font package exports, or the font silently does not load on the device.
// The package is installed by `pnpm install`; before that this check is skipped (and CI always has it).
const pkg = join(fileURLToPath(new URL("../../../", import.meta.url)), "apps/mobile/node_modules/@expo-google-fonts/cairo");
test("the family names exist in @expo-google-fonts/cairo", { skip: !existsSync(join(pkg, "index.js")) && "package not installed" }, () => {
  const src = readFileSync(join(pkg, "index.js"), "utf8");
  for (const n of Object.values(fontFamily)) assert.ok(src.includes(n), `${n} is not exported by the font package`);
});
