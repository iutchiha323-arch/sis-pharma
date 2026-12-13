import { useCallback, useEffect, useRef, useState } from "react";
import { authWords, shellWords } from "@sis/ui";
import { LanguageProvider, useLanguage } from "./src/language";
import { AppState, StyleSheet, Text, View } from "react-native";
import { DEFAULT_LANGUAGE, bootGate, layout, space, textStyles, writingDirectionFor, type ColorTokens, type Notice } from "@sis/ui";
import type { Storage } from "@sis/db";
import { openAppStorage } from "./src/database";
import { WebLimitNotice } from "./src/auth/WebLimitNotice";
import { useAppFonts } from "./src/fonts";
import { needsFirstOwner } from "./src/owner";
import { getCurrentSession } from "./src/session";
import { ThemeProvider, useThemedStyles } from "./src/theme";
import { LoginScreen } from "./src/auth/LoginScreen";
import { NoticeCard } from "./src/auth/Notice";
import { OwnerSetupScreen } from "./src/auth/OwnerSetupScreen";
import { Button } from "./src/components/Button";
import { NotificationProvider } from "./src/components/Notifications";
import { SignedInScreen } from "./src/SignedInScreen";

// Task 3.1: colors and spacing come from @sis/ui. Task 3.2: font and direction too. Task 3.4: cards and buttons from src/components.
// Task 3.3: the mode (Day, Night, Black, White) is chosen and remembered by ThemeProvider; no screen fixes its own colors.
// Task 3.9: dialogs (components/Dialog) and notifications (NotificationProvider) work over any screen.
// Task 3.5: the first visible screen is the owner setup (first run) or the sign-in; a living saved session goes straight in.
type Phase =
  | { readonly name: "loading" }
  | { readonly name: "failed" }
  | { readonly name: "setup" }
  | { readonly name: "login"; readonly notice: Notice | null }
  | { readonly name: "home"; readonly displayName: string | null };

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  banners: { paddingHorizontal: layout.screenPadding, paddingTop: space[10], gap: layout.itemGap },
  center: { flex: 1, justifyContent: "center", padding: layout.screenPadding, gap: layout.itemGap },
  text: { ...textStyles.body, color: colors.text, textAlign: "center", writingDirection: writingDirectionFor(DEFAULT_LANGUAGE) },
});

function Root() {
  const fonts = useAppFonts();
  const { language, restartNeeded } = useLanguage();
  const auth = authWords(language);
  const shell = shellWords(language);
  const authRef = useRef(auth);
  authRef.current = auth;
  const styles = useThemedStyles(makeStyles);
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [storage, setStorage] = useState<Storage | null>(null);
  const [attempt, setAttempt] = useState(0);
  const phaseName = useRef(phase.name);
  phaseName.current = phase.name;

  // Open the database and decide the first screen. A failure here changes nothing on disk: the person can only retry.
  useEffect(() => {
    let cancelled = false;
    let opened: Storage | null = null;
    setPhase({ name: "loading" });
    (async () => {
      try {
        opened = await openAppStorage();
        const hasAnyUser = !(await needsFirstOwner(opened));
        const session = hasAnyUser ? await getCurrentSession(opened) : ({ ok: false, reason: "invalid" } as const);
        if (cancelled) { await opened.close().catch(() => undefined); return; }
        setStorage(opened);
        const gate = bootGate({ hasAnyUser, sessionValid: session.ok });
        setPhase(gate === "setup" ? { name: "setup" } : gate === "home" ? { name: "home", displayName: null } : { name: "login", notice: session.ok ? null : authRef.current.sessionEnd(session.reason) });
      } catch {
        if (opened !== null) await opened.close().catch(() => undefined);
        if (!cancelled) setPhase({ name: "failed" }); // only a fixed message is shown: no key, path or typed text
      }
    })();
    return () => { cancelled = true; };
  }, [attempt]);

  // Coming back to the app: check the saved session again, so one that ended while away does not stay open.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || phaseName.current !== "home" || storage === null) return;
      void getCurrentSession(storage).then((s) => {
        if (!s.ok) setPhase({ name: "login", notice: authRef.current.sessionEnd(s.reason) });
      }).catch(() => undefined);
    });
    return () => sub.remove();
  }, [storage]);

  const toLogin = useCallback((notice: Notice | null) => setPhase({ name: "login", notice }), []);
  const banners = (
    <View style={styles.banners}>
      {fonts === "error" ? <NoticeCard notice={{ status: "warning", text: shell.fontFailed }} /> : null}
      {restartNeeded ? <NoticeCard notice={{ status: "info", text: shell.restart }} /> : null}
    </View>
  );

  if (fonts === "loading") return <View style={styles.page} />;
  if (phase.name === "failed") {
    return (
      <View style={styles.page}>
        {banners}
        <View style={styles.center}>
          <WebLimitNotice />
          <NoticeCard notice={{ status: "danger", text: auth.text.openFailed }} />
          <Button label={auth.text.retry} onPress={() => setAttempt((n) => n + 1)} size="large" fullWidth />
        </View>
      </View>
    );
  }
  if (phase.name === "loading" || storage === null) {
    return <View style={styles.page}>{banners}<View style={styles.center}><Text style={styles.text}>{auth.text.loading}</Text></View></View>;
  }
  return (
    <View style={styles.page}>
      {banners}
      {phase.name === "setup" ? (
        <OwnerSetupScreen storage={storage} onSignedIn={(user) => setPhase({ name: "home", displayName: user.displayName })} onGoToLogin={toLogin} />
      ) : phase.name === "login" ? (
        <LoginScreen storage={storage} notice={phase.notice} onSignedIn={(user) => setPhase({ name: "home", displayName: user.displayName })} />
      ) : (
        <SignedInScreen storage={storage} displayName={phase.displayName} onSignedOut={() => toLogin(null)} />
      )}
    </View>
  );
}

export default function App() {
  return (
    <LanguageProvider>
    <ThemeProvider>
      <NotificationProvider>
        <Root />
      </NotificationProvider>
    </ThemeProvider>
    </LanguageProvider>
  );
}
