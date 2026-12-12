import { useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { DEFAULT_LANGUAGE, layout, space, textStyles, writingDirectionFor, type ColorTokens } from "@sis/ui";
import { useAppFonts } from "./src/fonts";
import { applyLayoutDirection } from "./src/rtl";
import { ThemeProvider, useThemedStyles } from "./src/theme";
import { ThemeSwitcher } from "./src/ThemeSwitcher";
import { runChecks, type Check } from "./src/verify";

// Task 3.1: colors and spacing come from @sis/ui. Task 3.2: font and direction too.
// Task 3.3: the mode (Day, Night, Black, White) is chosen and remembered by ThemeProvider; no screen fixes its own colors.
const direction = applyLayoutDirection(DEFAULT_LANGUAGE);

const MARK = { pass: "✅", fail: "❌", pending: "⏳" } as const;

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: layout.screenPadding, paddingTop: space[16], gap: layout.itemGap },
  title: { ...textStyles.heading, color: colors.text, textAlign: "center" },
  text: { ...textStyles.body, color: colors.text, textAlign: "center", writingDirection: writingDirectionFor(DEFAULT_LANGUAGE) },
  card: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, borderRadius: 12, padding: layout.cardPadding },
});

function Screen() {
  const fonts = useAppFonts();
  const styles = useThemedStyles(makeStyles);
  const [checks, setChecks] = useState<Check[] | null>(null);
  useEffect(() => { void runChecks().then(setChecks); }, []);
  if (fonts === "loading") return <View style={styles.page} />;
  return (
    <ScrollView style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>SIS PHARMA</Text>
      <ThemeSwitcher />
      <Text style={styles.text}>فحص تشفير قاعدة البيانات</Text>
      <Text style={styles.text}>{__DEV__ ? "⚠️ نسخة تطوير: لا تُعتمد النتيجة" : "نسخة إنتاج"}</Text>
      {fonts === "error" ? <View style={styles.card}><Text style={styles.text}>{MARK.fail} تعذّر تحميل الخط العربي، يُستخدم خط النظام</Text></View> : null}
      {direction.restartNeeded ? <View style={styles.card}><Text style={styles.text}>{MARK.pending} أعد تشغيل التطبيق مرة واحدة لتفعيل اتجاه RTL</Text></View> : null}
      {checks === null ? <Text style={styles.text}>جارٍ الفحص…</Text> : checks.map((c) => (
        <View key={c.label} style={styles.card}>
          <Text style={styles.text}>{MARK[c.state]} {c.label}</Text>
        </View>
      ))}
    </ScrollView>
  );
}

export default function App() {
  return (
    <ThemeProvider>
      <Screen />
    </ThemeProvider>
  );
}
