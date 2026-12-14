// Task 4.19.4ب. Shared words for the immediate summary returned by closeShift. Pure UI data; no storage or permissions.
import type { AppLanguage } from "./rtl.ts";

export const SHIFT_CLOSE_SUMMARY_TYPES = ["sale", "refund", "purchase", "expense", "deposit", "withdrawal", "correction"] as const;
export type ShiftCloseSummaryMovementType = (typeof SHIFT_CLOSE_SUMMARY_TYPES)[number];

const AR = {
  title: "ملخص إقفال الوردية",
  success: "تم إقفال الوردية بنجاح.",
  register: "الصندوق",
  openedAt: "وقت فتح الوردية",
  closedAt: "وقت الإقفال",
  opening: "رصيد بداية الوردية",
  expected: "الرصيد المتوقع قبل العدّ",
  counted: "النقد المعدود",
  difference: "الفرق",
  differenceKind: "نتيجة المطابقة",
  movementCount: "عدد الحركات",
  movementsTitle: "تفصيل الحركات المسجلة",
  kinds: { balanced: "مطابق", surplus: "زيادة", shortage: "عجز" },
  types: {
    sale: "مبيعات نقدية", refund: "مرتجعات", purchase: "مشتريات", expense: "مصروفات",
    deposit: "إيداعات", withdrawal: "مسحوبات", correction: "تسويات",
  } as Record<ShiftCloseSummaryMovementType, string>,
};

const EN: typeof AR = {
  title: "Shift closing summary",
  success: "The shift was closed successfully.",
  register: "Cash register",
  openedAt: "Shift opened",
  closedAt: "Shift closed",
  opening: "Opening cash",
  expected: "Expected cash before counting",
  counted: "Counted cash",
  difference: "Difference",
  differenceKind: "Reconciliation result",
  movementCount: "Movement count",
  movementsTitle: "Recorded movement breakdown",
  kinds: { balanced: "Balanced", surplus: "Surplus", shortage: "Shortage" },
  types: {
    sale: "Cash sales", refund: "Refunds", purchase: "Purchases", expense: "Expenses",
    deposit: "Deposits", withdrawal: "Withdrawals", correction: "Corrections",
  },
};

export type ShiftCloseSummaryWords = typeof AR;
export function shiftCloseSummaryWords(language: AppLanguage): ShiftCloseSummaryWords {
  return language === "en" ? EN : AR;
}
