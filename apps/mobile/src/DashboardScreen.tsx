// Dashboard skeleton (task 3.14). Reads nothing: every figure says it is not available yet.
import { useLanguage } from "./language";
import { shellWords, translate } from "@sis/ui";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { DASHBOARD_PANELS, DASHBOARD_TILES, dashboardColumns, layout } from "@sis/ui";
import { Card, CardText } from "./components/Card";

const BASIS = { 1: "100%", 2: "47%", 4: "23%" } as const;

export function DashboardScreen({ displayName }: { readonly displayName: string | null }) {
  const [width, setWidth] = useState(0);
  const { language } = useLanguage();
  const welcome = shellWords(language).welcome;
  const basis = BASIS[dashboardColumns(width)];
  return (
    <View style={styles.root} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <CardText role="label">{displayName === null ? welcome : `${welcome}${language === "en" ? "," : "،"} ${displayName}`}</CardText>
      <View style={styles.tiles}>
        {DASHBOARD_TILES.map((t) => (
          <View key={t.id} style={[styles.tile, { flexBasis: basis }]}>
            <Card>
              <CardText role="bodySmall" muted>{translate(language, `dashboard.${t.id}`)}</CardText>
              <CardText role="label">{translate(language, "dashboard.unavailable")}</CardText>
            </Card>
          </View>
        ))}
      </View>
      {DASHBOARD_PANELS.map((p) => (
        <Card key={p.id}>
          <CardText role="label">{translate(language, `dashboard.${p.id}`)}</CardText>
          <CardText role="bodySmall" muted>{translate(language, "dashboard.panel")}</CardText>
        </Card>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { width: "100%", gap: layout.itemGap },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap },
  tile: { flexGrow: 1 },
});
