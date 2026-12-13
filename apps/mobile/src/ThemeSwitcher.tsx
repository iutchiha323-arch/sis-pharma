// The picker for the four appearance modes (task 3.3). Each option shows the canvas of its own mode, so the person sees what they get.
// The chosen one is marked by a thicker border and a check mark, never by color alone. Its card and warning use the 3.4 Card.
import { useLanguage } from "./language";
import { shellWords } from "@sis/ui";
import { StyleSheet, Text, View } from "react-native";
import { FocusPressable } from "./components/FocusPressable";
import { THEME_MODES, THEME_MODE_LABELS, layout, palettes, radius, space, textStyles, writingDirectionFor, DEFAULT_LANGUAGE, type ColorTokens } from "@sis/ui";
import { Card, CardText } from "./components/Card";
import { useTheme, useThemedStyles } from "./theme";

const direction = writingDirectionFor(DEFAULT_LANGUAGE);

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  row: { flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap },
  option: {
    flexBasis: "45%", flexGrow: 1, minHeight: layout.touchTarget, flexDirection: "row", alignItems: "center", gap: space[2],
    borderWidth: 2, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: radius.md, paddingVertical: space[2], paddingHorizontal: space[3],
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  optionPressed: { backgroundColor: colors.surfaceMuted },
  swatch: { width: space[6], height: space[6], borderRadius: radius.pill, borderWidth: 1 },
  label: { ...textStyles.body, flexGrow: 1, color: colors.text, writingDirection: direction },
  labelSelected: { color: colors.onPrimarySoft },
  check: { ...textStyles.label, color: colors.onPrimarySoft },
});

export function ThemeSwitcher() {
  const { mode, setMode, saveFailed } = useTheme();
  const styles = useThemedStyles(makeStyles);
  const { language } = useLanguage();
  const shell = shellWords(language);
  return (
    <Card>
      <CardText role="label">{shell.appearance}</CardText>
      <View style={styles.row} accessibilityRole="radiogroup">
        {THEME_MODES.map((m) => {
          const selected = m === mode;
          return (
            <FocusPressable
              key={m}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={THEME_MODE_LABELS[m][language]}
              onPress={() => setMode(m)}
              style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && !selected && styles.optionPressed]}
            >
              <View style={[styles.swatch, { backgroundColor: palettes[m].background, borderColor: palettes[m].borderStrong }]} />
              <Text style={[styles.label, selected && styles.labelSelected]}>{THEME_MODE_LABELS[m][language]}</Text>
              {selected ? <Text style={styles.check}>✓</Text> : null}
            </FocusPressable>
          );
        })}
      </View>
      {saveFailed ? <Card status="warning" elevation="none"><CardText role="bodySmall">{shell.themeSaveFailed}</CardText></Card> : null}
    </Card>
  );
}
