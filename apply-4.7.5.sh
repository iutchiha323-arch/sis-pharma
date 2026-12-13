#!/usr/bin/env bash
# Task 4.7.5: the medicine catalog screen and the product link picker (UI only: the core and the database are NOT changed). Safe to run twice.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/product-catalog-link.ts "Finish and commit 4.7.4 first."
need packages/core/src/drug-catalog-manage.ts "Finish and commit 4.7.3 first."
need packages/core/src/drug-catalog.ts "Finish and commit 4.7.2 first."
need apps/mobile/src/ProductsScreen.tsx "Are you in the repo root?"
need apps/mobile/src/ProductForm.tsx "Are you in the repo root?"
need apps/mobile/src/SignedInScreen.tsx "Are you in the repo root?"
echo "== writing files"
mkdir -p "$(dirname packages/ui/src/drug-catalog.ts)"
cat > packages/ui/src/drug-catalog.ts <<'SIS_4_7_5_FILE_0_EOF'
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
SIS_4_7_5_FILE_0_EOF
mkdir -p "$(dirname packages/ui/src/drug-catalog-form.ts)"
cat > packages/ui/src/drug-catalog-form.ts <<'SIS_4_7_5_FILE_1_EOF'
// Task 4.7.5. The add and edit form of a medicine catalog entry: words in both languages, how the typed text becomes values, and which
// field each error belongs to. Pure. The core (drug-catalog-manage.ts) cleans and checks everything again; nothing is filled in here:
// a field the person leaves blank is saved as empty, and the source of a hand-made entry is set by the core, never by the form.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  open: "إضافة إدخال إلى الدليل",
  edit: "تعديل الإدخال",
  save: "حفظ الإدخال",
  saveChanges: "حفظ التعديلات",
  cancel: "إلغاء",
  manualNote: "يُحفظ هذا الإدخال بمصدر «إدخال يدوي» وغير موثّق من مصدر رسمي. اترك الحقل فارغاً إن لم تعرف قيمته: لا يُعبَّأ أي حقل تلقائياً.",
  importedNote: "هذا الإدخال من مصدر موثّق، فلا تُعدَّل بياناته يدوياً. يمكن فقط تعطيله أو إعادة تفعيله.",
  brandHint: "إلزامي.",
  optionalHint: "اختياري.",
  barcodeHint: "اختياري. حروف إنجليزية وأرقام ونقطة وشرطة، من 4 خانات.",
  added: "تمت إضافة الإدخال إلى الدليل.",
  updated: "تم حفظ التعديلات.",
  unchanged: "لا توجد تعديلات لحفظها.",
  errors: {
    brand_invalid: "أدخل الاسم التجاري (حتى 120 حرفاً).",
    field_invalid: "أحد الحقول طويل أكثر من اللازم أو فيه رموز غير مسموحة.",
    barcode_invalid: "الباركود: من 4 إلى 64 خانة من الحروف الإنجليزية والأرقام والنقطة والشرطة.",
    status_invalid: "حالة الإدخال غير صالحة.",
    version_invalid: "تعذّر قراءة نسخة الإدخال. أغلقه وافتحه من جديد.",
    not_found: "الإدخال غير موجود.",
    not_manual: "هذا الإدخال من مصدر موثّق، فلا تُعدَّل بياناته يدوياً.",
    duplicate: "يوجد إدخال بالاسم والتركيز والشكل والعبوة والشركة نفسها.",
    barcode_taken: "يوجد إدخال بهذا الباركود.",
    conflict: "تغيّر الإدخال منذ فتحته. أغلقه وافتحه من جديد، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية إدارة دليل الأدوية.",
    failed: "تعذّر الحفظ، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  open: "Add a catalog entry",
  edit: "Edit entry",
  save: "Save entry",
  saveChanges: "Save changes",
  cancel: "Cancel",
  manualNote: "This entry is saved with the source \"manual entry\" and is not verified by an official source. Leave a field empty if you do not know its value: no field is filled in automatically.",
  importedNote: "This entry comes from a documented source, so its data is not edited by hand. It can only be deactivated or activated again.",
  brandHint: "Required.",
  optionalHint: "Optional.",
  barcodeHint: "Optional. English letters, digits, dots and dashes, at least 4 characters.",
  added: "The entry was added to the catalog.",
  updated: "The changes were saved.",
  unchanged: "There are no changes to save.",
  errors: {
    brand_invalid: "Enter the brand name (up to 120 characters).",
    field_invalid: "A field is too long or has characters that are not allowed.",
    barcode_invalid: "Barcode: 4 to 64 English letters, digits, dots or dashes.",
    status_invalid: "The entry status is not valid.",
    version_invalid: "The entry version could not be read. Close it and open it again.",
    not_found: "The entry was not found.",
    not_manual: "This entry comes from a documented source, so its data is not edited by hand.",
    duplicate: "An entry with the same brand, strength, form, pack and maker already exists.",
    barcode_taken: "An entry with this barcode already exists.",
    conflict: "The entry changed since you opened it. Close it and open it again. Nothing was saved.",
    forbidden: "You are not allowed to manage the drug catalog.",
    failed: "Could not save. Nothing was changed.",
  },
};

export type DrugFormWords = typeof AR;

export function drugFormWords(language: AppLanguage): DrugFormWords {
  return language === "en" ? EN : AR;
}

/** The fields of the form, in the order they are shown. */
export const DRUG_FORM_FIELDS = Object.freeze([
  "brandName", "genericName", "activeIngredient", "strength", "dosageForm", "packageSize", "manufacturer", "country", "barcode", "classification",
] as const);

export type DrugFormField = (typeof DRUG_FORM_FIELDS)[number];

/** The longest text each field takes. Same numbers as DRUG_FIELD_MAX of @sis/core (a test compares them). */
export const DRUG_FORM_MAX: Readonly<Record<DrugFormField, number>> = Object.freeze({
  brandName: 120, genericName: 120, activeIngredient: 200, strength: 100, dosageForm: 60,
  packageSize: 60, manufacturer: 120, country: 60, classification: 120, barcode: 64,
});

/** What the person typed. Every field is text; an empty text means "not entered". */
export type DrugFormValues = Record<DrugFormField, string>;

/** Same shape as NewDrugEntry of @sis/core: the brand name, and the other fields as text or null (empty). */
export type ParsedDrug = { brandName: string } & Record<Exclude<DrugFormField, "brandName">, string | null>;

/** The entry as the edit form receives it (same shape as DrugDetail of @sis/core). */
export interface DrugFormSource {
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
}

export const EMPTY_DRUG_FORM = (): DrugFormValues => ({
  brandName: "", genericName: "", activeIngredient: "", strength: "", dosageForm: "", packageSize: "", manufacturer: "", country: "", barcode: "", classification: "",
});

export function drugFormFrom(entry: DrugFormSource): DrugFormValues {
  return {
    brandName: entry.brandName,
    genericName: entry.genericName ?? "",
    activeIngredient: entry.activeIngredient ?? "",
    strength: entry.strength ?? "",
    dosageForm: entry.dosageForm ?? "",
    packageSize: entry.packageSize ?? "",
    manufacturer: entry.manufacturer ?? "",
    country: entry.country ?? "",
    barcode: entry.barcode ?? "",
    classification: entry.classification ?? "",
  };
}

export type DrugFormResult =
  | { readonly ok: true; readonly value: ParsedDrug }
  | { readonly ok: false; readonly code: string; readonly field: DrugFormField | undefined };

const orNull = (text: string): string | null => (text.trim() === "" ? null : text);

/**
 * Text to values. Only the brand name is required. A blank optional field becomes null (empty); nothing is guessed, copied from
 * another field or filled in. Other checks (lengths, characters, barcode shape, duplicates) are the core's.
 */
export function parseDrugForm(values: DrugFormValues): DrugFormResult {
  if (values.brandName.trim() === "") return { ok: false, code: "brand_invalid", field: "brandName" };
  return {
    ok: true,
    value: {
      brandName: values.brandName,
      genericName: orNull(values.genericName),
      activeIngredient: orNull(values.activeIngredient),
      strength: orNull(values.strength),
      dosageForm: orNull(values.dosageForm),
      packageSize: orNull(values.packageSize),
      manufacturer: orNull(values.manufacturer),
      country: orNull(values.country),
      barcode: orNull(values.barcode),
      classification: orNull(values.classification),
    },
  };
}

const isField = (value: unknown): value is DrugFormField => typeof value === "string" && (DRUG_FORM_FIELDS as readonly string[]).includes(value);

/** The field an error belongs to: the field the core named, else the one its code implies; undefined for errors of the whole form. */
export function drugErrorField(code: string, field?: unknown): DrugFormField | undefined {
  if (isField(field)) return field;
  switch (code) {
    case "brand_invalid": case "duplicate": return "brandName";
    case "barcode_invalid": case "barcode_taken": return "barcode";
    default: return undefined;
  }
}

/** The code and field of a thrown error (DrugManageError, DrugCatalogError...). Never the message, never a typed value. */
export function drugErrorOf(error: unknown): { readonly code: string; readonly field: DrugFormField | undefined } {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const field = (error as { field?: unknown } | null | undefined)?.field;
  const known = typeof code === "string" ? code : "failed";
  return { code: known, field: drugErrorField(known, field) };
}
SIS_4_7_5_FILE_1_EOF
mkdir -p "$(dirname packages/ui/test/drug-catalog-screen.test.ts)"
cat > packages/ui/test/drug-catalog-screen.test.ts <<'SIS_4_7_5_FILE_2_EOF'
// Task 4.7.5. The medicine catalog screen: words in both languages, the pure helpers, the form rules, and how the screens are wired.
// The screens themselves are checked on a device; these tests keep the words, the rules and the wiring from drifting away from the core.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DRUG_FORM_FIELDS, DRUG_FORM_MAX, EMPTY_DRUG_FORM, MANUAL_SOURCE_NAME, NAV_ITEMS, drugDetailRows, drugErrorField, drugErrorOf, drugFormFrom,
  drugFormWords, drugOptionLabel, drugSourceDate, drugSourceLabel, drugWords, isManualDrugSource, parseDrugForm, productCatalogWords, translate,
  type DrugDetailSource,
} from "../src/index.ts";

const core = (p: string) => readFileSync(new URL(`../../core/src/${p}`, import.meta.url), "utf8");
const app = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const unionCodes = (source: string, name: string): string[] => {
  const union = new RegExp(`export type ${name} =([^;]+);`).exec(source)?.[1] ?? "";
  return [...union.matchAll(/"([a-z_]+)"/g)].map((m) => m[1] as string);
};

const ENTRY: DrugDetailSource = {
  brandName: "Brand", genericName: null, activeIngredient: "Ingredient", strength: "5 mg", dosageForm: null, packageSize: null,
  manufacturer: null, country: null, barcode: "ABC-1234", classification: null, source: "manual", sourceUpdatedAt: null, status: "active",
};

test("both languages have the same words, the same error codes, and no empty text", () => {
  for (const [ar, en] of [
    [drugWords("ar"), drugWords("en")], [drugFormWords("ar"), drugFormWords("en")], [productCatalogWords("ar"), productCatalogWords("en")],
  ] as const) {
    assert.deepEqual(Object.keys(en), Object.keys(ar));
    for (const [k, v] of Object.entries(ar)) {
      if (typeof v === "string") assert.ok(v.trim() !== "" && String((en as Record<string, unknown>)[k]).trim() !== "", k);
      else assert.deepEqual(Object.keys((en as Record<string, Record<string, string>>)[k] ?? {}), Object.keys(v), k);
    }
  }
  for (const text of [...Object.values(drugFormWords("ar").errors), ...Object.values(drugFormWords("en").errors),
    ...Object.values(productCatalogWords("ar").errors), ...Object.values(productCatalogWords("en").errors)]) assert.ok(text.length > 0);
});

test("every error the core can give has a message", () => {
  const manage = unionCodes(core("drug-catalog-manage.ts"), "DrugManageErrorCode");
  const link = unionCodes(core("product-catalog-link.ts"), "ProductCatalogLinkErrorCode");
  assert.ok(manage.length >= 12 && link.length >= 8);
  for (const c of manage) assert.ok(drugFormWords("ar").errors[c] && drugFormWords("en").errors[c], c);
  for (const c of link) assert.ok(productCatalogWords("ar").errors[c] && productCatalogWords("en").errors[c], c);
});

test("the form and the source name agree with the core", () => {
  assert.match(core("drug-catalog-manage.ts"), new RegExp(`MANUAL_SOURCE = "${MANUAL_SOURCE_NAME}"`));
  const block = /DRUG_FIELD_MAX = \{([^}]+)\}/.exec(core("drug-catalog-manage.ts"))?.[1] ?? "";
  for (const f of DRUG_FORM_FIELDS) {
    assert.equal(Number(new RegExp(`${f}:\\s*(\\d+)`).exec(block)?.[1]), DRUG_FORM_MAX[f], f);
  }
  assert.equal(DRUG_FORM_FIELDS.length, 10);
});

test("the catalog has its own section in the navigation, with words in both languages", () => {
  assert.ok(NAV_ITEMS.some((i) => i.id === "drugs"));
  assert.equal(translate("ar", "nav.drugs"), drugWords("ar").title);
  assert.equal(translate("en", "nav.drugs"), "Drug catalog");
});

test("the source: hand-made entries say they are not verified, any other source is shown as stored", () => {
  assert.equal(isManualDrugSource("manual"), true);
  assert.equal(isManualDrugSource("Some Registry"), false);
  assert.equal(drugSourceLabel("ar", "manual"), drugWords("ar").sourceManual);
  assert.equal(drugSourceLabel("en", "manual"), drugWords("en").sourceManual);
  assert.equal(drugSourceLabel("ar", "Some Registry"), "Some Registry");
  assert.equal(drugSourceDate(1700000000), "2023-11-14");
  for (const bad of [null, 0, -5, Number.NaN, Number.POSITIVE_INFINITY, 1e20]) assert.equal(drugSourceDate(bad), null, String(bad));
});

test("an entry shows every field in a fixed order; an empty field says it was not entered and nothing is made up", () => {
  const rows = drugDetailRows("en", ENTRY);
  assert.deepEqual(rows.map((r) => r.key), [
    "brandName", "genericName", "activeIngredient", "strength", "dosageForm", "packageSize", "manufacturer", "country", "barcode",
    "classification", "source", "sourceUpdated", "status",
  ]);
  const by = (k: string) => rows.find((r) => r.key === k)!;
  assert.deepEqual([by("genericName").value, by("genericName").missing], [drugWords("en").notGiven, true]);
  assert.deepEqual([by("brandName").value, by("brandName").missing], ["Brand", false]);
  assert.equal(by("source").value, drugWords("en").sourceManual);
  assert.equal(by("sourceUpdated").missing, true);
  assert.equal(by("status").value, "Active");
  assert.ok(by("barcode").value.includes("ABC-1234") && by("barcode").value !== "ABC-1234", "the barcode is kept in one left-to-right run");
  assert.equal(drugDetailRows("ar", { ...ENTRY, status: "inactive" }).find((r) => r.key === "status")?.value, "معطّل");
  assert.equal(drugDetailRows("en", { ...ENTRY, genericName: "   " }).find((r) => r.key === "genericName")?.missing, true);
});

test("the picker line is the brand name plus the strength and form it really has", () => {
  assert.equal(drugOptionLabel({ brandName: "B", strength: "5 mg", dosageForm: "Tablet" }), "B · 5 mg · Tablet");
  assert.equal(drugOptionLabel({ brandName: "B", strength: null, dosageForm: "" }), "B");
});

test("the form: only the brand name is required, blanks stay empty, nothing is filled in, no source is sent", () => {
  const empty = EMPTY_DRUG_FORM();
  assert.deepEqual(parseDrugForm(empty), { ok: false, code: "brand_invalid", field: "brandName" });
  assert.deepEqual(parseDrugForm({ ...empty, brandName: "   " }), { ok: false, code: "brand_invalid", field: "brandName" });
  const only = parseDrugForm({ ...empty, brandName: "Brand" });
  assert.deepEqual(only, { ok: true, value: {
    brandName: "Brand", genericName: null, activeIngredient: null, strength: null, dosageForm: null, packageSize: null,
    manufacturer: null, country: null, barcode: null, classification: null,
  } });
  const full = parseDrugForm({ ...empty, brandName: "Brand", strength: "5 mg", barcode: " ABC-1234 ", genericName: "  " });
  assert.ok(full.ok);
  if (full.ok) {
    assert.equal(full.value.strength, "5 mg");
    assert.equal(full.value.barcode, " ABC-1234 ", "cleaning is the core's job, so both sides agree on one rule");
    assert.equal(full.value.genericName, null);
    assert.ok(!("source" in full.value) && !("status" in full.value));
  }
});

test("an entry becomes form values and back without changing anything", () => {
  const values = drugFormFrom(ENTRY);
  assert.equal(values.genericName, "");
  assert.equal(values.brandName, "Brand");
  const parsed = parseDrugForm(values);
  assert.ok(parsed.ok);
  if (parsed.ok) {
    assert.equal(parsed.value.activeIngredient, "Ingredient");
    assert.equal(parsed.value.genericName, null);
    assert.equal(parsed.value.dosageForm, null);
  }
});

test("an error goes to its field: the field the core named, else the one its code implies", () => {
  assert.equal(drugErrorField("field_invalid", "strength"), "strength");
  assert.equal(drugErrorField("field_invalid", "nonsense"), undefined);
  assert.equal(drugErrorField("brand_invalid"), "brandName");
  assert.equal(drugErrorField("duplicate"), "brandName");
  assert.equal(drugErrorField("barcode_taken"), "barcode");
  assert.equal(drugErrorField("barcode_invalid"), "barcode");
  for (const c of ["conflict", "forbidden", "failed", "not_manual", "not_found"]) assert.equal(drugErrorField(c), undefined, c);
  assert.deepEqual(drugErrorOf({ code: "field_invalid", field: "country", message: "secret typed text" }), { code: "field_invalid", field: "country" });
  assert.deepEqual(drugErrorOf(new Error("secret typed text")), { code: "failed", field: undefined });
  assert.deepEqual(drugErrorOf(null), { code: "failed", field: undefined });
});

test("the new screens are wired to the core, the permissions and the product form", () => {
  const screen = app("DrugCatalogScreen.tsx");
  for (const name of ["searchDrugCatalog", "getDrugCatalogEntry", "drugs.manage", "DataList", "DrugDetailView", "DrugForm"]) assert.match(screen, new RegExp(name), name);
  assert.match(screen, /canManage && panel\.name === "closed"/, "the add button exists only for a person who may manage");
  const form = app("DrugForm.tsx");
  assert.match(form, /createDrugEntry\(/);
  assert.match(form, /updateDrugEntry\(/);
  assert.match(form, /expectedVersion: entry\.rowVersion/, "an edit quotes the version the person saw");
  assert.doesNotMatch(noComments(form), /\bsource\b/, "the form never sends a source: the core sets it");
  const detail = app("DrugDetailView.tsx");
  assert.match(detail, /setDrugEntryStatus\(/);
  assert.match(detail, /isManualDrugSource\(entry\.source\)/, "only a hand-made entry can be edited by hand");
  assert.doesNotMatch(noComments(detail), /\bdelete/i, "an entry is made inactive, never deleted");
  const section = app("ProductCatalogSection.tsx");
  for (const name of ["getProductCatalogLink", "linkProductToCatalogEntry", "unlinkProductFromCatalogEntry", "link\\.productVersion"]) assert.match(section, new RegExp(name), name);
  assert.match(section, /status: "active"/, "the picker offers active entries only");
  assert.match(app("ProductForm.tsx"), /<ProductCatalogSection\b/);
  assert.match(app("ProductsScreen.tsx"), /onProductChanged=/);
  assert.match(app("SignedInScreen.tsx"), /section === "drugs"/);
});

test("the catalog stays separate from stock: the new screens use no inventory, batch or sale function and write nothing but what they are for", () => {
  for (const f of ["DrugCatalogScreen.tsx", "DrugDetailView.tsx", "DrugForm.tsx", "ProductCatalogSection.tsx"]) {
    const code = noComments(app(f));
    assert.doesNotMatch(code, /\b(?:batch|inventory|movement|balance|fefo|sale)\w*\s*\(/i, f);
    assert.doesNotMatch(code, /from "@sis\/core"[\s\S]*?(?:batch|inventory)/i, f);
  }
});

test("the new screens show fixed words only, keep their words in @sis/ui, log nothing and store nothing in the browser", () => {
  for (const f of ["DrugCatalogScreen.tsx", "DrugDetailView.tsx", "DrugForm.tsx", "ProductCatalogSection.tsx"]) {
    const code = noComments(app(f));
    assert.doesNotMatch(code, /[\u0621-\u064A]/, `${f}: no hand-written Arabic`);
    assert.doesNotMatch(code, /\bconsole\s*\./, f);
    assert.doesNotMatch(code, /\b(?:localStorage|sessionStorage|AsyncStorage)\b/, f);
    assert.doesNotMatch(code, /\.message\b/, `${f}: no exception text is shown`);
  }
});
SIS_4_7_5_FILE_2_EOF
mkdir -p "$(dirname apps/mobile/src/DrugCatalogScreen.tsx)"
cat > apps/mobile/src/DrugCatalogScreen.tsx <<'SIS_4_7_5_FILE_3_EOF'
// Task 4.7.5. The medicine catalog: list, search, details, and the add and edit form. The storage layer checks `drugs.view` (or `products.view`)
// on every read and the core checks `drugs.manage` on every write. The catalog is global and separate from stock: nothing here touches
// batches, balances or movements, and no medicine data is filled in or invented.
import { useCallback, useEffect, useState } from "react";
import { getDrugCatalogEntry, searchDrugCatalog, type DrugDetail, type DrugPage, type DrugStatusFilter, type DrugSummary } from "@sis/core";
import type { Storage } from "@sis/db";
import { drugFormWords, drugSourceLabel, drugWords, errorCodeOf, layout, type ColumnDef } from "@sis/ui";
import { View } from "react-native";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { DrugDetailView } from "./DrugDetailView";
import { DrugForm } from "./DrugForm";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "loading" | "failed" | "forbidden" }
  | { readonly name: "ready"; readonly page: DrugPage; readonly query: string };

/** `closed`; `loading` while an entry is read; `detail` shows one entry; `form` with `entry: null` is a new entry. */
type Panel =
  | { readonly name: "closed" | "loading" }
  | { readonly name: "failed"; readonly code: string }
  | { readonly name: "detail"; readonly entry: DrugDetail }
  | { readonly name: "form"; readonly entry: DrugDetail | null };

const STEP = 50;
const WAIT_MS = 300; // search after the typing pauses
const FILTERS: readonly DrugStatusFilter[] = ["active", "inactive", "all"];

export function DrugCatalogScreen({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = drugWords(language);
  const formWords = drugFormWords(language);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DrugStatusFilter>("active");
  const [limit, setLimit] = useState(STEP);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ name: "loading" });
  const [canManage, setCanManage] = useState(false);
  const [panel, setPanel] = useState<Panel>({ name: "closed" });
  const [saved, setSaved] = useState<"added" | "updated" | "unchanged" | null>(null);
  const retry = useCallback(() => { setState({ name: "loading" }); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return;
        const granted = await storage.permissionsOf(check.session.pharmacyId, check.session.userId);
        if (active) setCanManage(granted.has("drugs.manage"));
      } catch {
        if (active) setCanManage(false); // no button rather than a button that cannot work
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  async function openDetail(entryId: string): Promise<void> {
    setSaved(null);
    setPanel({ name: "loading" });
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) return setPanel({ name: "failed", code: "forbidden" });
      const entry = await getDrugCatalogEntry(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, entryId);
      setPanel({ name: "detail", entry });
    } catch (error) {
      setPanel({ name: "failed", code: errorCodeOf(error) ?? "failed" }); // fixed words only
    }
  }

  function finished(kind: "added" | "updated" | "unchanged"): void {
    setSaved(kind);
    setPanel({ name: "closed" });
    retry();
  }

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: State) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "forbidden" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchDrugCatalog(storage, { pharmacyId, userId }, { query, status: filter, limit }) });
        } catch (error) {
          show({ name: errorCodeOf(error) === "forbidden" ? "forbidden" : "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, filter, limit, attempt]);

  const filterLabel = (f: DrugStatusFilter): string => (f === "active" ? words.filterActive : f === "inactive" ? words.filterInactive : words.filterAll);
  const columns: readonly ColumnDef<DrugSummary>[] = [
    { id: "brand", header: words.brandName, kind: "text", value: (d) => d.brandName, sortable: true, primary: true, weight: 2 },
    { id: "strength", header: words.strength, kind: "text", value: (d) => d.strength },
    { id: "form", header: words.dosageForm, kind: "text", value: (d) => d.dosageForm },
    { id: "source", header: words.source, kind: "text", value: (d) => drugSourceLabel(language, d.source) },
    { id: "status", header: words.status, kind: "text", value: (d) => words.statuses[d.status] ?? d.status, sortable: true },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall" muted>{words.note}</CardText>
      {state.name === "forbidden" ? <NoticeCard notice={{ status: "danger", text: words.forbidden }} /> : (
        <>
          <TextField label={words.search} value={query} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
          <CardText role="label">{words.show}</CardText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            {FILTERS.map((f) => (
              <Button key={f} label={filter === f ? `${filterLabel(f)} ✓` : filterLabel(f)} variant={filter === f ? "primary" : "secondary"}
                onPress={() => { setFilter(f); setLimit(STEP); }} />
            ))}
          </View>
        </>
      )}
      {saved !== null ? <NoticeCard notice={{ status: saved === "unchanged" ? "info" : "success", text: formWords[saved] }} /> : null}
      {canManage && panel.name === "closed" ? <Button label={formWords.open} variant="secondary" onPress={() => { setSaved(null); setPanel({ name: "form", entry: null }); }} fullWidth /> : null}
      {panel.name === "loading" ? <CardText role="bodySmall">{words.detailLoading}</CardText> : null}
      {panel.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: panel.code === "not_found" ? words.detailNotFound : panel.code === "forbidden" ? words.forbidden : words.detailFailed }} />
          <Button label={words.close} variant="secondary" onPress={() => setPanel({ name: "closed" })} fullWidth />
        </>
      ) : null}
      {panel.name === "detail" ? (
        <DrugDetailView key={`${panel.entry.id}:${panel.entry.rowVersion}`} storage={storage} entry={panel.entry} canManage={canManage}
          onEdit={() => setPanel({ name: "form", entry: panel.entry })}
          onChanged={() => { void openDetail(panel.entry.id); retry(); }}
          onClose={() => setPanel({ name: "closed" })} />
      ) : null}
      {panel.name === "form" ? (
        <DrugForm key={panel.entry?.id ?? "new"} storage={storage} entry={panel.entry} onSaved={finished} onCancel={() => setPanel({ name: "closed" })} />
      ) : null}
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {state.name === "ready" && state.page.total === 0 ? (
        <CardText role="bodySmall">{state.query.trim() !== "" ? words.noMatch : canManage ? words.emptyManage : words.empty}</CardText>
      ) : null}
      {state.name === "ready" && state.page.total > 0 ? (
        <DataList embedded columns={columns} rows={state.page.items} keyOf={(d) => d.id} onPressRow={(d) => { void openDetail(d.id); }} />
      ) : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
    </Card>
  );
}
SIS_4_7_5_FILE_3_EOF
mkdir -p "$(dirname apps/mobile/src/DrugDetailView.tsx)"
cat > apps/mobile/src/DrugDetailView.tsx <<'SIS_4_7_5_FILE_4_EOF'
// Task 4.7.5. One catalog entry with everything it holds, its source, and (for a person who holds `drugs.manage`) the way to edit it or
// to make it inactive or active again. An entry is never deleted. An empty field says "not entered": nothing is guessed or filled in.
// An entry from a documented source (task 6.7) keeps its data: only its status can be changed by hand. The core checks all of this again.
import { useState } from "react";
import { View } from "react-native";
import { setDrugEntryStatus, type DrugDetail } from "@sis/core";
import type { Storage } from "@sis/db";
import { drugDetailRows, drugFormWords, drugWords, errorCodeOf, isManualDrugSource, layout } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  readonly entry: DrugDetail;
  /** Whether the person holds `drugs.manage`. */
  readonly canManage: boolean;
  readonly onEdit: () => void;
  /** The status was changed: the screen reads the entry and the list again. */
  readonly onChanged: () => void;
  readonly onClose: () => void;
}

export function DrugDetailView({ storage, entry, canManage, onEdit, onChanged, onClose }: Props) {
  const { language } = useLanguage();
  const words = drugWords(language);
  const formWords = drugFormWords(language);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const manual = isManualDrugSource(entry.source);

  async function toggleStatus(): Promise<void> {
    if (busy) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      await setDrugEntryStatus(storage, scope, entry.id, entry.status === "active" ? "inactive" : "active", entry.rowVersion);
      onChanged();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed"); // fixed words only
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.detailTitle}</CardText>
      {drugDetailRows(language, entry).map((row) => (
        <View key={row.key}>
          <CardText role="bodySmall" muted>{row.label}</CardText>
          <CardText muted={row.missing}>{row.value}</CardText>
        </View>
      ))}
      {canManage && !manual ? <NoticeCard notice={{ status: "info", text: formWords.importedNote }} /> : null}
      {problem !== null ? <NoticeCard notice={{ status: "danger", text: formWords.errors[problem] ?? formWords.errors["failed"] ?? words.detailFailed }} /> : null}
      {canManage && manual ? <Button label={words.edit} variant="secondary" disabled={busy} onPress={onEdit} fullWidth /> : null}
      {canManage ? (
        <Button label={entry.status === "active" ? words.disable : words.enable} variant="secondary" loading={busy}
          onPress={() => { void toggleStatus(); }} fullWidth />
      ) : null}
      <Button label={words.close} variant="ghost" disabled={busy} onPress={onClose} fullWidth />
    </View>
  );
}
SIS_4_7_5_FILE_4_EOF
mkdir -p "$(dirname apps/mobile/src/DrugForm.tsx)"
cat > apps/mobile/src/DrugForm.tsx <<'SIS_4_7_5_FILE_5_EOF'
// Task 4.7.5. The add and edit form of a catalog entry, BY HAND. The core checks every field, the permission `drugs.manage` and the stale-copy
// rule again and saves in one transaction. Only what the person typed is saved: a blank optional field stays empty, nothing is filled in,
// and the source is set by the core (always "manual" here), never sent by this form. An entry from a documented source is not edited here.
import { useState } from "react";
import { View } from "react-native";
import { createDrugEntry, updateDrugEntry, type DrugDetail } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  DRUG_FORM_FIELDS, DRUG_FORM_MAX, EMPTY_DRUG_FORM, drugErrorOf, drugFormFrom, drugFormWords, drugWords, layout, parseDrugForm,
  type DrugFormField, type DrugFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  /** null: a new entry. */
  readonly entry: DrugDetail | null;
  readonly onSaved: (kind: "added" | "updated" | "unchanged") => void;
  readonly onCancel: () => void;
}

interface Problem { readonly code: string; readonly field: DrugFormField | undefined }

export function DrugForm({ storage, entry, onSaved, onCancel }: Props) {
  const { language } = useLanguage();
  const words = drugFormWords(language);
  const labels = drugWords(language);
  const [values, setValues] = useState<DrugFormValues>(() => (entry === null ? EMPTY_DRUG_FORM() : drugFormFrom(entry)));
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const message = problem === null ? undefined : (words.errors[problem.code] ?? words.errors["failed"]);
  const shown = (name: DrugFormField): string | undefined => (problem?.field === name ? message : undefined);
  const hintOf = (name: DrugFormField): string => (name === "brandName" ? words.brandHint : name === "barcode" ? words.barcodeHint : words.optionalHint);

  async function submit(): Promise<void> {
    if (busy) return;
    const parsed = parseDrugForm(values);
    if (!parsed.ok) { setProblem({ code: parsed.code, field: parsed.field }); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem({ code: "forbidden", field: undefined }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      if (entry === null) {
        await createDrugEntry(storage, scope, parsed.value);
        onSaved("added");
      } else {
        const result = await updateDrugEntry(storage, scope, entry.id, { ...parsed.value, expectedVersion: entry.rowVersion });
        onSaved(result.changed ? "updated" : "unchanged");
      }
    } catch (error) {
      setProblem(drugErrorOf(error)); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{entry === null ? words.open : words.edit}</CardText>
      <CardText role="bodySmall" muted>{words.manualNote}</CardText>
      {DRUG_FORM_FIELDS.map((name) => (
        <TextField key={name} label={labels[name]} value={values[name]} onChangeText={(text) => setValues((v) => ({ ...v, [name]: text }))}
          disabled={busy} maxLength={DRUG_FORM_MAX[name]} hint={hintOf(name)} error={shown(name)} {...(name === "barcode" ? { contentLanguage: "en" as const } : {})} />
      ))}
      {problem !== null && problem.field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={entry === null ? words.save : words.saveChanges} onPress={() => { void submit(); }} loading={busy} fullWidth />
      <Button label={words.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}
SIS_4_7_5_FILE_5_EOF
mkdir -p "$(dirname apps/mobile/src/ProductCatalogSection.tsx)"
cat > apps/mobile/src/ProductCatalogSection.tsx <<'SIS_4_7_5_FILE_6_EOF'
// Task 4.7.5. The link between ONE product and the medicine catalog, inside the product's edit form (a new product is saved first).
// Linking only sets which catalog entry the product points to: nothing is copied into the product, and stock, prices and units are untouched.
// The core checks the permission (`products.manage`), the stale-copy rule and that the entry is active, and saves in one transaction.
// The picker offers only ACTIVE entries. Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  getProductCatalogLink, linkProductToCatalogEntry, searchDrugCatalog, unlinkProductFromCatalogEntry,
  type DrugPage, type DrugSummary, type ProductCatalogLink,
} from "@sis/core";
import type { Storage } from "@sis/db";
import { drugOptionLabel, drugSourceLabel, errorCodeOf, layout, productCatalogWords } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  readonly productId: string;
  /** The product changed (its version moved): the form reads it again so its next save quotes the new version. */
  readonly onChanged: () => void;
}

type Load =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly link: ProductCatalogLink };

type Scope = { pharmacyId: string; userId: string };

const STEP = 20;
const WAIT_MS = 300; // search after the typing pauses

export function ProductCatalogSection({ storage, productId, onChanged }: Props) {
  const { language } = useLanguage();
  const words = productCatalogWords(language);
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [picking, setPicking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) { if (active) setLoad({ name: "failed" }); return; }
        const link = await getProductCatalogLink(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, productId);
        if (active) setLoad({ name: "ready", link });
      } catch {
        if (active) setLoad({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, productId, attempt]);

  /** `work` returns whether something changed. */
  async function run(success: string, work: (scope: Scope, link: ProductCatalogLink) => Promise<boolean>): Promise<void> {
    if (busy || load.name !== "ready") return;
    const link = load.link;
    setProblem(null);
    setDone(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const changed = await work({ pharmacyId: check.session.pharmacyId, userId: check.session.userId }, link);
      setDone(changed ? success : words.unchanged);
      setPicking(false);
      setAttempt((n) => n + 1);
      if (changed) onChanged();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed"); // fixed words only
    } finally {
      setBusy(false);
    }
  }

  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);
  const entry = load.name === "ready" ? load.link.entry : null;

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall" muted>{words.note}</CardText>
      {load.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {load.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.loadFailed }} />
          <Button label={words.retry} variant="secondary" onPress={() => { setLoad({ name: "loading" }); setAttempt((n) => n + 1); }} fullWidth />
        </>
      ) : null}
      {load.name === "ready" && !load.link.linked ? <CardText role="bodySmall">{words.notLinked}</CardText> : null}
      {load.name === "ready" && load.link.linked ? (
        <Card elevation="none">
          <CardText role="bodySmall" muted>{words.linkedTo}</CardText>
          {entry === null ? <CardText>{words.entryMissing}</CardText> : (
            <>
              <CardText role="label">{entry.brandName}</CardText>
              <CardText role="bodySmall" muted>{drugSourceLabel(language, entry.source)}</CardText>
              {entry.status === "inactive" ? <CardText role="bodySmall">{words.entryInactive}</CardText> : null}
            </>
          )}
        </Card>
      ) : null}
      {done !== null ? <NoticeCard notice={{ status: "success", text: done }} /> : null}
      {message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {load.name === "ready" && !picking ? (
        <>
          <Button label={load.link.linked ? words.change : words.link} variant="secondary" disabled={busy} onPress={() => { setDone(null); setProblem(null); setPicking(true); }} fullWidth />
          {load.link.linked ? (
            <Button label={words.unlink} variant="secondary" loading={busy}
              onPress={() => { void run(words.unlinked, async (scope, link) => (await unlinkProductFromCatalogEntry(storage, scope, productId, link.productVersion)).changed); }} fullWidth />
          ) : null}
        </>
      ) : null}
      {load.name === "ready" && picking ? (
        <CatalogPicker storage={storage} busy={busy} currentEntryId={load.link.catalogEntryId} onCancel={() => setPicking(false)}
          onPick={(picked) => { void run(words.linked, async (scope, link) => (await linkProductToCatalogEntry(storage, scope, productId, picked.id, link.productVersion)).changed); }} />
      ) : null}
    </View>
  );
}

type PickState =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly page: DrugPage; readonly query: string };

/** Search of ACTIVE catalog entries. Tapping one asks the section to link the product to it. */
function CatalogPicker({ storage, busy, currentEntryId, onPick, onCancel }: {
  readonly storage: Storage;
  readonly busy: boolean;
  readonly currentEntryId: string | null;
  readonly onPick: (entry: DrugSummary) => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const words = productCatalogWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [state, setState] = useState<PickState>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: PickState) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchDrugCatalog(storage, { pharmacyId, userId }, { query, status: "active", limit }) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit]);

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.pickTitle}</CardText>
      <TextField label={words.search} value={query} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} disabled={busy} />
      {state.name === "loading" ? <CardText role="bodySmall">{words.pickLoading}</CardText> : null}
      {state.name === "failed" ? <NoticeCard notice={{ status: "danger", text: words.pickFailed }} /> : null}
      {state.name === "ready" && state.page.total === 0 ? <CardText role="bodySmall">{state.query.trim() === "" ? words.pickEmpty : words.pickNoMatch}</CardText> : null}
      {state.name === "ready" ? state.page.items.filter((item) => item.id !== currentEntryId).map((item) => (
        <Card key={item.id} elevation="none" onPress={busy ? undefined : () => onPick(item)} accessibilityLabel={drugOptionLabel(item)}>
          <CardText role="label">{drugOptionLabel(item)}</CardText>
          <CardText role="bodySmall" muted>{drugSourceLabel(language, item.source)}</CardText>
        </Card>
      )) : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.pickMore} variant="secondary" disabled={busy} onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
      <Button label={words.cancel} variant="ghost" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}
SIS_4_7_5_FILE_6_EOF

echo "== patching existing files"
PATCH_JSON="${TMPDIR:-/tmp}/sis-patches-4.7.5.json"
PATCH_JS="${TMPDIR:-/tmp}/sis-patch-4.7.5.mjs"
cat > "$PATCH_JSON" <<'SIS_4_7_5_JSON_EOF'
[
 {
  "file": "packages/ui/src/index.ts",
  "append": "export * from \"./drug-catalog.ts\";\nexport * from \"./drug-catalog-form.ts\";\n",
  "marker": "./drug-catalog.ts"
 },
 {
  "file": "packages/ui/src/navigation.ts",
  "pairs": [
   [
    "  Object.freeze({ id: \"products\", label: \"المنتجات\" }),\n",
    "  Object.freeze({ id: \"products\", label: \"المنتجات\" }),\n  Object.freeze({ id: \"drugs\", label: \"دليل الأدوية\" }),\n"
   ]
  ]
 },
 {
  "file": "packages/ui/src/i18n.ts",
  "pairs": [
   [
    "const [home, products, previews, settings] = NAV_ITEMS;",
    "const [home, products, drugs, previews, settings] = NAV_ITEMS;"
   ],
   [
    "  \"nav.products\": products.label,\n",
    "  \"nav.products\": products.label,\n  \"nav.drugs\": drugs.label,\n"
   ],
   [
    "  \"nav.products\": \"Products\",\n",
    "  \"nav.products\": \"Products\",\n  \"nav.drugs\": \"Drug catalog\",\n"
   ]
  ]
 },
 {
  "file": "apps/mobile/src/ProductForm.tsx",
  "pairs": [
   [
    "import { ProductUnitsSection } from \"./ProductUnitsSection\";\n",
    "import { ProductCatalogSection } from \"./ProductCatalogSection\";\nimport { ProductUnitsSection } from \"./ProductUnitsSection\";\n"
   ],
   [
    "  readonly onSaved: () => void;\n  readonly onCancel: () => void;\n}",
    "  readonly onSaved: () => void;\n  /** The product changed without this form saving it (task 4.7.5: its catalog link): the screen reads it again so the next save quotes the new version. */\n  readonly onProductChanged: () => void;\n  readonly onCancel: () => void;\n}"
   ],
   [
    "export function ProductForm({ storage, product, categories, costVisible, onSaved, onCancel }: Props) {",
    "export function ProductForm({ storage, product, categories, costVisible, onSaved, onProductChanged, onCancel }: Props) {"
   ],
   [
    "      {product !== null ? <ProductUnitsSection key={product.id} storage={storage} productId={product.id} /> : null}\n",
    "      {product !== null ? <ProductUnitsSection key={product.id} storage={storage} productId={product.id} /> : null}\n      {product !== null ? <ProductCatalogSection key={`catalog-${product.id}`} storage={storage} productId={product.id} onChanged={onProductChanged} /> : null}\n"
   ]
  ]
 },
 {
  "file": "apps/mobile/src/ProductsScreen.tsx",
  "pairs": [
   [
    "  function finished(): void {",
    "  /** The open product changed without the form saving it (its catalog link). Reads it again and keeps the form, with what was typed, open. */\n  async function refreshOpenProduct(): Promise<void> {\n    if (editor.name !== \"open\" || editor.product === null) return;\n    const { categories, costVisible } = editor;\n    const productId = editor.product.id;\n    try {\n      const check = await getCurrentSession(storage);\n      if (!check.ok) return;\n      const product = await getProductForEdit(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, productId);\n      setEditor({ name: \"open\", product, categories, costVisible });\n    } catch {\n      // the form stays as it is: if its copy is stale, the next save says so (conflict) and saves nothing\n    }\n  }\n\n  function finished(): void {"
   ],
   [
    "costVisible={editor.costVisible} onSaved={finished} onCancel={() => setEditor({ name: \"closed\" })} />",
    "costVisible={editor.costVisible} onSaved={finished} onProductChanged={() => { void refreshOpenProduct(); }} onCancel={() => setEditor({ name: \"closed\" })} />"
   ]
  ]
 },
 {
  "file": "apps/mobile/src/SignedInScreen.tsx",
  "pairs": [
   [
    "import { DashboardScreen } from \"./DashboardScreen\";\n",
    "import { DashboardScreen } from \"./DashboardScreen\";\nimport { DrugCatalogScreen } from \"./DrugCatalogScreen\";\n"
   ],
   [
    "      {section === \"products\" ? (\n      <ProductsScreen storage={storage} />\n      ) : null}\n",
    "      {section === \"products\" ? (\n      <ProductsScreen storage={storage} />\n      ) : null}\n      {section === \"drugs\" ? (\n      <DrugCatalogScreen storage={storage} />\n      ) : null}\n"
   ]
  ]
 },
 {
  "file": "docs/ARCHITECTURE.md",
  "marker": "## Stage 4.7.5",
  "append": "\n## Stage 4.7.5 - medicine catalog screen and product link (CODE COMPLETE; NOT RUN ON A DEVICE)\n- Screens (UI only; the core and the database of 4.7.1-4.7.4 are not changed): `apps/mobile/src/DrugCatalogScreen.tsx` (list, search, status filter active / inactive / all, details, add button), `DrugDetailView.tsx` (every field, the source, edit, deactivate / activate), `DrugForm.tsx` (add and edit by hand) and `ProductCatalogSection.tsx` (inside the edit form of an existing product: shows the link, picks an ACTIVE entry, changes or removes the link). A new section \"Drug catalog\" in the navigation (`drugs`).\n- Words, text to values and error to field: `packages/ui/src/drug-catalog.ts` and `drug-catalog-form.ts` (Arabic and English). Only the brand name is required; a blank field is saved as empty; nothing is filled in; the form never sends a source (the core sets it to \"manual\", and the screen says such an entry is not verified by an official source). An entry from another source shows its source as stored and its data is not edited by hand (only deactivate / activate).\n- Permissions: reading follows the storage policy (`drugs.view` or `products.view`); the add, edit and status buttons are drawn only for `drugs.manage`; linking needs `products.manage`. The core checks all of it again.\n- Separation: linking sets `catalog_entry_id` and `is_custom = 0` only. The product keeps its own name, price and stock. The new screens use no stock, batch or sale function (a test scans for it).\n- After a link or unlink the product version moves, so the product form reads the product again (`onProductChanged`) and keeps what was typed; a save made on a stale copy is still refused by the core (`conflict`).\n- Tests: `packages/ui/test/drug-catalog-screen.test.ts` (words in both languages, every core error code has a message, limits and source name equal the core's, the helpers, the form rules, and how the screens are wired).\n- Not done here: sorting the whole catalog by a column (the list sorts the rows it holds), the barcode camera (11.2), importing documented data (6.7), the drug profile and comparison (6.8, 6.9). NOT verified: the screens on a device or in a browser (the project typecheck of the mobile app runs in the task script).\n"
 }
]
SIS_4_7_5_JSON_EOF
cat > "$PATCH_JS" <<'SIS_4_7_5_JS_EOF'
import { readFileSync, writeFileSync } from "node:fs";
const patches = JSON.parse(readFileSync(process.argv[2], "utf8"));
let bad = 0;
for (const p of patches) {
  let text = readFileSync(p.file, "utf8");
  const before = text;
  if (p.append !== undefined) {
    if (!text.includes(p.marker)) text = text.replace(/\n*$/, "\n") + p.append;
  } else {
    for (const [oldText, newText] of p.pairs) {
      if (text.includes(newText)) continue; // already applied
      const count = text.split(oldText).length - 1;
      if (count !== 1) { console.log(`ERROR: ${p.file}: expected one match, found ${count}: ${oldText.slice(0, 50).replace(/\n/g, " ")}`); bad++; continue; }
      text = text.replace(oldText, () => newText);
    }
  }
  if (text !== before) { writeFileSync(p.file, text); console.log(`patched ${p.file}`); } else console.log(`unchanged ${p.file}`);
}
process.exit(bad === 0 ? 0 : 1);
SIS_4_7_5_JS_EOF
node "$PATCH_JS" "$PATCH_JSON"
rm -f "$PATCH_JS" "$PATCH_JSON"

LOG_DIR="${TMPDIR:-/tmp}"
NEW_LOG="$LOG_DIR/ui-drug-catalog-4.7.5.log"
ALL_LOG="$LOG_DIR/ui-all-4.7.5.log"
UI_TSC_LOG="$LOG_DIR/typecheck-ui-4.7.5.log"
APP_TSC_LOG="$LOG_DIR/typecheck-mobile-4.7.5.log"
OK_NEW="NO"; OK_ALL="NO"; OK_UI="NO"; OK_APP="NO"

echo "== 1/4 new tests (drug-catalog-screen)"
( cd packages/ui && timeout 120 node --experimental-strip-types --test test/drug-catalog-screen.test.ts > "$NEW_LOG" 2>&1 ) && NEW_EXIT=0 || NEW_EXIT=$?
echo "exit: $NEW_EXIT"; grep -E "^# (tests|pass|fail) " "$NEW_LOG" | tail -n 3 || true
[ "$NEW_EXIT" -eq 0 ] && OK_NEW="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$NEW_LOG" | head -n 10 || true; echo "(details: $NEW_LOG)"; }

echo "== 2/4 all @sis/ui tests"
( cd packages/ui && timeout 250 node --experimental-strip-types --test test/*.test.ts > "$ALL_LOG" 2>&1 ) && ALL_EXIT=0 || ALL_EXIT=$?
echo "exit: $ALL_EXIT"; grep -E "^# (tests|pass|fail) " "$ALL_LOG" | tail -n 3 || true
[ "$ALL_EXIT" -eq 0 ] && OK_ALL="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$ALL_LOG" | head -n 10 || true; echo "(details: $ALL_LOG)"; }

echo "== 3/4 typecheck @sis/ui"
if [ -d node_modules ]; then
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$UI_TSC_LOG" 2>&1 ) && OK_UI="YES" || { echo "typecheck FAILED. First lines:"; head -n 15 "$UI_TSC_LOG" || true; echo "(details: $UI_TSC_LOG)"; }
  [ "$OK_UI" = "YES" ] && echo "typecheck OK"
else
  OK_UI="SKIPPED"; echo "SKIPPED: node_modules not found. Run 'pnpm install', then 'pnpm typecheck'."
fi

echo "== 4/4 typecheck @sis/mobile (the new screens)"
if [ -d node_modules ]; then
  ( timeout 280 pnpm --filter @sis/mobile typecheck > "$APP_TSC_LOG" 2>&1 ) && OK_APP="YES" || { echo "typecheck FAILED. First lines:"; head -n 20 "$APP_TSC_LOG" || true; echo "(details: $APP_TSC_LOG)"; }
  [ "$OK_APP" = "YES" ] && echo "typecheck OK"
else
  OK_APP="SKIPPED"; echo "SKIPPED: node_modules not found."
fi

echo
echo "RESULT 4.7.5: new tests=$OK_NEW | all ui tests=$OK_ALL | typecheck ui=$OK_UI | typecheck mobile=$OK_APP"
if [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_APP" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.7.5: medicine catalog screen and product link picker"'
elif [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_UI" = "SKIPPED" ]; then
  echo "Tests passed. Run: pnpm install && pnpm typecheck. If it passes, save with:"
  echo '  git add -A && git commit -m "4.7.5: medicine catalog screen and product link picker"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files) into the chat."
fi
