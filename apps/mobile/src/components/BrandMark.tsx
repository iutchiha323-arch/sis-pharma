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
