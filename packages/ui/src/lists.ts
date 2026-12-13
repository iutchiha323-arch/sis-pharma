// Tables and lists (task 3.12). Pure functions, no React Native: Node tests cover every decision here.
// The app side (apps/mobile/src/components/DataList.tsx) only measures, calls these and draws.
//
// Rules:
// - One list definition, two looks. A wide enough container shows a TABLE (header row, one row per item). Anything narrower, or a table whose
//   columns would not fit, shows CARDS (one card per item). The decision is made on the width of the container, never on the device type,
//   and an unknown width gives cards (cards always fit). A table never scrolls sideways and never cuts a column.
// - A cell is never empty and never a made-up zero. A missing value says "غير محدد", a value hidden by permission is the dash of 3.11 (with its own
//   spoken words), a value that cannot be a number says "غير صالح". A number is never rounded unless its column asks for decimals.
// - Numbers, codes (barcode, batch, phone) and English text are kept left-to-right inside the right-to-left row, so a minus sign or a slash cannot
//   jump to the wrong side. Digits are always 0-9 (what the keyboard of 3.8 stores). Numbers line up at the END edge, text at the START edge.
// - Sorting is stable, understands Arabic letters and numbers inside text ("منتج 2" before "منتج 10"), and puts the rows without a value LAST
//   in both directions. A third press returns to the order the data came in. Sorting here orders only the rows the screen HOLDS: a screen that
//   loads its rows in pages (stage 4) must sort in its query, not here.
// - Every row needs a key that is not empty and not repeated. If it is not so, the list is NOT drawn (a repeated key makes one row show twice and
//   another disappear, and in a pharmacy a stock row that vanishes is a loss). It shows the error of 3.10 instead, in fixed words.
// - Every row is read by a screen reader as ONE item: "الاسم: ...، الكمية: ...". A sort control says what it does and what it is now (words, not
//   only an arrow). A tappable row is at least 48 high.
// - Time is never read here. Nothing here logs.

import type { ColorTokens } from "./colors.ts";
import { ACCESS_TEXT, arabicCount, type CountForms } from "./connectivity.ts";
import { radius } from "./radius.ts";
import { layout, space } from "./spacing.ts";

// ---------------------------------------------------------------- cell values

export const COLUMN_KINDS = ["text", "number", "code"] as const;
/** text: words (start edge). number: a quantity or an amount (end edge, left-to-right). code: barcode, batch, phone (start edge, left-to-right). */
export type ColumnKind = (typeof COLUMN_KINDS)[number];

/** Return this from a column's `value` where the permission of the person hides the value (3.11). It is never drawn as 0 or as an empty cell. */
export const HIDDEN_CELL = Object.freeze({ hidden: true } as const);
export type HiddenCell = typeof HIDDEN_CELL;
export type CellValue = string | number | null | undefined | HiddenCell;

function isHidden(value: unknown): value is HiddenCell {
  return typeof value === "object" && value !== null && (value as { readonly hidden?: unknown }).hidden === true;
}

export interface ColumnDef<Row> {
  /** Unique inside one list. */
  readonly id: string;
  /** The words of the column. Required: a column without words is not accepted. */
  readonly header: string;
  readonly kind: ColumnKind;
  readonly value: (row: Row) => CellValue;
  readonly sortable?: boolean | undefined;
  /** The column that is the title of a card (the first column when none says so). */
  readonly primary?: boolean | undefined;
  /** Share of the table width (default 1). */
  readonly weight?: number | undefined;
  /** Number columns: fixed decimals 0 to 6 (rounds for display only). Without it the number is shown as it is. */
  readonly decimals?: number | undefined;
}

export const LIST_TEXT = Object.freeze({
  missing: "غير محدد",
  invalid: "غير صالح",
  invalidLabel: "قيمة غير صالحة",
  noItems: "لا عناصر",
  sortBy: "ترتيب حسب",
  sortedAscending: "مرتّب تصاعدياً",
  sortedDescending: "مرتّب تنازلياً",
  pressToAscending: "اضغط للترتيب تصاعدياً",
  pressToDescending: "اضغط للترتيب تنازلياً",
  pressToClear: "اضغط لإلغاء الترتيب",
  listSeparator: "،",
  errorTitle: "تعذّر عرض القائمة",
  errorRowsMessage: "بعض العناصر بلا معرّف أو بمعرّف مكرر، فلم تُعرض القائمة كي لا يختفي عنصر أو يتكرر. لم يتغيّر أي شيء في بياناتك.",
  errorColumnsMessage: "إعدادات أعمدة هذه القائمة غير صحيحة، فلم تُعرض القائمة. لم يتغيّر أي شيء في بياناتك.",
} as const);

const LRE = "\u202A";
const PDF = "\u202C";

/** Keeps a piece of left-to-right text (a number, a code) in one run inside right-to-left text, so its minus sign and slashes do not jump. */
export function isolateLtr(text: string): string {
  return text === "" ? "" : `${LRE}${text}${PDF}`;
}

const MAX_ABS_NUMBER = 1e15;

/** A number as it is, without the noise of floating point (0.1 + 0.2 is 0.3). */
function plainNumber(n: number): string {
  const text = String(Number(n.toPrecision(15)));
  const out = /e/i.test(text) ? n.toFixed(10).replace(/\.?0+$/, "") : text;
  return out === "-0" ? "0" : out;
}

/** 1234567.5 -> "1,234,567.5". Digits 0-9, comma for thousands, point for decimals. null when it cannot be a number of the app (not finite, or too large). */
export function formatNumber(value: number, decimals?: number): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) >= MAX_ABS_NUMBER) return null;
  const fixed = typeof decimals === "number" && Number.isInteger(decimals) && decimals >= 0 && decimals <= 6 ? value.toFixed(decimals) : null;
  let text = fixed ?? plainNumber(value);
  if (/^-0(\.0+)?$/.test(text)) text = text.slice(1); // "-0.00" is never shown
  const negative = text.startsWith("-");
  const body = negative ? text.slice(1) : text;
  const [whole = "", fraction] = body.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${grouped}${fraction === undefined ? "" : `.${fraction}`}`;
}

export type CellKindOfView = "value" | "missing" | "hidden" | "invalid";

export interface CellView {
  readonly kind: CellKindOfView;
  /** What is drawn (left-to-right values carry their isolation marks). */
  readonly text: string;
  /** What a screen reader says, with no marks. */
  readonly label: string;
  readonly ltr: boolean;
}

const MISSING: CellView = Object.freeze({ kind: "missing", text: LIST_TEXT.missing, label: LIST_TEXT.missing, ltr: false });
const INVALID: CellView = Object.freeze({ kind: "invalid", text: LIST_TEXT.invalid, label: LIST_TEXT.invalidLabel, ltr: false });
const HIDDEN: CellView = Object.freeze({ kind: "hidden", text: ACCESS_TEXT.hiddenValue, label: ACCESS_TEXT.hiddenValueLabel, ltr: false });

function shown(label: string, ltr: boolean): CellView {
  return { kind: "value", text: ltr ? isolateLtr(label) : label, label, ltr };
}

/** What one cell shows. A column that throws gives "invalid" (a screen never crashes because of one bad value). */
export function cellView<Row>(column: ColumnDef<Row>, row: Row): CellView {
  let raw: CellValue;
  try {
    raw = column.value(row);
  } catch {
    return INVALID;
  }
  if (isHidden(raw)) return HIDDEN;
  if (raw === null || raw === undefined) return MISSING;
  if (typeof raw === "string") {
    const text = raw.trim();
    if (text === "") return MISSING;
    if (column.kind === "number") return INVALID; // a string is never guessed to be a number
    return shown(text, column.kind === "code");
  }
  if (typeof raw === "number") {
    if (column.kind === "number") {
      const text = formatNumber(raw, column.decimals);
      return text === null ? INVALID : shown(text, true);
    }
    return Number.isFinite(raw) ? shown(plainNumber(raw), column.kind === "code") : INVALID;
  }
  return INVALID;
}

/** Numbers line up at the end edge, everything else at the start edge. */
export function columnAlign(kind: ColumnKind): "start" | "end" {
  return kind === "number" ? "end" : "start";
}

/** "الاسم: ...، الكمية: ..." — the whole row as one sentence for a screen reader. */
export function rowLabel<Row>(columns: readonly ColumnDef<Row>[], row: Row): string {
  return columns.map((c) => `${c.header}: ${cellView(c, row).label}`).join(`${LIST_TEXT.listSeparator} `);
}

// ---------------------------------------------------------------- is the list drawable at all

export type ListProblem = "noColumns" | "badColumn" | "badKey" | "duplicateKey";

/**
 * null when the columns and the rows can be drawn. Otherwise the reason, and the list must NOT be drawn.
 * A repeated or empty row key is refused because a list with repeated keys draws one row twice and loses another.
 */
export function checkList<Row>(columns: readonly ColumnDef<Row>[], rows: readonly Row[], keyOf: (row: Row) => string): ListProblem | null {
  if (!Array.isArray(columns) || columns.length === 0) return "noColumns";
  const ids = new Set<string>();
  for (const c of columns) {
    const ok =
      typeof c.id === "string" && c.id.trim() !== "" && !ids.has(c.id) &&
      typeof c.header === "string" && c.header.trim() !== "" &&
      (COLUMN_KINDS as readonly string[]).includes(c.kind) && typeof c.value === "function";
    if (!ok) return "badColumn";
    ids.add(c.id);
  }
  const keys = new Set<string>();
  for (const row of rows) {
    let key: unknown;
    try {
      key = keyOf(row);
    } catch {
      return "badKey";
    }
    if (typeof key !== "string" || key.trim() === "") return "badKey";
    if (keys.has(key)) return "duplicateKey";
    keys.add(key);
  }
  return null;
}

/** The words of the error shown instead of a list that cannot be drawn. Fixed words: no key and no exception text. */
export function listErrorWords(problem: ListProblem): { readonly title: string; readonly message: string } {
  const columns = problem === "noColumns" || problem === "badColumn";
  return { title: LIST_TEXT.errorTitle, message: columns ? LIST_TEXT.errorColumnsMessage : LIST_TEXT.errorRowsMessage };
}

// ---------------------------------------------------------------- table or cards

/** The whole width of a column, padding included. A table is drawn only when every column gets at least this. */
export const COLUMN_MIN_WIDTH = Object.freeze({ text: 144, number: 96, code: 128 } as const satisfies Record<ColumnKind, number>);

export const TABLE_RULES = Object.freeze({
  /** Below this width rows are cards (the width of the smallest tablets). */
  minWidth: 600,
} as const);

export type ListLayout = "cards" | "table";

export function tableNeededWidth<Row>(columns: readonly ColumnDef<Row>[]): number {
  return columns.reduce((sum, c) => sum + COLUMN_MIN_WIDTH[c.kind], 0);
}

/** A table when the container is wide enough for the rule and for every column. Anything else, including an unknown width, is cards. */
export function listLayoutFor<Row>(containerWidth: number | null, columns: readonly ColumnDef<Row>[]): ListLayout {
  if (containerWidth === null || typeof containerWidth !== "number" || !Number.isFinite(containerWidth)) return "cards";
  if (containerWidth < TABLE_RULES.minWidth) return "cards";
  return containerWidth >= tableNeededWidth(columns) ? "table" : "cards";
}

export function columnWeight<Row>(column: ColumnDef<Row>): number {
  const w = column.weight;
  return typeof w === "number" && Number.isFinite(w) && w > 0 ? w : 1;
}

export interface CardPlan<Row> {
  readonly title: ColumnDef<Row>;
  readonly details: readonly ColumnDef<Row>[];
}

/** The title of a card is the primary column (or the first one); every other column is a line under it. No column is dropped. */
export function cardPlan<Row>(columns: readonly ColumnDef<Row>[]): CardPlan<Row> | null {
  const title = columns.find((c) => c.primary === true) ?? columns[0];
  if (title === undefined) return null;
  return { title, details: columns.filter((c) => c !== title) };
}

// ---------------------------------------------------------------- sorting

export type SortDirection = "asc" | "desc";
export interface SortState { readonly columnId: string; readonly direction: SortDirection }

/** One press: a new column goes ascending, the same column goes descending, then back to the order the data came in (null). */
export function nextSort<Row>(columns: readonly ColumnDef<Row>[], current: SortState | null, columnId: string): SortState | null {
  const column = columns.find((c) => c.id === columnId);
  if (column === undefined || column.sortable !== true) return current;
  if (current === null || current.columnId !== columnId) return { columnId, direction: "asc" };
  return current.direction === "asc" ? { columnId, direction: "desc" } : null;
}

type SortKey = { readonly n: number } | { readonly s: string } | null;

function sortKey<Row>(column: ColumnDef<Row>, row: Row): SortKey {
  let raw: CellValue;
  try {
    raw = column.value(row);
  } catch {
    return null;
  }
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return null;
    return column.kind === "number" ? { n: raw } : { s: plainNumber(raw) };
  }
  if (typeof raw === "string") {
    const text = raw.trim();
    return text === "" || column.kind === "number" ? null : { s: text };
  }
  return null; // missing, hidden or unknown: no value to order by
}

type Comparer = { readonly compare: (a: string, b: string) => number };
let cachedComparer: Comparer | undefined;

function comparer(): Comparer {
  if (cachedComparer !== undefined) return cachedComparer;
  try {
    cachedComparer = new Intl.Collator("ar", { numeric: true, sensitivity: "base" });
  } catch {
    cachedComparer = { compare: (a, b) => (a < b ? -1 : a > b ? 1 : 0) };
  }
  return cachedComparer;
}

/** The rows in sort order (a new array; the input is never changed). No sort, or a column that cannot be sorted, returns the rows as they are. */
export function sortRows<Row>(rows: readonly Row[], columns: readonly ColumnDef<Row>[], sort: SortState | null): readonly Row[] {
  if (sort === null) return rows;
  const column = columns.find((c) => c.id === sort.columnId);
  if (column === undefined || column.sortable !== true) return rows;
  const sign = sort.direction === "desc" ? -1 : 1;
  const text = comparer();
  const items = rows.map((row, index) => ({ row, index, key: sortKey(column, row) }));
  items.sort((a, b) => {
    if (a.key === null && b.key === null) return a.index - b.index;
    if (a.key === null) return 1; // rows without a value are last in both directions
    if (b.key === null) return -1;
    let order = 0;
    if ("n" in a.key && "n" in b.key) order = a.key.n < b.key.n ? -1 : a.key.n > b.key.n ? 1 : 0;
    else if ("s" in a.key && "s" in b.key) order = text.compare(a.key.s, b.key.s);
    return order === 0 ? a.index - b.index : order * sign; // equal rows keep their order: the sort is stable
  });
  return items.map((i) => i.row);
}

export function sortIndicator(direction: SortDirection | null): string {
  return direction === "asc" ? "▲" : direction === "desc" ? "▼" : "";
}

/** What a sort control says to a screen reader: the column, its state now, and what a press does. */
export function sortControlLabel(header: string, direction: SortDirection | null): string {
  if (direction === "asc") return `${header}${LIST_TEXT.listSeparator} ${LIST_TEXT.sortedAscending}. ${LIST_TEXT.pressToDescending}`;
  if (direction === "desc") return `${header}${LIST_TEXT.listSeparator} ${LIST_TEXT.sortedDescending}. ${LIST_TEXT.pressToClear}`;
  return `${LIST_TEXT.sortBy} ${header}. ${LIST_TEXT.pressToAscending}`;
}

// ---------------------------------------------------------------- count of items

const ITEM_FORMS: CountForms = Object.freeze({ one: "عنصر واحد", two: "عنصران", few: "عناصر", many: "عنصراً" });

/** "5 عناصر". A list is drawn in parts, so the person is told how many items it holds. A bad count says nothing. */
export function itemCountText(count: number, forms: CountForms = ITEM_FORMS): string {
  if (typeof count !== "number" || !Number.isInteger(count) || count < 0) return "";
  return count === 0 ? LIST_TEXT.noItems : arabicCount(count, forms);
}

// ---------------------------------------------------------------- colors and measures

export interface TableColors {
  readonly headerBackground: string;
  readonly headerText: string;
  readonly headerTextActive: string;
  readonly rowBackground: string;
  readonly rowPressedBackground: string;
  readonly border: string;
  readonly text: string;
  /** Values that are missing, hidden or invalid, and the small labels. */
  readonly textMuted: string;
}

/** Colors only come from the palette passed in (colors.ts stays the single place a color is written). */
export function tableColors(c: Readonly<ColorTokens>): TableColors {
  return {
    headerBackground: c.surfaceMuted,
    headerText: c.textMuted,
    headerTextActive: c.text,
    rowBackground: c.surface,
    rowPressedBackground: c.surfaceMuted,
    border: c.border,
    text: c.text,
    textMuted: c.textMuted,
  };
}

export const TABLE_METRICS = Object.freeze({
  rowMinHeight: layout.touchTarget,
  headerMinHeight: layout.touchTarget,
  cellPaddingHorizontal: space[3],
  cellPaddingVertical: space[2],
  borderRadius: radius.lg,
  borderWidth: 1,
  /** Gap between the cards, between the count line and the header, and inside a card detail line. */
  gap: layout.itemGap,
  chipGap: space[2],
} as const);

/** Settings of the virtualized list: only rows near the screen are drawn, so thousands of rows stay smooth. */
export const LIST_RENDER = Object.freeze({
  initialNumToRender: 12,
  maxToRenderPerBatch: 12,
  windowSize: 7,
} as const);
