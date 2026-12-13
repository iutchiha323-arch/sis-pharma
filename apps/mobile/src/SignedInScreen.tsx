// The screen after sign-in. TEMPORARY: the real dashboard is task 3.14. It confirms who is in, offers sign-out (task 2.6.7),
// and keeps the on-device security check reachable for task 3.7. The check runs only when asked, never on its own at start.
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { DEFAULT_LANGUAGE, layout, space, textStyles, writingDirectionFor, type ColorTokens, type NavId } from "@sis/ui";
import type { Storage } from "@sis/db";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { NavShell } from "./components/NavShell";
import { NoticeCard } from "./auth/Notice";
import { FeedbackPreview } from "./FeedbackPreview";
import { StatesPreview } from "./StatesPreview";
import { ConnectionPreview } from "./ConnectionPreview";
import { ListsPreview } from "./ListsPreview";
import { signOut } from "./session";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { useThemedStyles } from "./theme";
import { runChecks, type Check } from "./verify";

const MARK = { pass: "✅", fail: "❌", pending: "⏳" } as const;

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { padding: layout.screenPadding, paddingTop: space[16], paddingBottom: layout.scrollBottomClearance, gap: layout.itemGap, width: "100%", maxWidth: layout.maxContentWidth, alignSelf: "center" },
  title: { ...textStyles.heading, color: colors.text, textAlign: "center", writingDirection: writingDirectionFor(DEFAULT_LANGUAGE) },
});

export interface SignedInScreenProps {
  readonly storage: Storage;
  /** Known right after sign-in; unknown when a saved session is resumed. */
  readonly displayName: string | null;
  readonly onSignedOut: () => void;
}

export function SignedInScreen({ storage, displayName, onSignedOut }: SignedInScreenProps) {
  const styles = useThemedStyles(makeStyles);
  const [leaving, setLeaving] = useState(false);
  const [leaveFailed, setLeaveFailed] = useState(false);
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [checking, setChecking] = useState(false);

  const [section, setSection] = useState<NavId>("home");

  async function leave(): Promise<void> {
    if (leaving) return;
    setLeaving(true);
    setLeaveFailed(false);
    try {
      await signOut(storage);
      onSignedOut();
    } catch {
      setLeaveFailed(true); // the token may still be on the device: do not pretend the person is out
      setLeaving(false);
    }
  }

  async function check(): Promise<void> {
    if (checking) return;
    setChecking(true);
    try { setChecks(await runChecks()); } finally { setChecking(false); }
  }

  return (
    <NavShell active={section} onSelect={setSection}>
    <ScrollView key={section} style={styles.page} contentContainerStyle={styles.content}>
      <Text style={styles.title}>SIS PHARMA</Text>
      {section === "home" ? (
      <Card status="success">
        <CardText role="label">{displayName === null ? "تم تسجيل الدخول." : `تم تسجيل الدخول: ${displayName}`}</CardText>
        <CardText role="bodySmall">هذه شاشة مؤقتة. لوحة التحكم الحقيقية تأتي في المهمة 3.14.</CardText>
      </Card>
      ) : null}
      {section === "settings" ? (
      <>
      {leaveFailed ? <NoticeCard notice={{ status: "danger", text: "تعذّر تسجيل الخروج. حاول مرة أخرى." }} /> : null}
      <Button label="تسجيل الخروج" onPress={() => { void leave(); }} variant="secondary" loading={leaving} fullWidth />
      <ThemeSwitcher />
      </>
      ) : null}
      {section === "previews" ? (
      <>
      <FeedbackPreview />
      <StatesPreview />
      <ConnectionPreview />
      <ListsPreview />
      </>
      ) : null}
      {section === "settings" ? (
      <>
      <Card>
        <CardText role="label">فحص تشفير قاعدة البيانات</CardText>
        <CardText role="bodySmall">{__DEV__ ? "⚠️ نسخة تطوير: لا تُعتمد النتيجة" : "نسخة إنتاج"}</CardText>
        <Button label="تشغيل الفحص على هذا الجهاز" onPress={() => { void check(); }} variant="ghost" loading={checking} fullWidth />
      </Card>
      {checks === null ? null : (
        <View style={{ gap: layout.itemGap }}>
          {checks.map((c) => (
            <Card key={c.label}><CardText>{MARK[c.state]} {c.label}</CardText></Card>
          ))}
        </View>
      )}
      </>
      ) : null}
    </ScrollView>
    </NavShell>
  );
}
