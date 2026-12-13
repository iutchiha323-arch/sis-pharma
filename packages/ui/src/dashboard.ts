// Dashboard skeleton (task 3.14). No figures here: real numbers are task 4.27, the chart and alerts are 4.28. Never a made-up zero.
export const DASHBOARD_TILES = Object.freeze([
  Object.freeze({ id: "salesToday", label: "مبيعات اليوم" }),
  Object.freeze({ id: "purchasesToday", label: "مشتريات اليوم" }),
  Object.freeze({ id: "lowStock", label: "نقص المخزون" }),
  Object.freeze({ id: "expiring", label: "قريبة الانتهاء" }),
] as const);

export const DASHBOARD_PANELS = Object.freeze([
  Object.freeze({ id: "alerts", title: "التنبيهات" }),
  Object.freeze({ id: "salesChart", title: "مبيعات آخر 7 أيام" }),
] as const);

export const DASHBOARD_TEXT = Object.freeze({
  unavailable: "غير متاح بعد",
  panel: "لا تُعرض بيانات هنا بعد. تظهر عند إضافة العمليات.",
} as const);

/** Tiles per row. An unknown width gives one (it always fits). */
export function dashboardColumns(width: number): 1 | 2 | 4 {
  if (!Number.isFinite(width) || width < 320) return 1;
  return width >= 720 ? 4 : 2;
}
