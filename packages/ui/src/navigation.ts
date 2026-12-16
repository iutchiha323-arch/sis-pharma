// Phone and tablet navigation (task 3.13). Pure decisions, no React Native. Only sections that exist are listed (no dead button).
import { layout } from "./spacing.ts";

export const NAV_ITEMS = Object.freeze([
  Object.freeze({ id: "home", label: "الرئيسية" }),
  Object.freeze({ id: "sales", label: "البيع" }),
  Object.freeze({ id: "products", label: "المنتجات" }),
  Object.freeze({ id: "drugs", label: "دليل الأدوية" }),
  Object.freeze({ id: "previews", label: "التجارب" }),
  Object.freeze({ id: "settings", label: "الإعدادات" }),
] as const);

export type NavId = (typeof NAV_ITEMS)[number]["id"];
export type NavKind = "bottom" | "rail";

export const NAV_METRICS = Object.freeze({ railMinWidth: 900, railWidth: 232, itemMinHeight: layout.touchTargetLarge } as const);

/** A side rail on a wide window, a bottom bar otherwise (also when the width is unknown). */
export function navKindFor(width: number): NavKind {
  return Number.isFinite(width) && width >= NAV_METRICS.railMinWidth ? "rail" : "bottom";
}

/** Where the system back button goes. null: leave it to the system (already at home). */
export function navBackTarget(active: NavId): NavId | null {
  return active === "home" ? null : "home";
}
