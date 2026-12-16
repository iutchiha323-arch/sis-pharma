// Task 4.27 — real, permission-aware dashboard figures. The chart and alerts remain task 4.28.
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { getDashboardActivity, getDashboardNumbers, type DashboardActivity, type DashboardNumbers } from "@sis/core";
import type { Storage } from "@sis/db";
import { DASHBOARD_PANELS, DASHBOARD_TILES, dashboardBarHeight, dashboardColumns, dashboardDayLabel, formatCashAmount, layout, radius, shellWords, textStyles, translate, writingDirectionFor } from "@sis/ui";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";
import { useTheme } from "./theme";

const BASIS = { 1: "100%", 2: "47%", 4: "23%" } as const;
type LoadState = "loading" | "ready" | "failed";
export function DashboardScreen({ displayName, storage }: { readonly displayName: string | null; readonly storage: Storage }) {
  const [width, setWidth] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState>("loading");
  const [numbers, setNumbers] = useState<DashboardNumbers | null>(null);
  const [activityAttempt, setActivityAttempt] = useState(0);
  const [activityState, setActivityState] = useState<LoadState>("loading");
  const [activity, setActivity] = useState<DashboardActivity | null>(null);
  const { language } = useLanguage();
  const welcome = shellWords(language).welcome;
  const columns = dashboardColumns(width);
  const basis = BASIS[columns];
  const wide = columns === 4;
  const { colors } = useTheme();
  const tileTone = { salesToday: colors.accent, purchasesToday: colors.success, lowStock: colors.warning, expiring: colors.chart[4] } as const;
  const countText = (value: number) => new Intl.NumberFormat(language === "en" ? "en" : "ar").format(value);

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

  // Task 4.28 has its own read/retry state; it never changes or recalculates the 4.27 KPI values.
  useEffect(() => {
    let active = true;
    setActivityState("loading");
    setActivity(null);
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw new Error("dashboard activity session unavailable");
        const result = await getDashboardActivity(storage, {
          pharmacyId: check.session.pharmacyId,
          userId: check.session.userId,
        });
        if (active) {
          setActivity(result);
          setActivityState("ready");
        }
      } catch {
        if (active) {
          setActivity(null);
          setActivityState("failed");
        }
      }
    })();
    return () => { active = false; };
  }, [storage, activityAttempt]);

  const renderSalesChart = () => {
    if (activityState === "loading") return <CardText role="bodySmall" muted>{translate(language, "dashboard.activityLoading")}</CardText>;
    if (activityState === "failed") return <CardText role="bodySmall" muted>{translate(language, "dashboard.activityFailed")}</CardText>;
    const days = activity?.salesDays ?? null;
    if (days === null) return <CardText role="bodySmall" muted>{translate(language, "dashboard.chartUnavailable")}</CardText>;
    if (days.length === 0) return <CardText role="bodySmall" muted>{translate(language, "dashboard.chartEmpty")}</CardText>;
    const peak = Math.max(0, ...days.map((day) => Math.abs(day.netSales)));
    return (
      <View style={styles.chartColumns}>
        {days.map((day) => (
          <View key={day.date} style={styles.chartColumn}>
            <CardText role="bodySmall" muted>{formatCashAmount(day.netSales)}</CardText>
            <View style={[styles.chartTrack, wide ? styles.chartTrackWide : null, { backgroundColor: colors.surfaceMuted }]}>
              <View style={[styles.chartBar, {
                height: `${dashboardBarHeight(day.netSales, peak)}%` as `${number}%`,
                backgroundColor: day.netSales < 0 ? colors.danger : colors.chart[0],
              }]} />
            </View>
            <CardText role="bodySmall" muted>{dashboardDayLabel(day.date, language)}</CardText>
          </View>
        ))}
      </View>
    );
  };

  const renderAlerts = () => {
    if (activityState === "loading") return <CardText role="bodySmall" muted>{translate(language, "dashboard.activityLoading")}</CardText>;
    if (activityState === "failed") return <CardText role="bodySmall" muted>{translate(language, "dashboard.activityFailed")}</CardText>;
    const result = activity?.alerts ?? null;
    if (result === null) return <CardText role="bodySmall" muted>{translate(language, "dashboard.alertsUnavailable")}</CardText>;
    if (result.total === 0) return <CardText role="bodySmall" muted>{translate(language, "dashboard.alertsEmpty")}</CardText>;
    return (
      <View style={styles.alertList}>
        <CardText role="bodySmall" muted>{`${translate(language, "dashboard.alertsTotal")}: ${countText(result.total)}`}</CardText>
        {result.items.map((alert) => {
          const titleKey = alert.kind === "out_of_stock"
            ? "dashboard.alertOutOfStock"
            : alert.kind === "low_stock" ? "dashboard.alertLowStock" : "dashboard.alertExpiring";
          return (
            <Card key={alert.id} status={alert.severity}>
              <CardText role="bodySmall" muted>{translate(language, titleKey)}</CardText>
              <CardText role="label">{alert.productName ?? translate(language, "dashboard.alertProductHidden")}</CardText>
              <CardText role="bodySmall">
                {`${translate(language, "dashboard.alertQuantity")}: ${countText(alert.quantity)}`}
                {alert.minimum === null ? "" : ` • ${translate(language, "dashboard.alertMinimum")}: ${countText(alert.minimum)}`}
              </CardText>
              {alert.expiryDate === null ? null : (
                <CardText role="bodySmall" muted>
                  {`${translate(language, "dashboard.alertExpiryDate")}: ${dashboardDayLabel(alert.expiryDate, language)} • ${translate(language, "dashboard.alertRemaining")}: ${countText(alert.daysRemaining ?? 0)} ${translate(language, "dashboard.alertDays")}`}
                </CardText>
              )}
            </Card>
          );
        })}
        {result.total > result.items.length ? (
          <CardText role="bodySmall" muted>
            {translate(language, "dashboard.alertMore").replace("{count}", countText(result.total - result.items.length))}
          </CardText>
        ) : null}
      </View>
    );
  };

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
            <View style={[styles.kpi, { backgroundColor: tileTone[tile.id] }]}>
              <Text style={{ ...textStyles.label, color: colors.onSolid, writingDirection: writingDirectionFor(language) }}>{translate(language, `dashboard.${tile.id}`)}</Text>
              <Text style={{ ...textStyles.title, color: colors.onSolid, writingDirection: writingDirectionFor(language) }}>{valueFor(tile.id)}</Text>
            </View>
          </View>
        ))}
      </View>
      {state === "failed" ? (
        <Button label={translate(language, "dashboard.retry")} onPress={() => setAttempt((value) => value + 1)} variant="secondary" fullWidth />
      ) : null}
      <View style={styles.panels}>
        {DASHBOARD_PANELS.map((panel) => (
          <View key={panel.id} style={[styles.panel, wide ? { flexBasis: panel.id === "salesChart" ? "58%" : "38%" } : null]}>
            <Card>
              <CardText role="label">{translate(language, `dashboard.${panel.id}`)}</CardText>
              {panel.id === "salesChart" ? renderSalesChart() : renderAlerts()}
            </Card>
          </View>
        ))}
      </View>
      {activityState === "failed" ? (
        <Button label={translate(language, "dashboard.retry")} onPress={() => setActivityAttempt((value) => value + 1)} variant="secondary" fullWidth />
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  root: { width: "100%", gap: layout.itemGap },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap },
  tile: { flexGrow: 1 },
  kpi: { flexGrow: 1, borderRadius: radius.lg, padding: layout.cardPadding, gap: layout.itemGap },
  panels: { flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap },
  panel: { flexGrow: 1, flexBasis: "100%" },
  chartColumns: { flexDirection: "row", alignItems: "flex-end", gap: layout.itemGap, width: "100%" },
  chartColumn: { flex: 1, alignItems: "center", gap: 4 },
  chartTrack: { width: "72%", height: 84, justifyContent: "flex-end", overflow: "hidden", borderRadius: radius.sm },
  chartTrackWide: { height: 160 },
  chartBar: { width: "100%", borderTopLeftRadius: radius.sm, borderTopRightRadius: radius.sm },
  alertList: { gap: layout.itemGap },
});
