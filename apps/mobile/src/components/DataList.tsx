// Tables and lists (task 3.12). What is shown, in which look, in which order and with which words is decided in @sis/ui (lists.ts) and tested there.
// Here: the width of the container, the sort state, and the views.
// - One definition (columns + rows), two looks: a TABLE when the container is wide enough for every column, CARDS otherwise (a phone, or too many columns).
//   The width measured is the one of the container, so a side menu or a window resize is taken into account. Until it is measured nothing is drawn (no flash).
// - A list that cannot be drawn safely (a repeated or empty row key, bad columns) is NOT drawn: it shows the fixed-words error of 3.10 instead.
// - Sorting orders only the rows this component HOLDS. A screen that loads its rows in pages must sort in its query.
// - `embedded` is for a SHORT list inside another scrolling screen: plain views, no virtualization. The default is a virtualized FlatList that scrolls by itself
//   (thousands of rows stay smooth) and keeps the end of the last row clear of the system bar (layout.scrollBottomClearance).
// - A row is one item for a screen reader. A sort control says what it does and what it is now. No dead button: a row is tappable only when the screen gave onPressRow.
// - Nothing here reads the clock, the network, the permissions or the database: the screen passes in what it knows (and HIDDEN_CELL where a value is hidden).
import { useCallback, useMemo, useState, type ReactElement } from "react";
import { FlatList, StyleSheet, Text, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import { FocusPressable } from "./FocusPressable";
import { COLUMN_MIN_WIDTH, DEFAULT_LANGUAGE, LIST_RENDER, TABLE_METRICS, buttonColors, buttonMetrics, cardPlan, checkList, columnAlign, columnWeight, itemCountText, stateWords, layout, listLayoutFor, nextSort, sortIndicator, sortRows, tableColors, textStyles, writingDirectionFor, type ColumnDef, type CountForms, type SortDirection, type SortState, type TableColors } from "@sis/ui";
import { useTheme } from "../theme";
import { useWords } from "../language";
import { Card, CardText } from "./Card";
import { ErrorState } from "./StateViews";

const direction = writingDirectionFor(DEFAULT_LANGUAGE);

const styles = StyleSheet.create({
  root: { width: "100%" },
  rootFill: { width: "100%", flex: 1 },
  head: { width: "100%", gap: TABLE_METRICS.gap },
  stack: { width: "100%", gap: TABLE_METRICS.gap },
  cardStack: { gap: TABLE_METRICS.gap },
  cardGap: { height: TABLE_METRICS.gap },
  sortBar: { gap: TABLE_METRICS.chipGap },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: TABLE_METRICS.chipGap },
  chip: { alignItems: "center", justifyContent: "center" },
  detail: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start", gap: TABLE_METRICS.gap },
  listContent: { paddingBottom: layout.scrollBottomClearance },
});

// ---------------------------------------------------------------- table

/** The box of one column in the header and in every row: the same weights and minimum widths, so the cells line up. */
function cellBox<Row>(column: ColumnDef<Row>): ViewStyle {
  return {
    flexGrow: columnWeight(column),
    flexShrink: 1,
    flexBasis: 0,
    minWidth: COLUMN_MIN_WIDTH[column.kind],
    justifyContent: "center",
    alignItems: columnAlign(column.kind) === "end" ? "flex-end" : "flex-start",
    paddingHorizontal: TABLE_METRICS.cellPaddingHorizontal,
    paddingVertical: TABLE_METRICS.cellPaddingVertical,
  };
}

interface TableHeaderProps<Row> {
  readonly columns: readonly ColumnDef<Row>[];
  readonly sort: SortState | null;
  readonly onSort: (columnId: string) => void;
}

function TableHeader<Row>({ columns, sort, onSort }: TableHeaderProps<Row>) {
  const sortControlLabel = useWords().sortLabel;
  const { colors } = useTheme();
  const look = tableColors(colors);
  return (
    <View
      style={{
        flexDirection: "row", alignItems: "stretch", minHeight: TABLE_METRICS.headerMinHeight, backgroundColor: look.headerBackground,
        borderColor: look.border, borderWidth: TABLE_METRICS.borderWidth,
        borderTopStartRadius: TABLE_METRICS.borderRadius, borderTopEndRadius: TABLE_METRICS.borderRadius, overflow: "hidden",
      }}
    >
      {columns.map((col) => {
        const active: SortDirection | null = sort !== null && sort.columnId === col.id ? sort.direction : null;
        const words = active === null ? col.header : `${col.header} ${sortIndicator(active)}`;
        const textStyle = { ...textStyles.label, color: active === null ? look.headerText : look.headerTextActive, writingDirection: direction };
        if (col.sortable !== true) {
          return (
            <View key={col.id} style={[cellBox(col), { minHeight: TABLE_METRICS.headerMinHeight }]}>
              <Text style={textStyle}>{words}</Text>
            </View>
          );
        }
        return (
          <FocusPressable
            key={col.id}
            accessibilityRole="button"
            accessibilityLabel={sortControlLabel(col.header, active)}
            accessibilityState={{ selected: active !== null }}
            onPress={() => onSort(col.id)}
            style={({ pressed }) => [cellBox(col), { minHeight: TABLE_METRICS.headerMinHeight }, pressed ? { backgroundColor: look.rowBackground } : null]}
          >
            <Text style={textStyle}>{words}</Text>
          </FocusPressable>
        );
      })}
    </View>
  );
}

function rowShape(look: TableColors, isFirst: boolean, isLast: boolean): ViewStyle {
  const w = TABLE_METRICS.borderWidth;
  return {
    flexDirection: "row", alignItems: "stretch", minHeight: TABLE_METRICS.rowMinHeight, borderColor: look.border,
    borderStartWidth: w, borderEndWidth: w, borderTopWidth: isFirst ? 0 : w, borderBottomWidth: isLast ? w : 0,
    ...(isLast ? { borderBottomStartRadius: TABLE_METRICS.borderRadius, borderBottomEndRadius: TABLE_METRICS.borderRadius, overflow: "hidden" as const } : {}),
  };
}

interface TableRowProps<Row> {
  readonly row: Row;
  readonly columns: readonly ColumnDef<Row>[];
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onPress: ((row: Row) => void) | undefined;
}

function TableRow<Row>({ row, columns, isFirst, isLast, onPress }: TableRowProps<Row>) {
  const { cell: cellView, rowLabel } = useWords();
  const { colors } = useTheme();
  const look = tableColors(colors);
  const label = rowLabel(columns, row);
  const cells = columns.map((col) => {
    const cell = cellView(col, row);
    return (
      <View key={col.id} style={cellBox(col)}>
        <Text style={{ ...textStyles.body, color: cell.kind === "value" ? look.text : look.textMuted, writingDirection: direction }}>{cell.text}</Text>
      </View>
    );
  });
  if (onPress === undefined) {
    return <View accessible accessibilityLabel={label} style={[rowShape(look, isFirst, isLast), { backgroundColor: look.rowBackground }]}>{cells}</View>;
  }
  return (
    <FocusPressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => onPress(row)}
      style={({ pressed }) => [rowShape(look, isFirst, isLast), { backgroundColor: pressed ? look.rowPressedBackground : look.rowBackground }]}
    >
      {cells}
    </FocusPressable>
  );
}

// ---------------------------------------------------------------- cards

interface CardRowProps<Row> {
  readonly row: Row;
  readonly columns: readonly ColumnDef<Row>[];
  readonly onPress: ((row: Row) => void) | undefined;
}

function CardRow<Row>({ row, columns, onPress }: CardRowProps<Row>) {
  const { cell: cellView, rowLabel } = useWords();
  const { colors } = useTheme();
  const plan = cardPlan(columns);
  if (plan === null) return null;
  const label = rowLabel(columns, row);
  const title = cellView(plan.title, row);
  const content = (
    <>
      <CardText role="label">{title.text}</CardText>
      {plan.details.map((col) => {
        const cell = cellView(col, row);
        return (
          <View key={col.id} style={styles.detail}>
            <Text style={{ ...textStyles.bodySmall, color: colors.textMuted, writingDirection: direction }}>{col.header}</Text>
            <Text style={{ ...textStyles.body, color: cell.kind === "value" ? colors.text : colors.textMuted, writingDirection: direction, flexShrink: 1 }}>{cell.text}</Text>
          </View>
        );
      })}
    </>
  );
  if (onPress === undefined) {
    return <View accessible accessibilityLabel={label}><Card elevation="none">{content}</Card></View>;
  }
  return <Card elevation="none" onPress={() => onPress(row)} accessibilityLabel={label}>{content}</Card>;
}

function CardGap() {
  return <View style={styles.cardGap} />;
}

// ---------------------------------------------------------------- sort bar of the cards (a card list has no header row)

function SortBar<Row>({ columns, sort, onSort }: TableHeaderProps<Row>) {
  const { list: LIST_TEXT, sortLabel: sortControlLabel } = useWords();
  const { colors } = useTheme();
  const sortable = columns.filter((c) => c.sortable === true);
  if (sortable.length === 0) return null;
  const metrics = buttonMetrics("regular");
  return (
    <View style={styles.sortBar}>
      <Text style={{ ...textStyles.bodySmall, color: colors.textMuted, writingDirection: direction }}>{LIST_TEXT.sortBy}</Text>
      <View style={styles.chips}>
        {sortable.map((col) => {
          const active: SortDirection | null = sort !== null && sort.columnId === col.id ? sort.direction : null;
          const variant = active === null ? "secondary" : "primary";
          const words = active === null ? col.header : `${col.header} ${sortIndicator(active)}`;
          return (
            <FocusPressable
              key={col.id}
              accessibilityRole="button"
              accessibilityLabel={sortControlLabel(col.header, active)}
              accessibilityState={{ selected: active !== null }}
              onPress={() => onSort(col.id)}
              style={({ pressed }) => {
                const c = buttonColors(variant, pressed ? "pressed" : "default", colors);
                return [
                  styles.chip,
                  { minHeight: metrics.minHeight, paddingHorizontal: metrics.paddingHorizontal, paddingVertical: metrics.paddingVertical, borderRadius: metrics.borderRadius, borderWidth: c.border === null ? 0 : metrics.borderWidth },
                  c.background === null ? null : { backgroundColor: c.background },
                  c.border === null ? null : { borderColor: c.border },
                ];
              }}
            >
              {({ pressed }) => {
                const c = buttonColors(variant, pressed ? "pressed" : "default", colors);
                return <Text style={{ ...textStyles[metrics.textRole], color: c.text, textAlign: "center", writingDirection: direction }}>{words}</Text>;
              }}
            </FocusPressable>
          );
        })}
      </View>
    </View>
  );
}

// ---------------------------------------------------------------- the list

export interface DataListProps<Row> {
  readonly columns: readonly ColumnDef<Row>[];
  readonly rows: readonly Row[];
  /** A key that is not empty and not repeated. A list with a bad key is not drawn. */
  readonly keyOf: (row: Row) => string;
  /** Makes every row tappable. Without it no row looks or acts like a button. */
  readonly onPressRow?: ((row: Row) => void) | undefined;
  readonly initialSort?: SortState | null | undefined;
  /** The noun of the count line (default: عنصر). */
  readonly countForms?: CountForms | undefined;
  /** A short list inside another scrolling screen: plain views, no virtualization, no scrolling of its own. */
  readonly embedded?: boolean | undefined;
}

export function DataList<Row>({ columns, rows, keyOf, onPressRow, initialSort = null, countForms, embedded = false }: DataListProps<Row>) {
  const words = useWords();
  const listErrorWords = words.listError;
  const english = words.list !== stateWords("ar").list;
  const { colors } = useTheme();
  const [width, setWidth] = useState<number | null>(null);
  const [sort, setSort] = useState<SortState | null>(initialSort);
  const problem = useMemo(() => checkList(columns, rows, keyOf), [columns, rows, keyOf]);
  const sorted = useMemo<readonly Row[]>(() => (problem === null ? sortRows(rows, columns, sort) : []), [problem, rows, columns, sort]);
  const onSort = useCallback((columnId: string) => setSort((current) => nextSort(columns, current, columnId)), [columns]);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const next = e.nativeEvent.layout.width;
    setWidth((previous) => (previous === next ? previous : next));
  }, []);

  if (problem !== null) return <ErrorState kind="read" words={listErrorWords(problem)} />; // a list that cannot be drawn safely is never drawn

  const kind = listLayoutFor(width, columns);
  const head = (
    <View style={embedded ? styles.head : [styles.head, { backgroundColor: colors.background }]}>
      <Text accessibilityLiveRegion="polite" style={{ ...textStyles.bodySmall, color: colors.textMuted, writingDirection: direction }}>{english ? words.itemCount(rows.length) : itemCountText(rows.length, countForms)}</Text>
      {kind === "table" ? <TableHeader columns={columns} sort={sort} onSort={onSort} /> : <SortBar columns={columns} sort={sort} onSort={onSort} />}
    </View>
  );
  const renderRow = (row: Row, index: number): ReactElement =>
    kind === "table"
      ? <TableRow row={row} columns={columns} isFirst={index === 0} isLast={index === sorted.length - 1} onPress={onPressRow} />
      : <CardRow row={row} columns={columns} onPress={onPressRow} />;

  const body = embedded ? (
    <View style={styles.stack}>
      {head}
      <View accessibilityRole="list" style={kind === "cards" ? styles.cardStack : null}>
        {sorted.map((row, index) => <View key={keyOf(row)}>{renderRow(row, index)}</View>)}
      </View>
    </View>
  ) : (
    <FlatList
      accessibilityRole="list"
      data={sorted}
      keyExtractor={keyOf}
      renderItem={({ item, index }) => renderRow(item, index)}
      ListHeaderComponent={head}
      ItemSeparatorComponent={kind === "cards" ? CardGap : undefined}
      initialNumToRender={LIST_RENDER.initialNumToRender}
      maxToRenderPerBatch={LIST_RENDER.maxToRenderPerBatch}
      windowSize={LIST_RENDER.windowSize}
      contentContainerStyle={styles.listContent}
      {...(kind === "table" ? { stickyHeaderIndices: [0] } : {})}
    />
  );

  return <View onLayout={onLayout} style={embedded ? styles.root : styles.rootFill}>{width === null ? null : body}</View>;
}
