// Task 4.4. The words of the product list, Arabic and English. Pure.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "المنتجات",
  search: "ابحث بالاسم أو رمز المنتج أو الباركود",
  name: "اسم المنتج",
  sku: "رمز المنتج",
  category: "التصنيف",
  unit: "الوحدة",
  status: "الحالة",
  loading: "جارٍ تحميل المنتجات…",
  failed: "تعذّر عرض المنتجات. لم يتغيّر أي شيء في بياناتك.",
  forbidden: "ليست لديك صلاحية عرض المنتجات.",
  retry: "إعادة المحاولة",
  empty: "لا توجد منتجات بعد.",
  noMatch: "لا يوجد منتج يطابق البحث.",
  more: "عرض المزيد",
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Products",
  search: "Search by name, product code or barcode",
  name: "Product name",
  sku: "Product code",
  category: "Category",
  unit: "Unit",
  status: "Status",
  loading: "Loading products…",
  failed: "The products could not be shown. Nothing in your data was changed.",
  forbidden: "You are not allowed to view products.",
  retry: "Try again",
  empty: "No products yet.",
  noMatch: "No product matches the search.",
  more: "Show more",
  statuses: { active: "Active", inactive: "Inactive" },
};

export type ProductWords = typeof AR;

export function productWords(language: AppLanguage): ProductWords {
  return language === "en" ? EN : AR;
}
