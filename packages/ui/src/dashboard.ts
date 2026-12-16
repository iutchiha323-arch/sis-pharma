// Dashboard display definitions. KPI calculations live in @sis/core; activity panels use its read-only task-4.28 service.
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
  activityLoading: "جارٍ تحميل الرسم والتنبيهات…",
  activityFailed: "تعذّر تحميل الرسم والتنبيهات. لم تتغير أي بيانات.",
  chartUnavailable: "بيانات المبيعات غير متاحة حسب صلاحيات الحساب.",
  chartEmpty: "لا توجد نقاط مبيعات لعرضها.",
  alertsUnavailable: "بيانات التنبيهات غير متاحة حسب صلاحيات الحساب.",
  alertsEmpty: "لا توجد تنبيهات حالية.",
  alertsTotal: "إجمالي التنبيهات",
  alertMore: "يوجد {count} تنبيه إضافي.",
  alertOutOfStock: "نفد المخزون",
  alertLowStock: "المخزون منخفض",
  alertExpiring: "دفعة قريبة من الانتهاء",
  alertProductHidden: "اسم المنتج غير متاح حسب الصلاحيات",
  alertQuantity: "الرصيد",
  alertMinimum: "الحد الأدنى",
  alertExpiryDate: "تاريخ الانتهاء",
  alertRemaining: "المتبقي",
  alertDays: "يوم",
} as const);
/** Tiles per row. An unknown width gives one (it always fits). */
export function dashboardColumns(width: number): 1 | 2 | 4 {
  if (!Number.isFinite(width) || width < 320) return 1;
  return width >= 720 ? 4 : 2;
}
/** A safe 0..100 bar height for a signed net amount; negative values keep their sign in the label and use a warning color in the view. */
export function dashboardBarHeight(value: number, peak: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(peak) || peak < 0) return 0;
  if (value === 0) return 2;
  return Math.max(6, Math.min(100, Math.round((Math.abs(value) / Math.max(1, peak)) * 100)));
}
/** Formats a validated YYYY-MM-DD business date at local noon to avoid a UTC date shift. */
export function dashboardDayLabel(value: string, language: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return DASHBOARD_TEXT.unavailable;
  const parts = value.split("-").map(Number);
  const year = parts[0] ?? 0;
  const month = parts[1] ?? 0;
  const day = parts[2] ?? 0;
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (!Number.isFinite(date.getTime()) || date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
    return DASHBOARD_TEXT.unavailable;
  }
  return new Intl.DateTimeFormat(language === "en" ? "en-GB" : "ar", { day: "numeric", month: "short" }).format(date);
}
