import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, extname } from "node:path";

// Guard for "tables and lists" (task 3.12). Textual scan, not a proof: the decisions are tested in lists.test.ts, and how the table and the cards
// look and behave is checked on a device. It keeps the screens from drifting away from the rules.
const root = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP = new Set(["node_modules", ".expo", "android", "build", "dist"]);
const read = (path: string) => readFileSync(join(root, path), "utf8");
const count = (text: string, re: RegExp) => (text.match(re) ?? []).length;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    if (SKIP.has(n)) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [".ts", ".tsx"].includes(extname(p)) ? [p] : [];
  });
}
const mobile = files(join(root, "apps/mobile"));
const VIEW = "apps/mobile/src/components/DataList.tsx";
const PREVIEW = "apps/mobile/src/ListsPreview.tsx";

test("DataList takes every decision from @sis/ui", () => {
  const s = read(VIEW);
  for (const name of [
    "checkList", "listErrorWords", "listLayoutFor", "sortRows", "nextSort", "cellView", "rowLabel", "cardPlan", "sortControlLabel", "sortIndicator",
    "tableColors", "itemCountText", "columnWeight", "columnAlign", "TABLE_METRICS", "LIST_RENDER", "COLUMN_MIN_WIDTH",
  ]) {
    assert.match(s, new RegExp(`\\b${name}\\b`), name);
  }
});

test("a list that cannot be drawn safely is not drawn: the error comes before any row, and it has no retry", () => {
  const s = read(VIEW);
  const refusal = s.indexOf('if (problem !== null) return <ErrorState kind="read" words={listErrorWords(problem)} />');
  assert.ok(refusal > 0, "the refusal exists");
  assert.ok(refusal < s.indexOf("const body ="), "the refusal comes before the rows are built");
  assert.doesNotMatch(s.slice(refusal, refusal + 140), /onRetry/);
});

test("every hook runs before the refusal (a list that becomes drawable again must not break the order of hooks)", () => {
  const s = read(VIEW);
  const refusal = s.indexOf("if (problem !== null) return");
  for (const hook of ["useTheme()", "useState<number | null>(null)", "useState<SortState | null>(initialSort)", "useMemo(", "useCallback("]) {
    const at = s.indexOf(hook, s.indexOf("export function DataList"));
    assert.ok(at > 0 && at < refusal, hook);
  }
});

test("nothing is drawn until the container is measured, and the look follows the measured width (cards when unknown)", () => {
  const s = read(VIEW);
  assert.match(s, /onLayout=\{onLayout\}/);
  assert.match(s, /e\.nativeEvent\.layout\.width/);
  assert.match(s, /const kind = listLayoutFor\(width, columns\);/);
  assert.match(s, /\{width === null \? null : body\}/);
});

test("a table never scrolls sideways and the sort is not done by the view itself", () => {
  const s = read(VIEW);
  assert.doesNotMatch(s, /\bhorizontal\b/);
  assert.doesNotMatch(s, /\.sort\(|\.toSorted\(|localeCompare/);
});

test("the default list is virtualized with the settings of @sis/ui, has stable keys, and keeps its end clear of the system bar", () => {
  const s = read(VIEW);
  assert.match(s, /<FlatList/);
  assert.match(s, /keyExtractor=\{keyOf\}/);
  assert.match(s, /initialNumToRender=\{LIST_RENDER\.initialNumToRender\}/);
  assert.match(s, /maxToRenderPerBatch=\{LIST_RENDER\.maxToRenderPerBatch\}/);
  assert.match(s, /windowSize=\{LIST_RENDER\.windowSize\}/);
  assert.match(s, /paddingBottom: layout\.scrollBottomClearance/);
  assert.match(s, /stickyHeaderIndices: \[0\]/);
});

test("no dead button: a row is tappable only when the screen gave its handler, and a sort control exists only for a sortable column", () => {
  const s = read(VIEW);
  assert.equal(count(s, /if \(onPress === undefined\)/g), 2); // the table row and the card row
  assert.match(s, /if \(col\.sortable !== true\)/);
  assert.match(s, /columns\.filter\(\(c\) => c\.sortable === true\)/);
  assert.match(s, /if \(sortable\.length === 0\) return null;/);
});

test("a row is one item for a screen reader, and a sort control says what it does and what it is now", () => {
  const s = read(VIEW);
  assert.equal(count(s, /accessible accessibilityLabel=\{label\}/g), 2);
  assert.equal(count(s, /accessibilityLabel=\{sortControlLabel\(col\.header, active\)\}/g), 2);
  assert.equal(count(s, /accessibilityState=\{\{ selected: active !== null \}\}/g), 2);
  assert.match(s, /accessibilityLiveRegion="polite"/);
  assert.match(s, /accessibilityRole="list"/);
});

test("the view never reads the clock, the network, the permissions or the database", () => {
  const s = read(VIEW);
  assert.doesNotMatch(s, /Date\.now\(|new Date\(|fetch\(|XMLHttpRequest|navigator\.onLine/);
  assert.doesNotMatch(s, /@sis\/db|@sis\/core|\bstorage\b|PERMISSIONS|hasPermission/);
});

test("the view shows fixed words only, logs nothing and never shows an exception text", () => {
  for (const f of [VIEW, PREVIEW, "packages/ui/src/lists.ts"]) {
    const s = read(f);
    assert.doesNotMatch(s, /\bconsole\./, f);
    assert.doesNotMatch(s, /\b(?:error|err|e)\.message\b/, f);
  }
});

test("@sis/ui lists stay free of React Native and of the app", () => {
  const s = read("packages/ui/src/lists.ts");
  assert.doesNotMatch(s, /from "react|from "react-native|@sis\/db|@sis\/core/);
});

test("the try-out card is temporary, says its numbers are made up, touches no data, and is used only by the temporary screen", () => {
  const p = read(PREVIEW);
  assert.match(p, /مؤقت/);
  assert.match(p, /مختلقة/);
  assert.doesNotMatch(p, /@sis\/db|@sis\/core|\bstorage\b|fetch\(/);
  const users = mobile.filter((f) => /\bListsPreview\b/.test(readFileSync(f, "utf8"))).map((f) => f.slice(root.length)).sort();
  assert.deepEqual(users, ["apps/mobile/src/ListsPreview.tsx", "apps/mobile/src/SignedInScreen.tsx"]);
});

test("the try-out card invents no medicine data and covers the hard cases", () => {
  const p = read(PREVIEW);
  assert.match(p, /عنصر تجريبي/);
  assert.doesNotMatch(p, /باراسيتامول|أموكسيسيلين|ملغ|mg\b/i);
  for (const hard of ["HIDDEN_CELL", "Number.NaN", "qty: 0", "qty: -3"]) assert.ok(p.includes(hard), hard);
});

test("the try-out card shows the list through DataList, embedded in the temporary screen", () => {
  assert.match(read(PREVIEW), /<DataList embedded /);
});
