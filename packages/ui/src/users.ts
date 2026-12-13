// Task 4.1.2. The words of the users list, Arabic and English. Pure.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "المستخدمون",
  name: "الاسم",
  username: "اسم المستخدم",
  role: "الدور",
  status: "الحالة",
  loading: "جارٍ تحميل المستخدمين…",
  failed: "تعذّر عرض المستخدمين. لم يتغيّر أي شيء في بياناتك.",
  retry: "إعادة المحاولة",
  roles: { owner: "المالك", manager: "مدير", pharmacist: "صيدلي", cashier: "كاشير", storekeeper: "أمين مخزن", accountant: "محاسب" } as Record<string, string>,
  statuses: { active: "فعّال", disabled: "معطّل", locked: "مقفل" } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Users",
  name: "Name",
  username: "Username",
  role: "Role",
  status: "Status",
  loading: "Loading users…",
  failed: "The users could not be shown. Nothing in your data was changed.",
  retry: "Try again",
  roles: { owner: "Owner", manager: "Manager", pharmacist: "Pharmacist", cashier: "Cashier", storekeeper: "Storekeeper", accountant: "Accountant" },
  statuses: { active: "Active", disabled: "Disabled", locked: "Locked" },
};

export type UsersWords = typeof AR;

export function usersWords(language: AppLanguage): UsersWords {
  return language === "en" ? EN : AR;
}
