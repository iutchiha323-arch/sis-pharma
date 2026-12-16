#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

TASK='SIS PHARMA — approved white workspace visual refresh (part 1)'
SCRIPT_NAME='apply-sis-pharma-visual-refresh.sh'
ROOT="$(git rev-parse --show-toplevel 2>/dev/null || true)"
if [[ -z "$ROOT" ]]; then
  echo 'ERROR: Run this script from inside the SIS PHARMA Git repository.' >&2
  exit 2
fi
cd "$ROOT"

say() { printf '\n[%s] %s\n' 'SIS PHARMA VISUAL' "$*"; }
die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die 'Node.js 22 or newer is required.'
command -v pnpm >/dev/null 2>&1 || die 'pnpm 9.15.0 is required.'
command -v timeout >/dev/null 2>&1 || die 'The timeout command is required so checks cannot run indefinitely.'
command -v python3 >/dev/null 2>&1 || die 'Python 3 is required for the guarded source edits.'
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) process.exit(1)' || die 'Node.js 22 or newer is required.'
[[ "$(pnpm --version)" == '9.15.0' ]] || die "Expected pnpm 9.15.0; found $(pnpm --version)."
[[ "$(git branch --show-current)" == 'main' ]] || die 'Switch to branch main before running this task.'

SELF_REL="$(realpath --relative-to="$ROOT" "$0" 2>/dev/null || basename "$0")"
[[ "$SELF_REL" == "$SCRIPT_NAME" ]] || die "Place $SCRIPT_NAME in the repository root and run it there."
while IFS= read -r status_line; do
  [[ -z "$status_line" ]] && continue
  path="${status_line:3}"
  path="${path#\"}"; path="${path%\"}"
  [[ "$path" == "$SCRIPT_NAME" ]] || die "The worktree is not clean ($path). Commit or stash unrelated changes first."
done < <(git status --porcelain --untracked-files=all)

[[ -f docs/SPEC.md ]] || die 'docs/SPEC.md was not found.'
SPEC_BEFORE="$(sha256sum docs/SPEC.md | awk '{print $1}')"

TOUCHED=(
  apps/mobile/src/components/NavShell.tsx
  apps/mobile/src/SignedInScreen.tsx
  apps/mobile/src/DashboardScreen.tsx
  packages/ui/src/navigation.ts
  packages/ui/src/spacing.ts
  packages/ui/test/navigation.test.ts
  docs/ARCHITECTURE.md
  README.md
)
NEW_FILES=(docs/UI-VISUAL-CHECKLIST.md)
for required in "${TOUCHED[@]}"; do
  [[ -f "$required" ]] || die "Required project file is missing: $required"
done
for file in "${NEW_FILES[@]}"; do
  [[ ! -e "$file" ]] || die "$file already exists; inspect it before rerunning this task."
done

grep -q 'NAV_METRICS = Object.freeze({ railMinWidth: 600, railWidth: 112' packages/ui/src/navigation.ts || die 'Navigation metrics differ from the reviewed baseline; no files were changed.'
grep -q 'maxContentWidth: 960' packages/ui/src/spacing.ts || die 'Workspace width differs from the reviewed baseline; no files were changed.'
grep -q 'The tree keeps its shape on rotation' apps/mobile/src/components/NavShell.tsx || die 'NavShell differs from the reviewed baseline; no files were changed.'
grep -q 'DASHBOARD_PANELS.map' apps/mobile/src/DashboardScreen.tsx || die 'Dashboard panel section was not found.'
grep -q '<Text style={styles.title}>SIS PHARMA</Text>' apps/mobile/src/SignedInScreen.tsx || die 'Signed-in page header differs from the reviewed baseline.'
! grep -q 'Approved PharmaOS white workspace visual refresh' docs/ARCHITECTURE.md || die 'The visual refresh is already recorded in the architecture document.'

TMP="$(mktemp -d)"
BACKUP="$TMP/backup"
mkdir -p "$BACKUP"
for file in "${TOUCHED[@]}"; do
  mkdir -p "$BACKUP/$(dirname "$file")"
  cp -p "$file" "$BACKUP/$file"
done
COMMITTED=0
rollback() {
  local code=$?
  trap - EXIT INT TERM
  if [[ "$COMMITTED" -eq 0 && "$code" -ne 0 ]]; then
    say 'A failure occurred; restoring the task files from the pre-change backup.'
    git restore --staged -- "${TOUCHED[@]}" 2>/dev/null || true
    for file in "${TOUCHED[@]}"; do
      cp -p "$BACKUP/$file" "$file"
    done
    for file in "${NEW_FILES[@]}"; do rm -f "$file"; done
    if [[ -f docs/SPEC.md ]]; then
      local spec_after
      spec_after="$(sha256sum docs/SPEC.md | awk '{print $1}')"
      if [[ "$spec_after" != "$SPEC_BEFORE" ]]; then
        echo 'CRITICAL: docs/SPEC.md changed unexpectedly; restoring its committed version.' >&2
        git restore --worktree -- docs/SPEC.md || true
      fi
    fi
    echo 'Rollback finished. No visual-refresh commit was created.' >&2
  fi
  rm -rf "$TMP"
  exit "$code"
}
trap rollback EXIT INT TERM

say 'Preflight passed. Applying responsive layout and visual-only dashboard changes.'
python3 - <<'PY'
from pathlib import Path


def replace_once(path: str, old: str, new: str) -> None:
    p = Path(path)
    source = p.read_text()
    count = source.count(old)
    if count != 1:
        raise SystemExit(f"Expected exactly one reviewed patch point in {path}; found {count}. No further changes were made.")
    p.write_text(source.replace(old, new, 1))


# 1) Wide-screen sidebar breakpoint and width. Phones keep the bottom bar.
replace_once(
    "packages/ui/src/navigation.ts",
    "NAV_METRICS = Object.freeze({ railMinWidth: 600, railWidth: 112,",
    "NAV_METRICS = Object.freeze({ railMinWidth: 900, railWidth: 232,",
)

# 2) Room for the approved desktop dashboard.
replace_once("packages/ui/src/spacing.ts", "  maxContentWidth: 960,", "  maxContentWidth: 1280,")

# 3) Navigation shell: navy sidebar on wide screens (right side in Arabic, as in the approved design), bottom bar on phones.
#    No Arabic literals (guard test), no hex colors, no physical left/right, no hand-written writingDirection.
Path("apps/mobile/src/components/NavShell.tsx").write_text(r'''// Navigation shell (tasks 3.13 and visual refresh): a bottom bar on a phone, a branded navy sidebar on a wide screen.
// Decisions come from @sis/ui (navigation.ts). Section ids, back navigation and selection callbacks are unchanged.
import { useLanguage } from "../language";
import { NAV_ITEMS, NAV_METRICS, layout, navBackTarget, navKindFor, radius, space, statusBarStyleFor, textStyles, translate, writingDirectionFor, type NavId } from "@sis/ui";
import { useEffect, type ReactNode } from "react";
import { BackHandler, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { FocusPressable } from "./FocusPressable";
import { useTheme } from "../theme";

export interface NavShellProps {
  readonly active: NavId;
  readonly onSelect: (id: NavId) => void;
  readonly children: ReactNode;
}

export function NavShell({ active, onSelect, children }: NavShellProps) {
  const { colors, mode } = useTheme();
  const { language } = useLanguage();
  const rail = navKindFor(useWindowDimensions().width) === "rail";
  const direction = writingDirectionFor(language);
  const brandDirection = writingDirectionFor("en");
  // Light modes get the navy sidebar of the approved design; dark modes keep their own surface.
  const lightMode = statusBarStyleFor(mode) === "dark-content";
  const sidebarBackground = lightMode ? colors.text : colors.surface;
  const sidebarText = lightMode ? colors.onSolid : colors.text;
  const sidebarMuted = lightMode ? colors.textDisabled : colors.textMuted;
  const sidebarSelected = lightMode ? colors.accent : colors.accentSoft;
  const sidebarSelectedText = lightMode ? colors.onSolid : colors.onAccentSoft;

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const target = navBackTarget(active);
      if (target === null) return false;
      onSelect(target);
      return true;
    });
    return () => sub.remove();
  }, [active, onSelect]);

  const renderItems = (desktop: boolean) => NAV_ITEMS.map((item) => {
    const selected = item.id === active;
    const label = translate(language, `nav.${item.id}`);
    return (
      <FocusPressable
        key={item.id}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        onPress={() => onSelect(item.id)}
        style={({ pressed }) => [
          styles.item,
          desktop ? styles.itemDesktop : styles.itemBar,
          desktop
            ? (selected || pressed ? { backgroundColor: sidebarSelected } : null)
            : selected || pressed ? { backgroundColor: colors.surfaceMuted } : null,
        ]}
      >
        <Text style={{
          ...textStyles.label,
          color: desktop ? (selected ? sidebarSelectedText : sidebarMuted) : (selected ? colors.text : colors.textMuted),
          textAlign: desktop ? "auto" : "center",
          writingDirection: direction,
        }}>
          {selected ? `● ${label}` : label}
        </Text>
      </FocusPressable>
    );
  });

  // The tree keeps its shape on rotation: only styles change, so the content is not remounted.
  return (
    <View style={[styles.root, rail ? styles.row : null]}>
      <View style={styles.content}>{children}</View>
      {rail ? (
        <View accessibilityRole="tablist" style={[styles.sidebar, { backgroundColor: sidebarBackground }]}>
          <View style={[styles.brand, { borderBottomColor: lightMode ? colors.borderStrong : colors.border }]}>
            <View style={[styles.logoMark, { backgroundColor: colors.accent }]}>
              <Text style={{ ...textStyles.heading, color: colors.onSolid, writingDirection: brandDirection }}>S</Text>
            </View>
            <Text style={{ ...textStyles.label, color: sidebarText, writingDirection: brandDirection }}>SIS PHARMA</Text>
          </View>
          <View style={styles.menu}>{renderItems(true)}</View>
        </View>
      ) : (
        <View accessibilityRole="tablist" style={[styles.bar, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          {renderItems(false)}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  row: { flexDirection: "row-reverse" }, // the sidebar is drawn second and lands on the right in RTL, as in the approved design
  content: { flex: 1 },
  sidebar: {
    width: NAV_METRICS.railWidth,
    paddingHorizontal: space[3],
    paddingTop: space[6],
    paddingBottom: space[4],
    gap: space[4],
  },
  brand: { alignItems: "center", paddingBottom: space[4], borderBottomWidth: 1, gap: space[2] },
  logoMark: { width: layout.touchTarget, height: layout.touchTarget, borderRadius: radius.lg, alignItems: "center", justifyContent: "center" },
  menu: { gap: space[2] },
  item: { minHeight: NAV_METRICS.itemMinHeight, justifyContent: "center", padding: space[2] },
  itemDesktop: { borderRadius: radius.md, paddingHorizontal: space[3] },
  itemBar: { flex: 1, alignItems: "center" },
  // The bottom padding keeps the bar above the system navigation bar.
  bar: { flexDirection: "row", borderTopWidth: 1, paddingBottom: layout.scrollBottomClearance - space[4] },
});
''')

# 4) Signed-in page: no duplicate title next to the sidebar, tighter top padding on a wide screen.
s = "apps/mobile/src/SignedInScreen.tsx"
replace_once(s, 'import { StyleSheet, Text, View } from "react-native";', 'import { StyleSheet, Text, View, useWindowDimensions } from "react-native";')
replace_once(s, 'import { DEFAULT_LANGUAGE, layout, space, textStyles, writingDirectionFor, type ColorTokens, type NavId } from "@sis/ui";',
                'import { DEFAULT_LANGUAGE, layout, navKindFor, space, textStyles, writingDirectionFor, type ColorTokens, type NavId } from "@sis/ui";')
replace_once(s, "  title: { ...textStyles.heading,", "  contentWide: { paddingTop: layout.screenPaddingWide, paddingHorizontal: layout.screenPaddingWide },\n  title: { ...textStyles.heading,")
replace_once(s, "  const styles = useThemedStyles(makeStyles);\n", "  const styles = useThemedStyles(makeStyles);\n  const wide = navKindFor(useWindowDimensions().width) === \"rail\";\n")
replace_once(s, "contentStyle={styles.content}>", "contentStyle={wide ? [styles.content, styles.contentWide] : styles.content}>")
replace_once(s, "      <Text style={styles.title}>SIS PHARMA</Text>\n", "      {wide ? null : <Text style={styles.title}>SIS PHARMA</Text>}\n")

# 5) Dashboard: colored KPI tiles, larger values, chart and alerts side by side on a wide window. Data and services are untouched.
d = "apps/mobile/src/DashboardScreen.tsx"
replace_once(d, "import { StyleSheet, View } from \"react-native\";", "import { StyleSheet, View } from \"react-native\";")
replace_once(d, "  const basis = BASIS[dashboardColumns(width)];\n  const { colors } = useTheme();\n",
    "  const columns = dashboardColumns(width);\n  const basis = BASIS[columns];\n  const wide = columns === 4;\n  const { colors } = useTheme();\n"
    "  const tileTone = { salesToday: colors.accent, purchasesToday: colors.success, lowStock: colors.warning, expiring: colors.chart[4] } as const;\n")
replace_once(d, "            <Card>\n              <CardText role=\"bodySmall\" muted>{translate(language, `dashboard.${tile.id}`)}</CardText>\n              <CardText role=\"label\">{valueFor(tile.id)}</CardText>\n            </Card>",
    "            <Card>\n              <View style={[styles.tileBar, { backgroundColor: tileTone[tile.id] }]} />\n              <CardText role=\"bodySmall\" muted>{translate(language, `dashboard.${tile.id}`)}</CardText>\n              <CardText role=\"title\">{valueFor(tile.id)}</CardText>\n            </Card>")
replace_once(d, "      {DASHBOARD_PANELS.map((panel) => (\n        <Card key={panel.id}>\n          <CardText role=\"label\">{translate(language, `dashboard.${panel.id}`)}</CardText>\n          {panel.id === \"salesChart\" ? renderSalesChart() : renderAlerts()}\n        </Card>\n      ))}\n",
    "      <View style={styles.panels}>\n        {DASHBOARD_PANELS.map((panel) => (\n          <View key={panel.id} style={[styles.panel, wide ? { flexBasis: panel.id === \"salesChart\" ? \"58%\" : \"38%\" } : null]}>\n            <Card>\n              <CardText role=\"label\">{translate(language, `dashboard.${panel.id}`)}</CardText>\n              {panel.id === \"salesChart\" ? renderSalesChart() : renderAlerts()}\n            </Card>\n          </View>\n        ))}\n      </View>\n")
replace_once(d, "            <View style={[styles.chartTrack, { backgroundColor: colors.surfaceMuted }]}>", "            <View style={[styles.chartTrack, wide ? styles.chartTrackWide : null, { backgroundColor: colors.surfaceMuted }]}>")
replace_once(d, "  tile: { flexGrow: 1 },\n", "  tile: { flexGrow: 1 },\n  tileBar: { width: 40, height: 4, borderRadius: radius.sm },\n  panels: { flexDirection: \"row\", flexWrap: \"wrap\", gap: layout.itemGap },\n  panel: { flexGrow: 1, flexBasis: \"100%\" },\n")
replace_once(d, "  chartBar: {", "  chartTrackWide: { height: 160 },\n  chartBar: {")

# 6) Test: the breakpoint is now 900 and the sidebar is wide enough for its labels.
t = "packages/ui/test/navigation.test.ts"
replace_once(t, 'test("bottom bar on phones and unknown widths, rail from 600", () => {\n  for (const w of [0, 360, 599, Number.NaN]) assert.equal(navKindFor(w), "bottom");\n  for (const w of [600, 1280]) assert.equal(navKindFor(w), "rail");\n});',
    'test("bottom bar on phones, small tablets and unknown widths, sidebar from 900", () => {\n  for (const w of [0, 360, 599, 600, 899, Number.NaN]) assert.equal(navKindFor(w), "bottom");\n  for (const w of [900, 1280]) assert.equal(navKindFor(w), "rail");\n});\n\ntest("the sidebar is wide enough for a branded menu and the workspace fits the desktop dashboard", () => {\n  assert.equal(NAV_METRICS.railMinWidth, 900);\n  assert.ok(NAV_METRICS.railWidth >= 200);\n  assert.ok(layout.maxContentWidth >= 1200);\n});')

# 7) Documentation.
a = "docs/ARCHITECTURE.md"
p = Path(a)
p.write_text(p.read_text().rstrip("\n") + """

### Approved PharmaOS white workspace visual refresh — part 1 (visual only)
- Reference: the approved SIS PHARMA design (white workspace, navy sidebar, royal-blue accent). Part 1 changes presentation only: no service, schema, permission or data rule changes.
- Wide windows (900 or more) show a branded navy sidebar on the reading-direction end (right in Arabic); phones and small tablets keep the bottom bar. The workspace may grow to 1280.
- The dashboard KPI tiles carry a colored accent bar and a larger value; the chart and alerts sit side by side on a wide window. All colors still come from the central tokens; no new text was added.
- Not done here: new color values for the royal blue (the existing `accent` token is used), icons, the login-screen redesign, and any real-device check. Those are recorded as NOT RUN in `docs/UI-VISUAL-CHECKLIST.md`. `docs/SPEC.md` is not modified.
""")
Path("docs/UI-VISUAL-CHECKLIST.md").write_text("""# UI visual checklist — visual refresh part 1

Status: NOT RUN. A person must run this on real devices and record the result here.

- [ ] Phone (portrait): bottom bar is shown, no sidebar, the "SIS PHARMA" title is shown at the top.
- [ ] Small tablet (600 to 899 wide): bottom bar is still shown.
- [ ] Tablet landscape or Windows or browser (900 or wider): navy sidebar on the right in Arabic, on the left in English.
- [ ] Selected item is clearly marked (color and the dot), the Back button still returns to Home.
- [ ] Dashboard: four colored KPI tiles on a wide window, two per row on a phone.
- [ ] Dashboard: chart and alerts side by side on a wide window, stacked on a phone.
- [ ] All four appearance modes (white, day, night, black) are readable; text contrast is acceptable.
- [ ] Rotating the device does not lose what was typed in a form.
""")
r = Path("README.md")
r.write_text(r.read_text().rstrip("\n") + """

## Visual refresh part 1
Sidebar, workspace width and dashboard tiles follow the approved design. Manual device checks: `docs/UI-VISUAL-CHECKLIST.md` (status NOT RUN).
""")
PY

say 'Installing dependencies if needed.'
if [[ ! -d node_modules ]]; then
  timeout 900 pnpm install --frozen-lockfile
fi

say 'Running typecheck.'
timeout 900 pnpm typecheck
say 'Running tests.'
timeout 1500 pnpm test

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_BEFORE" ]] || die 'docs/SPEC.md changed; aborting.'

say 'Committing.'
git add -- "${TOUCHED[@]}" "${NEW_FILES[@]}"
git commit -q -m 'feat(ui): approved white workspace visual refresh, part 1 (sidebar, width, dashboard tiles)'
COMMITTED=1
say 'Done. The visual refresh part 1 is committed. Next: part 2 (login screen and the remaining screens).'
