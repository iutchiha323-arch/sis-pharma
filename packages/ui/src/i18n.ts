// Translation core (task 3.15.1). Arabic words stay in their original source; English is the parallel table.
import { DASHBOARD_PANELS, DASHBOARD_TEXT, DASHBOARD_TILES } from "./dashboard.ts";
import { NAV_ITEMS } from "./navigation.ts";
import { DEFAULT_LANGUAGE, type AppLanguage } from "./rtl.ts";
const [home, navSales, products, drugs, previews, settings] = NAV_ITEMS;
const [sales, purchases, lowStock, expiring] = DASHBOARD_TILES;
const [alerts, chart] = DASHBOARD_PANELS;
const AR = {
  "nav.home": home.label,
  "nav.sales": navSales.label,
  "nav.products": products.label,
  "nav.drugs": drugs.label,
  "nav.previews": previews.label,
  "nav.settings": settings.label,
  "dashboard.salesToday": sales.label,
  "dashboard.purchasesToday": purchases.label,
  "dashboard.lowStock": lowStock.label,
  "dashboard.expiring": expiring.label,
  "dashboard.alerts": alerts.title,
  "dashboard.salesChart": chart.title,
  "dashboard.unavailable": DASHBOARD_TEXT.unavailable,
  "dashboard.loading": DASHBOARD_TEXT.loading,
  "dashboard.failed": DASHBOARD_TEXT.failed,
  "dashboard.retry": DASHBOARD_TEXT.retry,
  "dashboard.activityLoading": DASHBOARD_TEXT.activityLoading,
  "dashboard.activityFailed": DASHBOARD_TEXT.activityFailed,
  "dashboard.chartUnavailable": DASHBOARD_TEXT.chartUnavailable,
  "dashboard.chartEmpty": DASHBOARD_TEXT.chartEmpty,
  "dashboard.alertsUnavailable": DASHBOARD_TEXT.alertsUnavailable,
  "dashboard.alertsEmpty": DASHBOARD_TEXT.alertsEmpty,
  "dashboard.alertsTotal": DASHBOARD_TEXT.alertsTotal,
  "dashboard.alertMore": DASHBOARD_TEXT.alertMore,
  "dashboard.alertOutOfStock": DASHBOARD_TEXT.alertOutOfStock,
  "dashboard.alertLowStock": DASHBOARD_TEXT.alertLowStock,
  "dashboard.alertExpiring": DASHBOARD_TEXT.alertExpiring,
  "dashboard.alertProductHidden": DASHBOARD_TEXT.alertProductHidden,
  "dashboard.alertQuantity": DASHBOARD_TEXT.alertQuantity,
  "dashboard.alertMinimum": DASHBOARD_TEXT.alertMinimum,
  "dashboard.alertExpiryDate": DASHBOARD_TEXT.alertExpiryDate,
  "dashboard.alertRemaining": DASHBOARD_TEXT.alertRemaining,
  "dashboard.alertDays": DASHBOARD_TEXT.alertDays,
};
export type MessageKey = keyof typeof AR;
const EN: Readonly<Record<MessageKey, string>> = {
  "nav.home": "Home",
  "nav.sales": "Sales",
  "nav.products": "Products",
  "nav.drugs": "Drug catalog",
  "nav.previews": "Previews",
  "nav.settings": "Settings",
  "dashboard.salesToday": "Today's net sales",
  "dashboard.purchasesToday": "Today's net purchases",
  "dashboard.lowStock": "Low stock",
  "dashboard.expiring": "Expiring soon",
  "dashboard.alerts": "Alerts",
  "dashboard.salesChart": "Net sales, last 7 days",
  "dashboard.unavailable": "Not available with this account's permissions",
  "dashboard.loading": "Loading dashboard figures…",
  "dashboard.failed": "Dashboard figures could not be loaded.",
  "dashboard.retry": "Try again",
  "dashboard.activityLoading": "Loading chart and alerts…",
  "dashboard.activityFailed": "Chart and alerts could not be loaded. No data was changed.",
  "dashboard.chartUnavailable": "Sales data is not available with this account's permissions.",
  "dashboard.chartEmpty": "There are no sales points to display.",
  "dashboard.alertsUnavailable": "Alert data is not available with this account's permissions.",
  "dashboard.alertsEmpty": "There are no current alerts.",
  "dashboard.alertsTotal": "Total alerts",
  "dashboard.alertMore": "{count} additional alert(s).",
  "dashboard.alertOutOfStock": "Out of stock",
  "dashboard.alertLowStock": "Low stock",
  "dashboard.alertExpiring": "Batch expiring soon",
  "dashboard.alertProductHidden": "Product name unavailable with this account's permissions",
  "dashboard.alertQuantity": "On hand",
  "dashboard.alertMinimum": "Minimum",
  "dashboard.alertExpiryDate": "Expiry date",
  "dashboard.alertRemaining": "Remaining",
  "dashboard.alertDays": "days",
};
export const MESSAGES: Readonly<Record<AppLanguage, Readonly<Record<MessageKey, string>>>> = Object.freeze({ ar: Object.freeze(AR), en: Object.freeze(EN) });
/** An unknown language gets the default language, never an empty string. */
export function translate(language: string, key: MessageKey): string {
  const table = language === "en" ? MESSAGES.en : MESSAGES[DEFAULT_LANGUAGE];
  return table[key];
}
