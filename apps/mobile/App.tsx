import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { DEFAULT_THEME_MODE, getColors, layout, space } from "@sis/ui";
import { runChecks, type Check } from "./src/verify";

// Task 3.1: colors and spacing come from @sis/ui. Switching the mode is task 3.3, so this screen uses the default (White).
const colors = getColors(DEFAULT_THEME_MODE);

const MARK = { pass: "✅", fail: "❌", pending: "⏳" } as const;

export default function App() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  useEffect(() => { void runChecks().then(setChecks); }, []);
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>SIS PHARMA</Text>
      <Text style={styles.text}>فحص تشفير قاعدة البيانات</Text>
      <Text style={styles.text}>{__DEV__ ? "⚠️ نسخة تطوير: لا تُعتمد النتيجة" : "نسخة إنتاج"}</Text>
      {checks === null ? <Text style={styles.text}>جارٍ الفحص…</Text> : checks.map((c) => (
        <View key={c.label} style={styles.card}>
          <Text style={styles.text}>{MARK[c.state]} {c.label}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: layout.screenPadding, paddingTop: space[16], gap: layout.itemGap },
  title: { fontSize: 26, fontWeight: "700", color: colors.text, textAlign: "center" },
  text: { fontSize: 16, color: colors.text, textAlign: "center", writingDirection: "rtl" },
  card: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 12, padding: layout.cardPadding },
});
