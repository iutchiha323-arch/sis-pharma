// The picker for the four appearance modes (task 3.3). Each option shows the canvas of its own mode, so the person sees what they get.
// The chosen one is marked by a thicker border and a check mark, never by color alone. Buttons and cards get their final look in 3.4.
import { Pressable, StyleSheet, Text, View } from "react-native";
import { THEME_MODES, THEME_MODE_LABELS, layout, palettes, space, textStyles, writingDirectionFor, DEFAULT_LANGUAGE, type ColorTokens } from "@sis/ui";
import { useTheme, useThemedStyles } from "./theme";

const direction = writingDirectionFor(DEFAULT_LANGUAGE);

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  card: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 12, padding: layout.cardPadding, gap: layout.itemGap },
  title: { ...textStyles.label, color: colors.text, writingDirection: direction },
  row: { flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap },
  option: {
    flexBasis: "45%", flexGrow: 1, minHeight: layout.touchTarget, flexDirection: "row", alignItems: "center", gap: space[2],
    borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 12, paddingVertical: space[2], paddingHorizontal: space[3],
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionPressed: { backgroundColor: colors.surfaceMuted },
  swatch: { width: space[6], height: space[6], borderRadius: space[3], borderWidth: 1 },
  label: { ...textStyles.body, flexGrow: 1, color: colors.text, writingDirection: direction },
  labelSelected: { color: colors.onPrimarySoft },
  check: { ...textStyles.label, color: colors.onPrimarySoft },
  warning: { ...textStyles.bodySmall, color: colors.onWarningSoft, backgroundColor: colors.warningSoft, borderRadius: 8, padding: space[2], writingDirection: direction },
});

export function ThemeSwitcher() {
  const { mode, setMode, saveFailed } = useTheme();
  const styles = useThemedStyles(makeStyles);
  return (
    <View style={styles.card} accessibilityRole="radiogroup">
      <Text style={styles.title}>المظهر</Text>
      <View style={styles.row}>
        {THEME_MODES.map((m) => {
          const selected = m === mode;
          return (
            <Pressable
              key={m}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={THEME_MODE_LABELS[m].ar}
              onPress={() => setMode(m)}
              style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && !selected && styles.optionPressed]}
            >
              <View style={[styles.swatch, { backgroundColor: palettes[m].background, borderColor: palettes[m].borderStrong }]} />
              <Text style={[styles.label, selected && styles.labelSelected]}>{THEME_MODE_LABELS[m].ar}</Text>
              {selected ? <Text style={styles.check}>✓</Text> : null}
            </Pressable>
          );
        })}
      </View>
      {saveFailed ? <Text style={styles.warning}>تعذّر حفظ اختيارك: يعمل الآن لكنه لن يبقى بعد إعادة تشغيل التطبيق.</Text> : null}
    </View>
  );
}
