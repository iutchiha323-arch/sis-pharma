// The frame of the first screens (task 3.5): the SIS PHARMA mark, a title, the form in a card, and the appearance picker below.
// The form stays a card of at most layout.formMaxWidth in the middle, so it is the same on a phone and on a tablet.
// It scrolls (FormScroll, task 3.8): the field being typed in is kept above the keyboard, and the end of the content clears the navigation bar.
import { authWords } from "@sis/ui";
import { LanguageSwitcher, useLanguage } from "../language";
import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { DEFAULT_LANGUAGE, layout, radius, space, textStyles, writingDirectionFor, type ColorTokens } from "@sis/ui";
import { Card, CardText } from "../components/Card";
import { FormScroll } from "../components/FormScroll";
import { ThemeSwitcher } from "../ThemeSwitcher";
import { WebLimitNotice } from "./WebLimitNotice";
import { useThemedStyles } from "../theme";

const direction = writingDirectionFor(DEFAULT_LANGUAGE);
const MARK = space[16]; // the mark is a square of one step of the scale

const makeStyles = (colors: Readonly<ColorTokens>) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, justifyContent: "center", padding: layout.screenPadding, paddingTop: space[10], paddingBottom: layout.scrollBottomClearance, gap: layout.sectionGap },
  column: { width: "100%", maxWidth: layout.formMaxWidth, alignSelf: "center", gap: layout.sectionGap },
  brand: { alignItems: "center", gap: space[2] },
  mark: { width: MARK, height: MARK, borderRadius: radius.lg, backgroundColor: colors.primary, alignItems: "center", justifyContent: "center" },
  barAcross: { position: "absolute", width: space[8], height: space[2], borderRadius: radius.sm, backgroundColor: colors.onSolid },
  barUp: { position: "absolute", width: space[2], height: space[8], borderRadius: radius.sm, backgroundColor: colors.onSolid },
  name: { ...textStyles.display, color: colors.text, textAlign: "center" },
  tagline: { ...textStyles.body, color: colors.textMuted, textAlign: "center", writingDirection: direction },
});

export function AuthLayout({ title, intro, children }: { readonly title: string; readonly intro: string; readonly children: ReactNode }) {
  const styles = useThemedStyles(makeStyles);
  const text = authWords(useLanguage().language).text;
  return (
    <FormScroll style={styles.page} contentStyle={styles.content}>
      <View style={styles.column}>
        <View style={styles.brand} accessible accessibilityRole="header" accessibilityLabel={`${text.brand} - ${text.tagline}`}>
          <View style={styles.mark}>
            <View style={styles.barAcross} />
            <View style={styles.barUp} />
          </View>
          <Text style={styles.name}>{text.brand}</Text>
          <Text style={styles.tagline}>{text.tagline}</Text>
        </View>
        <WebLimitNotice />
        <Card elevation="medium">
          <CardText role="title">{title}</CardText>
          <CardText muted>{intro}</CardText>
          {children}
        </Card>
        <ThemeSwitcher />
        <LanguageSwitcher />
      </View>
    </FormScroll>
  );
}
