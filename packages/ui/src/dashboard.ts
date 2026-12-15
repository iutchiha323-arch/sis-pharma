// Dashboard tiles are backed by the read-only figures service in @sis/core (task 4.27).
// The chart and alerts are deliberately placeholders until task 4.28. Never use a made-up zero.
export const DASHBOARD_TILES = Object.freeze([
  Object.freeze({ id: "salesToday", label: "صافي مبيعات اليوم" }),
  Object.freeze({ id: "purchasesToday", label: "صافي مشتريات اليوم" }),
  Object.freeze({ id: "lowStock", label: "نقص المخزون" }),
  Object.freeze({ id: "expiring", label: "دفعات قريبة الانتهاء" }),
] as const);
export const DASHBOARD_PANELS = Object.freeze([
  Object.freeze({ id: "alerts", title: "التنبيهات" }),
  Object.freeze({ id: "salesChart", title: "مبيعات آخر 7 أيام" }),
] as const);

export const DASHBOARD_TEXT = Object.freeze({
  unavailable: "غير متاح حسب صلاحيات الحساب",
  loading: "جارٍ تحميل الأرقام…",
  failed: "تعذّر تحميل أرقام لوحة التحكم.",
  retry: "إعادة المحاولة",
  panel: "لا تُعرض بيانات هنا بعد. تظهر في المهمة 4.28.",
} as const);
/** Tiles per row. An unknown width gives one (it always fits). */
export function dashboardColumns(width: number): 1 | 2 | 4 {
  if (!Number.isFinite(width) || width < 320) return 1;
  return width >= 720 ? 4 : 2;
}
