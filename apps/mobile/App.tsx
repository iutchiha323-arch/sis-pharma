import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { runChecks, type Check } from "./src/verify";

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
  page: { flex: 1, backgroundColor: "#ffffff" },
  content: { padding: 24, paddingTop: 64, gap: 12 },
  title: { fontSize: 26, fontWeight: "700", color: "#0b1f44", textAlign: "center" },
  text: { fontSize: 16, color: "#0b1f44", textAlign: "center", writingDirection: "rtl" },
  card: { borderWidth: 1, borderColor: "#d7e3f7", borderRadius: 12, padding: 14 },
});
