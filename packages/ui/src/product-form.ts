// Task 4.5. The words of the add and edit product form, Arabic and English, how the typed text becomes numbers, and which field
// each error belongs to. Pure. The core (product-manage.ts) checks everything again; this only turns text into values.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  open: "إضافة منتج",
  edit: "تعديل المنتج",
  save: "حفظ المنتج",
  saveChanges: "حفظ التعديلات",
  cancel: "إلغاء",
  name: "اسم المنتج",
  sku: "رمز المنتج",
  skuHint: "أحرف إنجليزية وأرقام وشرطة فقط، ويُحفظ بأحرف كبيرة.",
  unit: "الوحدة الأساسية",
  unitHint: "مثل: علبة أو شريط أو حبة.",
  category: "التصنيف",
  noCategory: "بدون تصنيف",
  sellingPrice: "سعر البيع",
  purchasePrice: "سعر الشراء",
  moneyHint: "عدد صحيح بأصغر وحدة من عملة الصيدلية.",
  minStock: "الحد الأدنى للمخزون",
  maxStock: "الحد الأقصى للمخزون (اختياري)",
  disable: "تعطيل المنتج",
  enable: "إعادة تفعيل المنتج",
  loading: "جارٍ تحميل المنتج…",
  loadFailed: "تعذّر فتح المنتج. لم يتغيّر أي شيء في بياناتك.",
  added: "تمت إضافة المنتج.",
  updated: "تم حفظ التعديلات.",
  unchanged: "لا توجد تعديلات لحفظها.",
  errors: {
    name_invalid: "أدخل اسم المنتج (حتى 120 حرفاً).",
    sku_invalid: "رمز المنتج: حتى 40 خانة من الأحرف الإنجليزية والأرقام والنقطة والشرطة، دون مسافات.",
    sku_taken: "يوجد منتج بهذا الرمز.",
    unit_invalid: "أدخل الوحدة الأساسية (حتى 30 حرفاً).",
    category_invalid: "التصنيف غير موجود أو معطّل.",
    price_invalid: "أدخل سعر البيع كعدد صحيح.",
    cost_invalid: "أدخل سعر الشراء كعدد صحيح.",
    min_stock_invalid: "الحد الأدنى للمخزون عدد صحيح من صفر فأكثر.",
    max_stock_invalid: "الحد الأقصى يجب ألا يقل عن الحد الأدنى.",
    status_invalid: "حالة المنتج غير صالحة.",
    not_found: "المنتج غير موجود.",
    conflict: "تغيّر المنتج منذ فتحته. أغلق النموذج وافتحه من جديد، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية إضافة المنتجات أو تعديلها.",
    failed: "تعذّر الحفظ، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  open: "Add product",
  edit: "Edit product",
  save: "Save product",
  saveChanges: "Save changes",
  cancel: "Cancel",
  name: "Product name",
  sku: "Product code",
  skuHint: "English letters, digits and dashes only. Saved in capital letters.",
  unit: "Base unit",
  unitHint: "For example: box, strip or tablet.",
  category: "Category",
  noCategory: "No category",
  sellingPrice: "Selling price",
  purchasePrice: "Purchase price",
  moneyHint: "A whole number in the smallest unit of the pharmacy currency.",
  minStock: "Minimum stock",
  maxStock: "Maximum stock (optional)",
  disable: "Deactivate product",
  enable: "Activate product",
  loading: "Loading the product…",
  loadFailed: "The product could not be opened. Nothing in your data was changed.",
  added: "The product was added.",
  updated: "The changes were saved.",
  unchanged: "There are no changes to save.",
  errors: {
    name_invalid: "Enter the product name (up to 120 characters).",
    sku_invalid: "Product code: up to 40 English letters, digits, dots or dashes, no spaces.",
    sku_taken: "A product with this code already exists.",
    unit_invalid: "Enter the base unit (up to 30 characters).",
    category_invalid: "The category does not exist or is inactive.",
    price_invalid: "Enter the selling price as a whole number.",
    cost_invalid: "Enter the purchase price as a whole number.",
    min_stock_invalid: "Minimum stock is a whole number, zero or more.",
    max_stock_invalid: "The maximum must not be below the minimum.",
    status_invalid: "The product status is not valid.",
    not_found: "The product was not found.",
    conflict: "The product changed since you opened it. Close the form and open it again. Nothing was saved.",
    forbidden: "You are not allowed to add or edit products.",
    failed: "Could not save. Nothing was changed.",
  },
};

export type ProductFormWords = typeof AR;

export function productFormWords(language: AppLanguage): ProductFormWords {
  return language === "en" ? EN : AR;
}

/** What the person typed. A number field is text until it is parsed. `purchasePrice: null` = the person may not see the cost, so the field is not shown. */
export interface ProductFormValues {
  name: string;
  sku: string;
  baseUnit: string;
  categoryId: string | null;
  sellingPrice: string;
  purchasePrice: string | null;
  minStock: string;
  maxStock: string;
}

/** Same shape as NewProduct of @sis/core. */
export interface ParsedProduct {
  name: string;
  sku: string;
  baseUnit: string;
  categoryId: string | null;
  sellingPrice: number;
  purchasePrice?: number;
  minStock: number;
  maxStock: number | null;
}

/** The product as the edit form receives it (same shape as ProductDetail of @sis/core). */
export interface ProductFormSource {
  name: string;
  sku: string;
  baseUnit: string;
  categoryId: string | null;
  sellingPrice: number;
  purchasePrice: number | null;
  costVisible: boolean;
  minStock: number;
  maxStock: number | null;
}

export const EMPTY_PRODUCT_FORM = (costVisible: boolean): ProductFormValues => ({
  name: "", sku: "", baseUnit: "", categoryId: null, sellingPrice: "", purchasePrice: costVisible ? "" : null, minStock: "0", maxStock: "",
});

export function productFormFrom(product: ProductFormSource): ProductFormValues {
  return {
    name: product.name,
    sku: product.sku,
    baseUnit: product.baseUnit,
    categoryId: product.categoryId,
    sellingPrice: String(product.sellingPrice),
    purchasePrice: product.costVisible && product.purchasePrice !== null ? String(product.purchasePrice) : null,
    minStock: String(product.minStock),
    maxStock: product.maxStock === null ? "" : String(product.maxStock),
  };
}

const DIGITS_MAX = 13; // keeps every number exactly representable and below the core limits' order of magnitude

/** "12", "١٢" -> 12. undefined for empty text, signs, points, letters or more than 13 digits. */
export function parseWholeNumber(text: string): number | undefined {
  const plain = text
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .trim();
  if (!/^\d+$/.test(plain) || plain.length > DIGITS_MAX) return undefined;
  return Number(plain);
}

export type ProductFormResult = { readonly ok: true; readonly value: ParsedProduct } | { readonly ok: false; readonly code: string };

/**
 * Text to values. Selling price is required, and so is the purchase price when its field is shown; minimum stock empty = 0;
 * maximum stock empty = no maximum. Other checks (lengths, characters, limits) are the core's.
 */
export function parseProductForm(values: ProductFormValues): ProductFormResult {
  const sellingPrice = parseWholeNumber(values.sellingPrice);
  if (sellingPrice === undefined) return { ok: false, code: "price_invalid" };
  const value: ParsedProduct = {
    name: values.name, sku: values.sku, baseUnit: values.baseUnit, categoryId: values.categoryId,
    sellingPrice, minStock: 0, maxStock: null,
  };
  if (values.purchasePrice !== null) {
    const cost = parseWholeNumber(values.purchasePrice);
    if (cost === undefined) return { ok: false, code: "cost_invalid" };
    value.purchasePrice = cost;
  }
  if (values.minStock.trim() !== "") {
    const min = parseWholeNumber(values.minStock);
    if (min === undefined) return { ok: false, code: "min_stock_invalid" };
    value.minStock = min;
  }
  if (values.maxStock.trim() !== "") {
    const max = parseWholeNumber(values.maxStock);
    if (max === undefined) return { ok: false, code: "max_stock_invalid" };
    value.maxStock = max;
  }
  return { ok: true, value };
}

export type ProductFormField = "name" | "sku" | "baseUnit" | "category" | "sellingPrice" | "purchasePrice" | "minStock" | "maxStock";

/** The field an error belongs to; undefined for errors that belong to the whole form. */
export function productErrorField(code: string): ProductFormField | undefined {
  switch (code) {
    case "name_invalid": return "name";
    case "sku_invalid": case "sku_taken": return "sku";
    case "unit_invalid": return "baseUnit";
    case "category_invalid": return "category";
    case "price_invalid": return "sellingPrice";
    case "cost_invalid": return "purchasePrice";
    case "min_stock_invalid": return "minStock";
    case "max_stock_invalid": return "maxStock";
    default: return undefined;
  }
}
