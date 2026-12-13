// Task 4.3. The words of the categories screen, Arabic and English. Pure.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "التصنيفات",
  name: "اسم التصنيف",
  status: "الحالة",
  add: "إضافة تصنيف",
  edit: "تعديل التصنيف",
  save: "حفظ التصنيف",
  cancel: "إلغاء",
  disable: "تعطيل التصنيف",
  enable: "إعادة تفعيل التصنيف",
  saved: "تم الحفظ.",
  loading: "جارٍ تحميل التصنيفات…",
  loadFailed: "تعذّر عرض التصنيفات. لم يتغيّر أي شيء في بياناتك.",
  retry: "إعادة المحاولة",
  empty: "لا توجد تصنيفات بعد.",
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
  errors: {
    name_invalid: "أدخل اسم التصنيف (حتى 60 حرفاً).",
    name_taken: "يوجد تصنيف بهذا الاسم.",
    not_found: "التصنيف غير موجود.",
    forbidden: "ليست لديك صلاحية إدارة التصنيفات.",
    failed: "تعذّر الحفظ، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Categories",
  name: "Category name",
  status: "Status",
  add: "Add category",
  edit: "Edit category",
  save: "Save category",
  cancel: "Cancel",
  disable: "Deactivate category",
  enable: "Activate category",
  saved: "Saved.",
  loading: "Loading categories…",
  loadFailed: "The categories could not be shown. Nothing in your data was changed.",
  retry: "Try again",
  empty: "No categories yet.",
  statuses: { active: "Active", inactive: "Inactive" },
  errors: {
    name_invalid: "Enter the category name (up to 60 characters).",
    name_taken: "A category with this name already exists.",
    not_found: "The category was not found.",
    forbidden: "You are not allowed to manage categories.",
    failed: "Could not save. Nothing was changed.",
  },
};

export type CategoryWords = typeof AR;

export function categoryWords(language: AppLanguage): CategoryWords {
  return language === "en" ? EN : AR;
}
