// Task 4.7.5. The words of the medicine catalog screen (list, search, details) and of the link between a product and a catalog entry,
// Arabic and English, plus small pure helpers. Nothing here reads the database, fills a field in or invents medicine data. Pure.
import { isolateLtr } from "./lists.ts";
import type { AppLanguage } from "./rtl.ts";

/** The source of an entry added by hand. Same text as MANUAL_SOURCE of @sis/core (a test compares them). */
export const MANUAL_SOURCE_NAME = "manual";

const AR = {
  title: "دليل الأدوية",
  note: "دليل عام منفصل عن المخزون: لا يغيّر كمية ولا سعراً. لا تُملأ بياناته تلقائياً، وكل إدخال يحمل مصدره.",
  search: "ابحث بالاسم التجاري أو العلمي أو المادة الفعّالة أو الباركود",
  show: "عرض",
  filterActive: "الفعّالة",
  filterInactive: "المعطّلة",
  filterAll: "الكل",
  brandName: "الاسم التجاري",
  genericName: "الاسم العلمي",
  activeIngredient: "المادة الفعّالة",
  strength: "التركيز",
  dosageForm: "الشكل الدوائي",
  packageSize: "حجم العبوة",
  manufacturer: "الشركة المصنّعة",
  country: "بلد المنشأ",
  barcode: "الباركود",
  classification: "التصنيف",
  source: "المصدر",
  sourceUpdated: "آخر تحديث من المصدر",
  status: "الحالة",
  sourceManual: "إدخال يدوي — غير موثّق من مصدر رسمي",
  notGiven: "غير مُدخل",
  detailTitle: "تفاصيل الإدخال",
  detailLoading: "جارٍ فتح الإدخال…",
  detailFailed: "تعذّر فتح الإدخال. لم يتغيّر أي شيء في بياناتك.",
  detailNotFound: "الإدخال غير موجود.",
  close: "إغلاق",
  edit: "تعديل الإدخال",
  disable: "تعطيل الإدخال",
  enable: "إعادة تفعيل الإدخال",
  statusChanged: "تم تغيير حالة الإدخال.",
  statusUnchanged: "لا تغيير: الإدخال على حالته.",
  loading: "جارٍ تحميل الدليل…",
  failed: "تعذّر عرض الدليل. لم يتغيّر أي شيء في بياناتك.",
  forbidden: "ليست لديك صلاحية عرض دليل الأدوية.",
  retry: "إعادة المحاولة",
  empty: "لا توجد إدخالات في الدليل بعد.",
  emptyManage: "لا توجد إدخالات في الدليل بعد. يمكنك إضافة إدخال يدوياً.",
  noMatch: "لا يوجد إدخال يطابق البحث.",
  more: "عرض المزيد",
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Drug catalog",
  note: "A shared catalog, separate from stock: it changes no quantity and no price. Its data is never filled in automatically, and every entry shows its source.",
  search: "Search by brand name, generic name, active ingredient or barcode",
  show: "Show",
  filterActive: "Active",
  filterInactive: "Inactive",
  filterAll: "All",
  brandName: "Brand name",
  genericName: "Generic name",
  activeIngredient: "Active ingredient",
  strength: "Strength",
  dosageForm: "Dosage form",
  packageSize: "Package size",
  manufacturer: "Manufacturer",
  country: "Country of origin",
  barcode: "Barcode",
  classification: "Classification",
  source: "Source",
  sourceUpdated: "Last updated by the source",
  status: "Status",
  sourceManual: "Entered by hand — not verified by an official source",
  notGiven: "Not entered",
  detailTitle: "Entry details",
  detailLoading: "Opening the entry…",
  detailFailed: "The entry could not be opened. Nothing in your data was changed.",
  detailNotFound: "The entry was not found.",
  close: "Close",
  edit: "Edit entry",
  disable: "Deactivate entry",
  enable: "Activate entry",
  statusChanged: "The entry status was changed.",
  statusUnchanged: "No change: the entry is already in that state.",
  loading: "Loading the catalog…",
  failed: "The catalog could not be shown. Nothing in your data was changed.",
  forbidden: "You are not allowed to view the drug catalog.",
  retry: "Try again",
  empty: "The catalog has no entries yet.",
  emptyManage: "The catalog has no entries yet. You can add an entry by hand.",
  noMatch: "No entry matches the search.",
  more: "Show more",
  statuses: { active: "Active", inactive: "Inactive" },
};

export type DrugWords = typeof AR;

export function drugWords(language: AppLanguage): DrugWords {
  return language === "en" ? EN : AR;
}

// ---------------------------------------------------------------- link between a product and an entry

const LINK_AR = {
  title: "ربط بدليل الأدوية",
  note: "الربط لا ينسخ أي بيانات إلى المنتج: يبقى اسمه وسعره ومخزونه كما هي.",
  loading: "جارٍ قراءة الربط…",
  loadFailed: "تعذّر قراءة الربط. لم يتغيّر أي شيء في بياناتك.",
  retry: "إعادة المحاولة",
  notLinked: "هذا المنتج غير مربوط بدليل الأدوية.",
  linkedTo: "مربوط بإدخال الدليل",
  entryInactive: "هذا الإدخال معطّل في الدليل. الربط باقٍ ويمكن إزالته.",
  entryMissing: "الإدخال المربوط غير متاح.",
  link: "ربط بإدخال من الدليل",
  change: "تغيير الربط",
  unlink: "إزالة الربط",
  pickTitle: "اختر إدخالاً من الدليل",
  search: "ابحث في الدليل",
  pickLoading: "جارٍ البحث في الدليل…",
  pickFailed: "تعذّر البحث في الدليل. لم يتغيّر أي شيء.",
  pickEmpty: "لا توجد إدخالات فعّالة في الدليل بعد. أضفها من شاشة دليل الأدوية.",
  pickNoMatch: "لا يوجد إدخال فعّال يطابق البحث.",
  pickMore: "عرض المزيد",
  cancel: "إلغاء",
  linked: "تم ربط المنتج بالدليل.",
  unlinked: "أُزيل الربط.",
  unchanged: "لا تغيير: الربط كما هو.",
  errors: {
    id_invalid: "تعذّر تحديد المنتج أو الإدخال. أعد فتح المنتج.",
    version_invalid: "تعذّر قراءة نسخة المنتج. أعد فتح المنتج.",
    product_not_found: "المنتج غير موجود.",
    entry_not_found: "الإدخال غير موجود في الدليل.",
    entry_inactive: "الإدخال معطّل، فلا يمكن الربط به.",
    conflict: "تغيّر المنتج منذ فتحته. أغلق النموذج وافتحه من جديد، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية ربط المنتجات بالدليل.",
    failed: "تعذّر تنفيذ العملية، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const LINK_EN: typeof LINK_AR = {
  title: "Link to the drug catalog",
  note: "Linking copies no data to the product: its name, price and stock stay as they are.",
  loading: "Reading the link…",
  loadFailed: "The link could not be read. Nothing in your data was changed.",
  retry: "Try again",
  notLinked: "This product is not linked to the drug catalog.",
  linkedTo: "Linked to the catalog entry",
  entryInactive: "This entry is inactive in the catalog. The link stays and can be removed.",
  entryMissing: "The linked entry is not available.",
  link: "Link to a catalog entry",
  change: "Change the link",
  unlink: "Remove the link",
  pickTitle: "Choose an entry from the catalog",
  search: "Search the catalog",
  pickLoading: "Searching the catalog…",
  pickFailed: "The catalog could not be searched. Nothing was changed.",
  pickEmpty: "The catalog has no active entries yet. Add them from the drug catalog screen.",
  pickNoMatch: "No active entry matches the search.",
  pickMore: "Show more",
  cancel: "Cancel",
  linked: "The product was linked to the catalog.",
  unlinked: "The link was removed.",
  unchanged: "No change: the link is as it was.",
  errors: {
    id_invalid: "The product or the entry could not be identified. Open the product again.",
    version_invalid: "The product version could not be read. Open the product again.",
    product_not_found: "The product was not found.",
    entry_not_found: "The entry was not found in the catalog.",
    entry_inactive: "The entry is inactive, so it cannot be linked.",
    conflict: "The product changed since you opened it. Close the form and open it again. Nothing was saved.",
    forbidden: "You are not allowed to link products to the catalog.",
    failed: "The action could not be done. Nothing was changed.",
  },
};

export type ProductCatalogWords = typeof LINK_AR;

export function productCatalogWords(language: AppLanguage): ProductCatalogWords {
  return language === "en" ? LINK_EN : LINK_AR;
}

// ---------------------------------------------------------------- pure helpers

/** What the entry shows as its source: hand-made entries say they are not verified; any other source is shown exactly as stored. */
export function drugSourceLabel(language: AppLanguage, source: string): string {
  return source === MANUAL_SOURCE_NAME ? drugWords(language).sourceManual : source;
}

/** "2023-11-14" from Unix seconds (UTC), or null when the source gave no date or the value is not usable. */
export function drugSourceDate(unixSeconds: number | null): string | null {
  if (unixSeconds === null || !Number.isFinite(unixSeconds) || unixSeconds <= 0) return null;
  const date = new Date(unixSeconds * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
}

/** One short line to tell entries apart in a picker: brand name, then strength and form when they exist. Nothing is added. */
export function drugOptionLabel(entry: { readonly brandName: string; readonly strength: string | null; readonly dosageForm: string | null }): string {
  return [entry.brandName, entry.strength, entry.dosageForm].filter((v): v is string => typeof v === "string" && v.trim() !== "").join(" · ");
}

/** Whether an entry was added by hand (the only kind whose data can be edited by hand). */
export function isManualDrugSource(source: string): boolean {
  return source === MANUAL_SOURCE_NAME;
}

/** Same shape as DrugDetail of @sis/core. */
export interface DrugDetailSource {
  readonly brandName: string;
  readonly genericName: string | null;
  readonly activeIngredient: string | null;
  readonly strength: string | null;
  readonly dosageForm: string | null;
  readonly packageSize: string | null;
  readonly manufacturer: string | null;
  readonly country: string | null;
  readonly barcode: string | null;
  readonly classification: string | null;
  readonly source: string;
  readonly sourceUpdatedAt: number | null;
  readonly status: "active" | "inactive";
}

export interface DrugDetailRow {
  readonly key: string;
  readonly label: string;
  readonly value: string;
  /** True when the entry holds nothing for this field (the value is then the "not entered" words, shown muted). */
  readonly missing: boolean;
}

/** Every field of an entry, in a fixed order. An empty field says "not entered": nothing is guessed or filled in. */
export function drugDetailRows(language: AppLanguage, entry: DrugDetailSource): readonly DrugDetailRow[] {
  const words = drugWords(language);
  const text = (key: string, label: string, value: string | null, ltr = false): DrugDetailRow =>
    value === null || value.trim() === ""
      ? { key, label, value: words.notGiven, missing: true }
      : { key, label, value: ltr ? isolateLtr(value) : value, missing: false };
  return [
    text("brandName", words.brandName, entry.brandName),
    text("genericName", words.genericName, entry.genericName),
    text("activeIngredient", words.activeIngredient, entry.activeIngredient),
    text("strength", words.strength, entry.strength),
    text("dosageForm", words.dosageForm, entry.dosageForm),
    text("packageSize", words.packageSize, entry.packageSize),
    text("manufacturer", words.manufacturer, entry.manufacturer),
    text("country", words.country, entry.country),
    text("barcode", words.barcode, entry.barcode, true),
    text("classification", words.classification, entry.classification),
    text("source", words.source, drugSourceLabel(language, entry.source)),
    text("sourceUpdated", words.sourceUpdated, drugSourceDate(entry.sourceUpdatedAt), true),
    text("status", words.status, words.statuses[entry.status] ?? entry.status),
  ];
}
