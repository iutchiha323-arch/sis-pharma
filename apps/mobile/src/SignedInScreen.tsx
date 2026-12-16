// The screen after sign-in. TEMPORARY: the real dashboard is task 3.14. It confirms who is in, offers sign-out (task 2.6.7),
// and keeps the on-device security check reachable for task 3.7. The check runs only when asked, never on its own at start.
import { shellWords } from "@sis/ui";
import { LanguageSwitcher, useLanguage } from "./language";
import { useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { DEFAULT_LANGUAGE, layout, navKindFor, space, textStyles, writingDirectionFor, type ColorTokens, type NavId } from "@sis/ui";
import type { Storage } from "@sis/db";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { CashDrawerSection } from "./CashDrawerSection";
import { CategoriesSection } from "./CategoriesSection";
import { SuppliersSection } from "./SuppliersSection";
import { CustomersSection } from "./CustomersSection";
import { FormScroll } from "./components/FormScroll";
import { DashboardScreen } from "./DashboardScreen";
import { DrugCatalogScreen } from "./DrugCatalogScreen";
import { NavShell } from "./components/NavShell";
import { SalesWorkspace } from "./SalesWorkspace";
import { ProductsScreen } from "./ProductsScreen";
import { StockSection } from "./StockSection";
import { BatchesSection } from "./BatchesSection";
import { PurchaseDocsSection } from "./PurchaseDocsSection";
import { PurchaseReturnsSection } from "./PurchaseReturnsSection";
import { PharmacyDocumentsSection } from "./PharmacyDocumentsSection";
import { NoticeCard } from "./auth/Notice";
import { FeedbackPreview } from "./FeedbackPreview";
import { StatesPreview } from "./StatesPreview";
import { ConnectionPreview } from "./ConnectionPreview";
import { ListsPreview } from "./ListsPreview";
import { signOut } from "./session";
import { ThemeSwitcher } from "./ThemeSwitcher";
import { UsersSection } from "./UsersSection";
import { useThemedStyles } from "./theme";
import { runChecks, type Check } from "./verify";

const MARK = { pass: "✅", fail: "❌", pending: "⏳" } as const;

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.backgroundAlt },
  content: { padding: layout.screenPadding, paddingTop: space[16], paddingBottom: layout.scrollBottomClearance, gap: layout.itemGap, width: "100%", maxWidth: layout.maxContentWidth, alignSelf: "center" },
  contentWide: { paddingTop: layout.screenPaddingWide, paddingHorizontal: layout.screenPaddingWide },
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
  const wide = navKindFor(useWindowDimensions().width) === "rail";
  const shell = shellWords(useLanguage().language);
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
    <FormScroll key={section} style={styles.page} contentStyle={wide ? [styles.content, styles.contentWide] : styles.content}>
      {wide ? null : <Text style={styles.title}>SIS PHARMA</Text>}
      {section === "home" ? (
      <>
      <DashboardScreen displayName={displayName} storage={storage} />
      <CashDrawerSection storage={storage} />
      </>
      ) : null}
      {section === "settings" ? (
      <>
      {leaveFailed ? <NoticeCard notice={{ status: "danger", text: shell.signOutFailed }} /> : null}
      <Button label={shell.signOut} onPress={() => { void leave(); }} variant="secondary" loading={leaving} fullWidth />
      <ThemeSwitcher />
      <LanguageSwitcher />
      <UsersSection storage={storage} />
      <CategoriesSection storage={storage} />
      <SuppliersSection storage={storage} />
      <CustomersSection storage={storage} />
      <PharmacyDocumentsSection storage={storage} />
      </>
      ) : null}
      {section === "sales" ? (
      <SalesWorkspace storage={storage} />
      ) : null}
      {section === "products" ? (
      <>
      <ProductsScreen storage={storage} />
      <StockSection storage={storage} />
      <BatchesSection storage={storage} />
      <PurchaseDocsSection storage={storage} />
      <PurchaseReturnsSection storage={storage} />
      </>
      ) : null}
      {section === "drugs" ? (
      <DrugCatalogScreen storage={storage} />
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
        <CardText role="label">{shell.checkTitle}</CardText>
        <CardText role="bodySmall">{__DEV__ ? shell.checkDevBuild : shell.checkReleaseBuild}</CardText>
        <Button label={shell.checkRun} onPress={() => { void check(); }} variant="ghost" loading={checking} fullWidth />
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
    </FormScroll>
    </NavShell>
  );
}
