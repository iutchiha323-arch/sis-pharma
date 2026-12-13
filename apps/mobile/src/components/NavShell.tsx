// Navigation shell (task 3.13): a bottom bar on a phone, a side rail on a tablet. Decisions come from @sis/ui (navigation.ts).
import { useLanguage } from "../language";
import { translate } from "@sis/ui";
import { useEffect, type ReactNode } from "react";
import { BackHandler, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { FocusPressable } from "./FocusPressable";
import { DEFAULT_LANGUAGE, NAV_ITEMS, NAV_METRICS, layout, navBackTarget, navKindFor, space, textStyles, writingDirectionFor, type NavId } from "@sis/ui";
import { useTheme } from "../theme";

export interface NavShellProps {
  readonly active: NavId;
  readonly onSelect: (id: NavId) => void;
  readonly children: ReactNode;
}

const direction = writingDirectionFor(DEFAULT_LANGUAGE);

export function NavShell({ active, onSelect, children }: NavShellProps) {
  const { colors } = useTheme();
  const { language } = useLanguage();
  const rail = navKindFor(useWindowDimensions().width) === "rail";

  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      const target = navBackTarget(active);
      if (target === null) return false;
      onSelect(target);
      return true;
    });
    return () => sub.remove();
  }, [active, onSelect]);

  // The tree keeps its shape on rotation: only styles change, so the content is not remounted.
  return (
    <View style={[styles.root, rail ? styles.row : null]}>
      <View style={styles.content}>{children}</View>
      <View accessibilityRole="tablist" style={[{ backgroundColor: colors.surface, borderColor: colors.border }, rail ? styles.rail : styles.bar]}>
        {NAV_ITEMS.map((item) => {
          const selected = item.id === active;
          const label = translate(language, `nav.${item.id}`);
          return (
            <FocusPressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityLabel={label}
              accessibilityState={{ selected }}
              onPress={() => onSelect(item.id)}
              style={({ pressed }) => [styles.item, rail ? null : styles.itemBar, selected || pressed ? { backgroundColor: colors.surfaceMuted } : null]}
            >
              <Text style={{ ...textStyles.label, color: selected ? colors.text : colors.textMuted, textAlign: "center", writingDirection: direction }}>
                {selected ? `● ${label}` : label}
              </Text>
            </FocusPressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  row: { flexDirection: "row-reverse" }, // the rail is drawn second and lands on the right in RTL
  content: { flex: 1 },
  // The bottom padding keeps the bar above the system navigation bar.
  bar: { flexDirection: "row", borderTopWidth: 1, paddingBottom: layout.scrollBottomClearance - space[4] },
  rail: { width: NAV_METRICS.railWidth, borderEndWidth: 1, paddingTop: space[16], gap: layout.itemGap },
  item: { minHeight: NAV_METRICS.itemMinHeight, alignItems: "center", justifyContent: "center", padding: space[2] },
  itemBar: { flex: 1 },
});
