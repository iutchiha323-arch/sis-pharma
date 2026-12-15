// Task 4.27 — real, permission-aware dashboard figures. The chart and alerts remain task 4.28.
import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { getDashboardNumbers, type DashboardNumbers } from "@sis/core";
import type { Storage } from "@sis/db";
import { DASHBOARD_PANELS, DASHBOARD_TILES, dashboardColumns, formatCashAmount, layout, shellWords, translate } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const BASIS = { 1: "100%", 2: "47%", 4: "23%" } as const;
type LoadState = "loading" | "ready" | "failed";
export function DashboardScreen({ displayName, storage }: { readonly displayName: string | null; readonly storage: Storage }) {
  const [width, setWidth] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>("loading");
  const [numbers, setNumbers] = useState<DashboardNumbers | null>(null);
  const { language } = useLanguage();
  const welcome = shellWords(language).welcome;
  const basis = BASIS[dashboardColumns(width)];

  useEffect(() => {
    let active = true;
    setState("loading");
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw new Error("dashboard session unavailable");
        const result = await getDashboardNumbers(storage, {
          pharmacyId: check.session.pharmacyId,
          userId: check.session.userId,
        });
        if (active) {
          setNumbers(result);
          setState("ready");
        }
      } catch {
        if (active) {
          setNumbers(null);
          setState("failed");
        }
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  const valueFor = (id: keyof Pick<DashboardNumbers, "salesToday" | "purchasesToday" | "lowStock" | "expiring">): string => {
    if (state === "loading") return translate(language, "dashboard.loading");
    if (state === "failed") return translate(language, "dashboard.failed");
    const value = numbers?.[id] ?? null;
    return value === null ? translate(language, "dashboard.unavailable") : formatCashAmount(value);
  };

  return (
    <View style={styles.root} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <CardText role="label">{displayName === null ? welcome : `${welcome}${language === "en" ? "," : "،"} ${displayName}`}</CardText>
      <View style={styles.tiles}>
        {DASHBOARD_TILES.map((tile) => (
          <View key={tile.id} style={[styles.tile, { flexBasis: basis }]}>
            <Card>
              <CardText role="bodySmall" muted>{translate(language, `dashboard.${tile.id}`)}</CardText>
              <CardText role="label">{valueFor(tile.id)}</CardText>
            </Card>
          </View>
        ))}
      </View>
      {state === "failed" ? (
        <Button label={translate(language, "dashboard.retry")} onPress={() => setAttempt((value) => value + 1)} variant="secondary" fullWidth />
      ) : null}
      {DASHBOARD_PANELS.map((panel) => (
        <Card key={panel.id}>
          <CardText role="label">{translate(language, `dashboard.${panel.id}`)}</CardText>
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
