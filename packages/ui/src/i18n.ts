// Translation core (task 3.15.1). Arabic words stay where they already live; this file adds English beside them. Nothing switches yet (3.15.4).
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
  "dashboard.panel": DASHBOARD_TEXT.panel,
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
  "dashboard.salesChart": "Sales, last 7 days",
  "dashboard.unavailable": "Not available with this account's permissions",
  "dashboard.loading": "Loading dashboard figures…",
  "dashboard.failed": "Dashboard figures could not be loaded.",
  "dashboard.retry": "Try again",
  "dashboard.panel": "Charts and alerts are scheduled for task 4.28.",
};

export const MESSAGES: Readonly<Record<AppLanguage, Readonly<Record<MessageKey, string>>>> = Object.freeze({ ar: Object.freeze(AR), en: Object.freeze(EN) });

/** The words for a key. An unknown language gives the default one, never an empty string. */
export function translate(language: string, key: MessageKey): string {
  const table = language === "en" ? MESSAGES.en : MESSAGES[DEFAULT_LANGUAGE];
  return table[key];
}
