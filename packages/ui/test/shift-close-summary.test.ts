// Task 4.19.4ب. The shared words of the immediate shift-close summary.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CASH_MOVEMENT_TYPES } from "../../core/src/cash-shift.ts";
import { shiftCloseSummaryWords } from "../src/index.ts";

test("the summary has matching, non-empty Arabic and English words", () => {
  const ar = shiftCloseSummaryWords("ar");
  const en = shiftCloseSummaryWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  assert.deepEqual(Object.keys(en.types), Object.keys(ar.types));
  assert.deepEqual(Object.keys(ar.types), [...CASH_MOVEMENT_TYPES]);
  assert.deepEqual(Object.keys(ar.kinds), ["balanced", "surplus", "shortage"]);
  for (const language of ["ar", "en"] as const) {
    const words = shiftCloseSummaryWords(language);
    for (const value of [...Object.values(words), ...Object.values(words.types), ...Object.values(words.kinds)]) {
      if (typeof value === "string") assert.ok(value.trim().length > 0);
    }
  }
});

test("the summary component displays the result from core, including every movement type and signed difference", () => {
  const component = readFileSync(new URL("../../../apps/mobile/src/ShiftCloseSummary.tsx", import.meta.url), "utf8");
  assert.match(component, /result\.expected/);
  assert.match(component, /result\.counted/);
  assert.match(component, /result\.difference/);
  assert.match(component, /result\.movementCount/);
  assert.match(component, /result\.totals\[type\]/);
  assert.match(component, /result\.closedAt/);
  assert.match(component, /CASH_MOVEMENT_TYPES\.map/);
  assert.doesNotMatch(component, /\.insert\(|\.update\(|\.transaction\(|console\./);
});
