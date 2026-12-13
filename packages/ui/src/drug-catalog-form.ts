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
