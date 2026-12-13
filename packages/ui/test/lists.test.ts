import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ACCESS_TEXT, COLUMN_KINDS, COLUMN_MIN_WIDTH, HIDDEN_CELL, LIST_RENDER, LIST_TEXT, TABLE_METRICS, TABLE_RULES, THEME_MODES,
  cardPlan, cellView, checkList, columnAlign, columnWeight, contrastRatio, formatNumber, getColors, isolateLtr, itemCountText,
  layout, listErrorWords, listLayoutFor, nextSort, rowLabel, sortControlLabel, sortIndicator, sortRows, space, tableColors, tableNeededWidth,
  type CellValue, type ColumnDef, type SortState,
} from "../src/index.ts";

interface Item { readonly id: string; readonly name?: CellValue; readonly code?: CellValue; readonly qty?: CellValue }

const name: ColumnDef<Item> = { id: "name", header: "الاسم", kind: "text", value: (r) => r.name, sortable: true, primary: true };
const code: ColumnDef<Item> = { id: "code", header: "الرمز", kind: "code", value: (r) => r.code, sortable: true };
const qty: ColumnDef<Item> = { id: "qty", header: "الكمية", kind: "number", value: (r) => r.qty, sortable: true };
const columns = [name, code, qty] as const;
const keyOf = (r: Item): string => r.id;

// ---------------------------------------------------------------- numbers

test("formatNumber: digits 0-9, thousands comma, decimal point", () => {
  assert.equal(formatNumber(0), "0");
  assert.equal(formatNumber(7), "7");
  assert.equal(formatNumber(1234), "1,234");
  assert.equal(formatNumber(1234567.5), "1,234,567.5");
  assert.equal(formatNumber(-1500), "-1,500");
  assert.equal(formatNumber(999), "999");
  assert.equal(formatNumber(1000), "1,000");
});

test("formatNumber: never rounds unless decimals are asked, and removes floating point noise", () => {
  assert.equal(formatNumber(12.5), "12.5");
  assert.equal(formatNumber(0.1 + 0.2), "0.3");
  assert.equal(formatNumber(12.5, 2), "12.50");
  assert.equal(formatNumber(12.5, 0), "13");
  assert.equal(formatNumber(1234.5, 2), "1,234.50");
});

test("formatNumber: minus zero is never shown, and a bad decimals value is ignored", () => {
  assert.equal(formatNumber(-0), "0");
  assert.equal(formatNumber(-0.001, 2), "0.00");
  assert.equal(formatNumber(2.5, -1), "2.5");
  assert.equal(formatNumber(2.5, 9), "2.5");
  assert.equal(formatNumber(2.5, 1.5), "2.5");
  assert.equal(formatNumber(2.5, Number.NaN), "2.5");
});

test("formatNumber: not finite or too large is null, never 'NaN' or 'Infinity'", () => {
  for (const v of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 1e15, -1e15, 1e21]) assert.equal(formatNumber(v), null, String(v));
  assert.equal(formatNumber(999_999_999_999_999), "999,999,999,999,999");
});

test("formatNumber: a long whole number keeps every digit (no silent rounding of big quantities)", () => {
  assert.equal(formatNumber(1234567890123), "1,234,567,890,123");
  assert.equal(formatNumber(123456789012345), "123,456,789,012,345");
  assert.equal(formatNumber(-9007199254740), "-9,007,199,254,740");
});

test("formatNumber: small numbers in exponent form are written out", () => {
  assert.equal(formatNumber(0.0000001), "0.0000001");
});

// ---------------------------------------------------------------- cells

test("isolateLtr wraps a run and leaves nothing empty", () => {
  assert.equal(isolateLtr("-5"), "\u202A-5\u202C");
  assert.equal(isolateLtr(""), "");
});

test("a text cell shows its text trimmed; a number and a code cell are kept left-to-right", () => {
  assert.deepEqual(cellView(name, { id: "1", name: "  منتج  " }), { kind: "value", text: "منتج", label: "منتج", ltr: false });
  assert.deepEqual(cellView(qty, { id: "1", qty: -3 }), { kind: "value", text: "\u202A-3\u202C", label: "-3", ltr: true });
  assert.deepEqual(cellView(code, { id: "1", code: "AB/12" }), { kind: "value", text: "\u202AAB/12\u202C", label: "AB/12", ltr: true });
});

test("zero is a value, not a missing cell", () => {
  const v = cellView(qty, { id: "1", qty: 0 });
  assert.equal(v.kind, "value");
  assert.equal(v.label, "0");
});

test("missing: null, undefined, empty and blank text all say 'غير محدد' and never draw an empty cell", () => {
  for (const q of [null, undefined, "", "   "] as CellValue[]) {
    for (const c of columns) {
      const v = cellView(c, { id: "1", name: q, code: q, qty: q });
      assert.equal(v.kind, "missing");
      assert.equal(v.text, LIST_TEXT.missing);
      assert.notEqual(v.text.trim(), "");
    }
  }
});

test("hidden by permission: the dash of 3.11 with its own spoken words, never 0 and never empty", () => {
  const v = cellView(qty, { id: "1", qty: HIDDEN_CELL });
  assert.deepEqual(v, { kind: "hidden", text: ACCESS_TEXT.hiddenValue, label: ACCESS_TEXT.hiddenValueLabel, ltr: false });
  assert.notEqual(v.text, "0");
  assert.notEqual(v.label, v.text, "the spoken words are not the bare dash");
});

test("invalid: a string in a number column, a non-finite number, or a column that throws says 'غير صالح'", () => {
  assert.equal(cellView(qty, { id: "1", qty: "12" }).kind, "invalid");
  assert.equal(cellView(qty, { id: "1", qty: Number.NaN }).kind, "invalid");
  assert.equal(cellView(name, { id: "1", name: Number.POSITIVE_INFINITY }).kind, "invalid");
  const bad: ColumnDef<Item> = { id: "x", header: "س", kind: "text", value: () => { throw new Error("secret detail"); } };
  const v = cellView(bad, { id: "1" });
  assert.equal(v.kind, "invalid");
  assert.equal(v.text, LIST_TEXT.invalid);
  assert.doesNotMatch(JSON.stringify(v), /secret/);
});

test("a number in a text or code column is shown as it is (a numeric barcode)", () => {
  assert.equal(cellView(code, { id: "1", code: 6281001 }).label, "6281001");
  assert.equal(cellView(name, { id: "1", name: 12 }).label, "12");
});

test("decimals on a number column are applied", () => {
  const price: ColumnDef<Item> = { id: "p", header: "السعر", kind: "number", value: (r) => r.qty, decimals: 2 };
  assert.equal(cellView(price, { id: "1", qty: 5 }).label, "5.00");
});

test("columnAlign: numbers at the end edge, the rest at the start edge", () => {
  assert.equal(columnAlign("number"), "end");
  assert.equal(columnAlign("text"), "start");
  assert.equal(columnAlign("code"), "start");
});

test("rowLabel reads the whole row as one sentence", () => {
  assert.equal(rowLabel(columns, { id: "1", name: "منتج", code: "A1", qty: 5 }), "الاسم: منتج، الرمز: A1، الكمية: 5");
  assert.equal(rowLabel(columns, { id: "1", name: "منتج", qty: HIDDEN_CELL }), `الاسم: منتج، الرمز: ${LIST_TEXT.missing}، الكمية: ${ACCESS_TEXT.hiddenValueLabel}`);
});

// ---------------------------------------------------------------- drawable or not

test("checkList accepts good columns and rows (also no rows)", () => {
  assert.equal(checkList(columns, [{ id: "a" }, { id: "b" }], keyOf), null);
  assert.equal(checkList(columns, [], keyOf), null);
});

test("checkList refuses a list without columns", () => {
  assert.equal(checkList([], [{ id: "a" }], keyOf), "noColumns");
});

test("checkList refuses a bad column: repeated id, empty id, header without words, unknown kind, no accessor", () => {
  assert.equal(checkList([name, { ...code, id: "name" }], [], keyOf), "badColumn");
  assert.equal(checkList([{ ...name, id: " " }], [], keyOf), "badColumn");
  assert.equal(checkList([{ ...name, header: "  " }], [], keyOf), "badColumn");
  assert.equal(checkList([{ ...name, kind: "money" as never }], [], keyOf), "badColumn");
  assert.equal(checkList([{ ...name, value: undefined as never }], [], keyOf), "badColumn");
});

test("checkList refuses an empty, non-text or throwing key, and a repeated key", () => {
  assert.equal(checkList(columns, [{ id: "" }], keyOf), "badKey");
  assert.equal(checkList(columns, [{ id: "  " }], keyOf), "badKey");
  assert.equal(checkList(columns, [{ id: "a" }], () => 5 as never), "badKey");
  assert.equal(checkList(columns, [{ id: "a" }], () => { throw new Error("x"); }), "badKey");
  assert.equal(checkList(columns, [{ id: "a" }, { id: "b" }, { id: "a" }], keyOf), "duplicateKey");
});

test("the error words are fixed, say nothing was changed, and carry no key", () => {
  for (const p of ["noColumns", "badColumn", "badKey", "duplicateKey"] as const) {
    const w = listErrorWords(p);
    assert.equal(w.title, LIST_TEXT.errorTitle);
    assert.match(w.message, /لم يتغيّر أي شيء في بياناتك/);
  }
  assert.notEqual(listErrorWords("badKey").message, listErrorWords("badColumn").message);
});

// ---------------------------------------------------------------- table or cards

test("an unknown, bad or narrow width gives cards; a wide enough one gives a table", () => {
  const three = [name, code, qty];
  assert.equal(listLayoutFor(null, three), "cards");
  assert.equal(listLayoutFor(Number.NaN, three), "cards");
  assert.equal(listLayoutFor(Number.POSITIVE_INFINITY, three), "cards");
  assert.equal(listLayoutFor(360, three), "cards");
  assert.equal(listLayoutFor(TABLE_RULES.minWidth - 1, three), "cards");
  assert.equal(listLayoutFor(TABLE_RULES.minWidth, three), "table");
  assert.equal(listLayoutFor(1024, three), "table");
});

test("a table is drawn only when every column gets its minimum width", () => {
  const many: ColumnDef<Item>[] = Array.from({ length: 7 }, (_, i) => ({ id: `c${i}`, header: `ع${i}`, kind: "text", value: () => "x" }));
  const need = tableNeededWidth(many);
  assert.equal(need, 7 * COLUMN_MIN_WIDTH.text);
  assert.equal(listLayoutFor(need - 1, many), "cards");
  assert.equal(listLayoutFor(need, many), "table");
});

test("column minimum widths are on the 4-point scale and in order", () => {
  for (const k of COLUMN_KINDS) assert.equal(COLUMN_MIN_WIDTH[k] % 4, 0, k);
  assert.ok(COLUMN_MIN_WIDTH.number < COLUMN_MIN_WIDTH.code && COLUMN_MIN_WIDTH.code < COLUMN_MIN_WIDTH.text);
});

test("columnWeight: a good weight is kept, a bad one is 1", () => {
  assert.equal(columnWeight({ ...name, weight: 3 }), 3);
  for (const w of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, undefined]) assert.equal(columnWeight({ ...name, weight: w }), 1, String(w));
});

test("cardPlan: the primary column is the title, else the first; no column is dropped", () => {
  const a = cardPlan(columns);
  assert.equal(a?.title.id, "name");
  assert.deepEqual(a?.details.map((c) => c.id), ["code", "qty"]);
  const b = cardPlan([code, qty, { ...name, primary: true }]);
  assert.equal(b?.title.id, "name");
  assert.deepEqual(b?.details.map((c) => c.id), ["code", "qty"]);
  const c = cardPlan([code, qty]);
  assert.equal(c?.title.id, "code");
  assert.equal(cardPlan([]), null);
});

// ---------------------------------------------------------------- sorting

test("nextSort cycles ascending, descending, none; a new column starts ascending", () => {
  let s: SortState | null = null;
  s = nextSort(columns, s, "name");
  assert.deepEqual(s, { columnId: "name", direction: "asc" });
  s = nextSort(columns, s, "name");
  assert.deepEqual(s, { columnId: "name", direction: "desc" });
  s = nextSort(columns, s, "name");
  assert.equal(s, null);
  s = nextSort(columns, { columnId: "name", direction: "desc" }, "qty");
  assert.deepEqual(s, { columnId: "qty", direction: "asc" });
});

test("nextSort ignores an unknown column and a column that cannot be sorted", () => {
  const cur: SortState = { columnId: "name", direction: "asc" };
  assert.equal(nextSort(columns, cur, "nope"), cur);
  assert.equal(nextSort([{ ...name, sortable: false }], null, "name"), null);
  assert.equal(nextSort([{ ...name, sortable: undefined }], null, "name"), null);
});

const ids = (rows: readonly Item[]) => rows.map((r) => r.id).join(",");

test("numbers sort by value, not by text", () => {
  const rows: Item[] = [{ id: "a", qty: 10 }, { id: "b", qty: 9 }, { id: "c", qty: 100 }, { id: "d", qty: -5 }];
  assert.equal(ids(sortRows(rows, columns, { columnId: "qty", direction: "asc" })), "d,b,a,c");
  assert.equal(ids(sortRows(rows, columns, { columnId: "qty", direction: "desc" })), "c,a,b,d");
});

test("Arabic text sorts in letter order, ignores hamza and diacritics, and numbers inside text sort as numbers", () => {
  const rows: Item[] = [{ id: "t", name: "تمر" }, { id: "b", name: "باب" }, { id: "a", name: "أمل" }, { id: "k", name: "كتاب" }];
  assert.equal(ids(sortRows(rows, columns, { columnId: "name", direction: "asc" })), "a,b,t,k");
  const nums: Item[] = [{ id: "10", name: "منتج 10" }, { id: "2", name: "منتج 2" }, { id: "1", name: "منتج 1" }];
  assert.equal(ids(sortRows(nums, columns, { columnId: "name", direction: "asc" })), "1,2,10");
  const hamza: Item[] = [{ id: "x", name: "ب" }, { id: "y", name: "أ" }];
  assert.equal(ids(sortRows(hamza, columns, { columnId: "name", direction: "asc" })), "y,x");
});

test("rows without a value are last in BOTH directions (missing, hidden, blank, invalid)", () => {
  const rows: Item[] = [
    { id: "m", qty: null }, { id: "h", qty: HIDDEN_CELL }, { id: "a", qty: 2 }, { id: "n", qty: Number.NaN }, { id: "b", qty: 1 }, { id: "s", qty: "7" },
  ];
  assert.equal(ids(sortRows(rows, columns, { columnId: "qty", direction: "asc" })), "b,a,m,h,n,s");
  assert.equal(ids(sortRows(rows, columns, { columnId: "qty", direction: "desc" })), "a,b,m,h,n,s");
});

test("the sort is stable: equal values keep the order they came in, in both directions", () => {
  const rows: Item[] = [{ id: "1", qty: 5 }, { id: "2", qty: 5 }, { id: "3", qty: 1 }, { id: "4", qty: 5 }];
  assert.equal(ids(sortRows(rows, columns, { columnId: "qty", direction: "asc" })), "3,1,2,4");
  assert.equal(ids(sortRows(rows, columns, { columnId: "qty", direction: "desc" })), "1,2,4,3");
});

test("sortRows never changes its input, and no sort returns the rows as they came", () => {
  const rows: Item[] = [{ id: "b", qty: 2 }, { id: "a", qty: 1 }];
  const copy = rows.map((r) => ({ ...r }));
  const out = sortRows(rows, columns, { columnId: "qty", direction: "asc" });
  assert.deepEqual(rows, copy);
  assert.notEqual(out, rows);
  assert.equal(sortRows(rows, columns, null), rows);
});

test("sortRows by an unknown or unsortable column leaves the order as it came", () => {
  const rows: Item[] = [{ id: "b", qty: 2 }, { id: "a", qty: 1 }];
  assert.equal(sortRows(rows, columns, { columnId: "nope", direction: "asc" }), rows);
  assert.equal(sortRows(rows, [{ ...qty, sortable: false }], { columnId: "qty", direction: "asc" }), rows);
});

test("a throwing column sorts last instead of crashing", () => {
  const bad: ColumnDef<Item> = { id: "bad", header: "س", kind: "number", sortable: true, value: (r) => { if (r.id === "x") throw new Error("boom"); return r.qty; } };
  const rows: Item[] = [{ id: "x", qty: 0 }, { id: "y", qty: 3 }, { id: "z", qty: 1 }];
  assert.equal(ids(sortRows(rows, [bad], { columnId: "bad", direction: "asc" })), "z,y,x");
});

test("sorting a large list is fast enough for a phone", () => {
  const rows: Item[] = Array.from({ length: 20000 }, (_, i) => ({ id: String(i), name: `منتج ${(i * 7919) % 20000}`, qty: (i * 31) % 997 }));
  const t0 = performance.now();
  sortRows(rows, columns, { columnId: "name", direction: "asc" });
  sortRows(rows, columns, { columnId: "qty", direction: "desc" });
  assert.ok(performance.now() - t0 < 5000);
});

test("sort words: the indicator and the spoken label say the state and what a press does", () => {
  assert.equal(sortIndicator("asc"), "▲");
  assert.equal(sortIndicator("desc"), "▼");
  assert.equal(sortIndicator(null), "");
  assert.equal(sortControlLabel("الاسم", null), "ترتيب حسب الاسم. اضغط للترتيب تصاعدياً");
  assert.equal(sortControlLabel("الاسم", "asc"), "الاسم، مرتّب تصاعدياً. اضغط للترتيب تنازلياً");
  assert.equal(sortControlLabel("الاسم", "desc"), "الاسم، مرتّب تنازلياً. اضغط لإلغاء الترتيب");
});

// ---------------------------------------------------------------- count

test("itemCountText: Arabic forms, zero and bad counts", () => {
  assert.equal(itemCountText(0), "لا عناصر");
  assert.equal(itemCountText(1), "عنصر واحد");
  assert.equal(itemCountText(2), "عنصران");
  assert.equal(itemCountText(5), "5 عناصر");
  assert.equal(itemCountText(11), "11 عنصراً");
  assert.equal(itemCountText(103), "103 عناصر");
  for (const bad of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(itemCountText(bad), "", String(bad));
  assert.equal(itemCountText(3, { one: "منتج واحد", two: "منتجان", few: "منتجات", many: "منتجاً" }), "3 منتجات");
});

// ---------------------------------------------------------------- colors and measures

test("table colors are readable in all four modes (text 4.5:1 on header, row and pressed row)", () => {
  for (const mode of THEME_MODES) {
    const c = getColors(mode);
    const t = tableColors(c);
    const pairs: [string, string, string][] = [
      ["header text", t.headerText, t.headerBackground],
      ["active header text", t.headerTextActive, t.headerBackground],
      ["row text", t.text, t.rowBackground],
      ["row text pressed", t.text, t.rowPressedBackground],
      ["muted value", t.textMuted, t.rowBackground],
      ["muted value pressed", t.textMuted, t.rowPressedBackground],
    ];
    for (const [label, fg, bg] of pairs) assert.ok(contrastRatio(fg, bg) >= 4.5, `${mode} ${label}: ${contrastRatio(fg, bg).toFixed(2)}`);
  }
});

test("table colors are taken from the palette, nothing is written here", () => {
  const c = getColors("night");
  const t = tableColors(c);
  assert.equal(t.headerBackground, c.surfaceMuted);
  assert.equal(t.rowBackground, c.surface);
  assert.equal(t.border, c.border);
  assert.equal(t.text, c.text);
});

test("a row and a header are never smaller than the touch target", () => {
  assert.ok(TABLE_METRICS.rowMinHeight >= 48 && TABLE_METRICS.headerMinHeight >= 48);
  assert.equal(TABLE_METRICS.rowMinHeight, layout.touchTarget);
  const scale = new Set<number>(Object.values(space));
  assert.ok(scale.has(TABLE_METRICS.cellPaddingHorizontal) && scale.has(TABLE_METRICS.cellPaddingVertical));
});

test("the virtualized list draws a limited window", () => {
  assert.ok(LIST_RENDER.initialNumToRender >= 8 && LIST_RENDER.initialNumToRender <= 20);
  assert.ok(LIST_RENDER.windowSize >= 3 && LIST_RENDER.windowSize <= 11);
  assert.ok(LIST_RENDER.maxToRenderPerBatch >= 1);
});

test("tokens and word tables cannot be changed at runtime", () => {
  for (const o of [LIST_TEXT, TABLE_METRICS, TABLE_RULES, LIST_RENDER, COLUMN_MIN_WIDTH, HIDDEN_CELL]) assert.ok(Object.isFrozen(o));
  assert.throws(() => { (TABLE_RULES as { minWidth: number }).minWidth = 1; }, TypeError);
});

test("@sis/ui lists decide without the clock, chance, console or the network", () => {
  const src = readFileSync(new URL("../src/lists.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Date\.now\(|new Date\(|Math\.random\(|\bconsole\.|fetch\(/);
});
