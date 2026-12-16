// Navigation shell (tasks 3.13 and visual refresh): a bottom bar on a phone, a branded navy sidebar on a wide screen.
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
