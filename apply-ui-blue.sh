#!/usr/bin/env bash
# SIS PHARMA — الهوية الزرقاء المعتمدة (شكل فقط: لا تغيير في البيانات أو الصلاحيات أو docs/SPEC.md)
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

FILES=(
  packages/ui/src/colors.ts
  apps/mobile/src/components/NavShell.tsx
  apps/mobile/src/SignedInScreen.tsx
  apps/mobile/src/DashboardScreen.tsx
  apps/mobile/src/auth/AuthLayout.tsx
)
NEW=apps/mobile/src/components/BrandMark.tsx

[[ -e $NEW ]] && { echo "السكربت مطبق سابقاً ($NEW موجود)."; exit 0; }
if ! git diff --quiet HEAD -- "${FILES[@]}"; then
  echo "توجد تعديلات غير محفوظة على ملفات الواجهة. احفظها أو ألغها ثم أعد التشغيل:"
  git status --short -- "${FILES[@]}"; exit 1
fi

SPEC=$(sha256sum docs/SPEC.md)
DONE=0
rollback() {
  [[ $DONE == 1 ]] && return
  echo "فشل: أعيدت الملفات كما كانت."
  git reset -q -- "${FILES[@]}" "$NEW" 2>/dev/null || true
  git checkout -q HEAD -- "${FILES[@]}"
  rm -f "$NEW"
}
trap rollback EXIT

cat > "$NEW" <<'TSX'
// The SIS PHARMA mark: a tilted two-tone capsule. Colors come from the theme.
import { radius, space } from "@sis/ui";
import { StyleSheet, View } from "react-native";
import { useTheme } from "../theme";

export function BrandMark() {
  const { colors } = useTheme();
  return (
    <View style={[styles.disc, { backgroundColor: colors.accent }]}>
      <View style={styles.capsule}>
        <View style={[styles.half, { backgroundColor: colors.onSolid }]} />
        <View style={[styles.half, { backgroundColor: colors.accentSoft }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  disc: { width: space[16], height: space[16], borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  capsule: { width: space[5], height: space[10], borderRadius: radius.pill, overflow: "hidden", transform: [{ rotate: "45deg" }] },
  half: { flex: 1 },
});
TSX

python3 - <<'PY'
from pathlib import Path
import re

def sub(path, old, new, count=1):
    p = Path(path); s = p.read_text(encoding="utf-8")
    n = s.count(old)
    if n != count:
        raise SystemExit(f"{path}: توقعت {count} ووجدت {n}: {old[:60]!r}")
    p.write_text(s.replace(old, new), encoding="utf-8")

# 1) الألوان: أزرق ملكي وكحلي
c = "packages/ui/src/colors.ts"
sub(c, 'backgroundAlt: "#F4F7FB"', 'backgroundAlt: "#EFF4FC"')
sub(c, 'text: "#0B1F44", textMuted', 'text: "#08205A", textMuted')
sub(c, 'primary: "#0B6B5D", primaryPressed: "#085247", primarySoft: "#DFF0EC", onPrimarySoft: "#0B5448"',
       'primary: "#0B5ED7", primaryPressed: "#0849AA", primarySoft: "#E3EEFC", onPrimarySoft: "#0A3F8F"')
sub(c, 'accent: "#0A5C8A", accentSoft: "#E1EEF7", onAccentSoft: "#0A4A70"',
       'accent: "#0D6BD0", accentSoft: "#E2F0FD", onAccentSoft: "#0A4C94"')
sub(c, 'focusRing: "#0A5C8A", scrim: "#0B1F4473"', 'focusRing: "#0D6BD0", scrim: "#08205A73"')
sub(c, 'chart: ["#0A5C8A", "#0B6B5D", "#904727", "#B45309", "#6B5BA8", "#5B6B85"]',
       'chart: ["#0D6BD0", "#12805C", "#904727", "#B45309", "#6741C9", "#5B6B85"]')

# 2) القائمة الجانبية: شعار الكبسولة
n = "apps/mobile/src/components/NavShell.tsx"
sub(n, 'import { FocusPressable } from "./FocusPressable";\n',
       'import { BrandMark } from "./BrandMark";\nimport { FocusPressable } from "./FocusPressable";\n')
p = Path(n); s = p.read_text(encoding="utf-8")
s, k = re.subn(r'            <View style=\{\[styles\.logoMark.*?\n            </View>\n', '            <BrandMark />\n', s, flags=re.S)
if k != 1: raise SystemExit("NavShell: لم أجد الشعار القديم")
s, k = re.subn(r'\n  logoMark: \{[^\n]*', '', s)
if k != 1: raise SystemExit("NavShell: لم أجد نمط الشعار")
s = s.replace("{selected ? `● ${label}` : label}", "{label}")
p.write_text(s, encoding="utf-8")

# 3) خلفية العمل
sub("apps/mobile/src/SignedInScreen.tsx",
    "page: { flex: 1, backgroundColor: colors.background },",
    "page: { flex: 1, backgroundColor: colors.backgroundAlt },")

# 4) بطاقات الأرقام بألوان مصمتة
d = "apps/mobile/src/DashboardScreen.tsx"
sub(d, 'import { StyleSheet, View } from "react-native";', 'import { StyleSheet, Text, View } from "react-native";')
sub(d, "formatCashAmount, layout, radius, shellWords, translate }",
       "formatCashAmount, layout, radius, shellWords, textStyles, translate, writingDirectionFor }")
p = Path(d); s = p.read_text(encoding="utf-8")
new = '''            <View style={[styles.kpi, { backgroundColor: tileTone[tile.id] }]}>
              <Text style={{ ...textStyles.label, color: colors.onSolid, writingDirection: writingDirectionFor(language) }}>{translate(language, `dashboard.${tile.id}`)}</Text>
              <Text style={{ ...textStyles.title, color: colors.onSolid, writingDirection: writingDirectionFor(language) }}>{valueFor(tile.id)}</Text>
            </View>
'''
s, k = re.subn(r'            <Card>\n              <View style=\{\[styles\.tileBar.*?\n            </Card>\n', lambda m: new, s, flags=re.S)
if k != 1: raise SystemExit("Dashboard: لم أجد بطاقة الأرقام")
s, k = re.subn(r'  tileBar: \{[^\n]*', '  kpi: { flexGrow: 1, borderRadius: radius.lg, padding: layout.cardPadding, gap: layout.itemGap },', s)
if k != 1: raise SystemExit("Dashboard: لم أجد نمط البطاقة")
p.write_text(s, encoding="utf-8")

# 5) شاشة الدخول: خلفية كحلية وبطاقة بيضاء
a = "apps/mobile/src/auth/AuthLayout.tsx"
sub(a, 'import { Card, CardText } from "../components/Card";\n',
       'import { BrandMark } from "../components/BrandMark";\nimport { Card, CardText } from "../components/Card";\n')
sub(a, 'import { useThemedStyles } from "../theme";', 'import { useTheme, useThemedStyles } from "../theme";')
sub(a, "textStyles, writingDirectionFor, type ColorTokens }", "statusBarStyleFor, textStyles, writingDirectionFor, type ColorTokens }")
sub(a, "const MARK = space[16]; // the mark is a square of one step of the scale\n", "")
p = Path(a); s = p.read_text(encoding="utf-8")
s, k = re.subn(r'  mark: \{.*?\n  barAcross:[^\n]*\n  barUp:[^\n]*\n', '', s, flags=re.S)
if k != 1: raise SystemExit("AuthLayout: أنماط الشعار")
s, k = re.subn(r'          <View style=\{styles\.mark\}>.*?\n          </View>\n', '          <BrandMark />\n', s, flags=re.S)
if k != 1: raise SystemExit("AuthLayout: الشعار")
p.write_text(s, encoding="utf-8")
sub(a, "  const styles = useThemedStyles(makeStyles);\n",
"""  const styles = useThemedStyles(makeStyles);
  const { colors, mode } = useTheme();
  // Light modes: navy sign-in page with light lettering. Dark modes keep their own canvas.
  const light = statusBarStyleFor(mode) === "dark-content";
  const page = light ? { backgroundColor: colors.text } : null;
  const ink = light ? { color: colors.onSolid } : null;
""")
sub(a, "import { StyleSheet, Text, View }", "import { StatusBar, StyleSheet, Text, View }")
sub(a, "layout, radius, space,", "layout, space,")
sub(a, "<FormScroll style={styles.page}", "<FormScroll style={page === null ? styles.page : [styles.page, page]}")
sub(a, '      <View style={styles.column}>\n', '      {light ? <StatusBar barStyle="light-content" /> : null}\n      <View style={styles.column}>\n')
sub(a, "<Text style={styles.name}>", "<Text style={[styles.name, ink]}>")
sub(a, "<Text style={styles.tagline}>", "<Text style={[styles.tagline, ink]}>")
sub(a, "        <ThemeSwitcher />\n        <LanguageSwitcher />\n",
       "        <Card>\n          <ThemeSwitcher />\n          <LanguageSwitcher />\n        </Card>\n")
PY

[[ "$(sha256sum docs/SPEC.md)" == "$SPEC" ]] || { echo "تغير SPEC.md"; exit 1; }
git diff --check
timeout 240 pnpm --filter @sis/ui test
timeout 240 pnpm --filter @sis/mobile typecheck
timeout 180 pnpm test:scripts

git add "${FILES[@]}" "$NEW"
git commit -qm "feat(ui): approved royal-blue and navy identity" -- "${FILES[@]}" "$NEW"
DONE=1
echo "تم بنجاح: $(git rev-parse --short HEAD)"
