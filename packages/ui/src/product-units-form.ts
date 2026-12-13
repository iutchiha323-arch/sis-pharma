// Task 4.6. The words of the units and barcodes section of the product form, Arabic and English, how the typed text becomes numbers,
// and which field each error belongs to. Pure. The core (product-units.ts) checks everything again; this only turns text into values.
import type { AppLanguage } from "./rtl.ts";
import { parseWholeNumber } from "./product-form.ts";

const AR = {
  title: "الوحدات والباركود",
  loading: "جارٍ تحميل الوحدات والباركود…",
  loadFailed: "تعذّر عرض الوحدات والباركود. لم يتغيّر أي شيء في بياناتك.",
  baseLine: "الوحدة الأساسية",
  unitsTitle: "الوحدات الأكبر",
  unitsEmpty: "لا توجد وحدات أكبر لهذا المنتج.",
  unitsHint: "الوحدة الأكبر عبوة تضم عدة وحدات أساسية، مثل كرتونة فيها 12 علبة.",
  unitName: "اسم الوحدة",
  unitFactor: "عدد الوحدات الأساسية فيها",
  unitFactorHint: "عدد صحيح من 2 فأكثر.",
  unitPrice: "سعر بيع الوحدة",
  moneyHint: "عدد صحيح بأصغر وحدة من عملة الصيدلية.",
  addUnit: "إضافة وحدة",
  saveUnit: "حفظ الوحدة",
  editUnit: "تعديل الوحدة",
  disableUnit: "تعطيل الوحدة",
  enableUnit: "إعادة تفعيل الوحدة",
  unitDisablesBarcodes: "تعطيل الوحدة يعطّل باركوداتها أيضاً.",
  barcodesTitle: "الباركود",
  barcodesEmpty: "لا يوجد باركود لهذا المنتج.",
  barcode: "الباركود",
  barcodeHint: "اكتبه أو امسحه بالماسح. يُحفظ دون مسافات وبأحرف كبيرة.",
  barcodeOf: "يخص",
  addBarcode: "إضافة باركود",
  saveBarcode: "حفظ الباركود",
  disableBarcode: "تعطيل الباركود",
  enableBarcode: "إعادة تفعيل الباركود",
  cancel: "إلغاء",
  retry: "إعادة المحاولة",
  unitAdded: "تمت إضافة الوحدة.",
  unitUpdated: "تم حفظ الوحدة.",
  unitUnchanged: "لا توجد تعديلات لحفظها.",
  barcodeAdded: "تمت إضافة الباركود.",
  barcodeUpdated: "تم تحديث حالة الباركود.",
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
  errors: {
    unit_name_invalid: "أدخل اسم الوحدة (حتى 30 حرفاً).",
    unit_name_taken: "هذا الاسم مستخدم لوحدة أخرى لهذا المنتج أو يساوي اسم وحدته الأساسية.",
    factor_invalid: "عدد الوحدات الأساسية عدد صحيح من 2 إلى 1000000.",
    factor_locked: "لا يمكن تغيير العدد ما دام للوحدة باركود فعّال. عطّل باركودها أولاً.",
    price_invalid: "أدخل سعر البيع كعدد صحيح.",
    status_invalid: "الحالة غير صالحة.",
    barcode_invalid: "الباركود من 3 إلى 64 خانة: أحرف إنجليزية وأرقام و . - _ / + % $ فقط.",
    barcode_checksum: "رقم الباركود غير صحيح: خانة التحقق الأخيرة لا تطابق. تأكد من الرقم أو أعد المسح.",
    barcode_taken: "هذا الباركود مستخدم لمنتج أو وحدة أخرى. عطّل القديم أولاً.",
    product_not_found: "المنتج غير موجود.",
    product_inactive: "المنتج معطّل. فعّله أولاً.",
    unit_not_found: "الوحدة غير موجودة.",
    unit_inactive: "الوحدة معطّلة. فعّلها أولاً.",
    barcode_not_found: "الباركود غير موجود.",
    conflict: "تغيّر هذا العنصر منذ فتحته. أعد فتح المنتج، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية تعديل الوحدات والباركود.",
    failed: "تعذّر الحفظ، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Units and barcodes",
  loading: "Loading units and barcodes…",
  loadFailed: "Units and barcodes could not be shown. Nothing in your data was changed.",
  baseLine: "Base unit",
  unitsTitle: "Larger units",
  unitsEmpty: "This product has no larger units.",
  unitsHint: "A larger unit is a pack of several base units, like a carton of 12 boxes.",
  unitName: "Unit name",
  unitFactor: "Base units inside it",
  unitFactorHint: "A whole number, 2 or more.",
  unitPrice: "Selling price of the unit",
  moneyHint: "A whole number in the smallest unit of the pharmacy currency.",
  addUnit: "Add unit",
  saveUnit: "Save unit",
  editUnit: "Edit unit",
  disableUnit: "Deactivate unit",
  enableUnit: "Activate unit",
  unitDisablesBarcodes: "Deactivating a unit also deactivates its barcodes.",
  barcodesTitle: "Barcodes",
  barcodesEmpty: "This product has no barcode.",
  barcode: "Barcode",
  barcodeHint: "Type it or scan it. Saved without spaces and in capital letters.",
  barcodeOf: "Belongs to",
  addBarcode: "Add barcode",
  saveBarcode: "Save barcode",
  disableBarcode: "Deactivate barcode",
  enableBarcode: "Activate barcode",
  cancel: "Cancel",
  retry: "Try again",
  unitAdded: "The unit was added.",
  unitUpdated: "The unit was saved.",
  unitUnchanged: "There are no changes to save.",
  barcodeAdded: "The barcode was added.",
  barcodeUpdated: "The barcode status was updated.",
  statuses: { active: "Active", inactive: "Inactive" },
  errors: {
    unit_name_invalid: "Enter the unit name (up to 30 characters).",
    unit_name_taken: "This name is used by another unit of this product, or equals its base unit.",
    factor_invalid: "Base units inside it: a whole number from 2 to 1000000.",
    factor_locked: "The number cannot change while the unit has an active barcode. Deactivate its barcode first.",
    price_invalid: "Enter the selling price as a whole number.",
    status_invalid: "The status is not valid.",
    barcode_invalid: "A barcode has 3 to 64 characters: English letters, digits and . - _ / + % $ only.",
    barcode_checksum: "The barcode number is not correct: its last check digit does not match. Check the number or scan again.",
    barcode_taken: "This barcode is used by another product or unit. Deactivate the old one first.",
    product_not_found: "The product was not found.",
    product_inactive: "The product is inactive. Activate it first.",
    unit_not_found: "The unit was not found.",
    unit_inactive: "The unit is inactive. Activate it first.",
    barcode_not_found: "The barcode was not found.",
    conflict: "This item changed since you opened it. Open the product again. Nothing was saved.",
    forbidden: "You are not allowed to change units and barcodes.",
    failed: "Could not save. Nothing was changed.",
  },
};

export type ProductUnitsWords = typeof AR;

export function productUnitsWords(language: AppLanguage): ProductUnitsWords {
  return language === "en" ? EN : AR;
}

/** What the person typed for a unit. A number field is text until it is parsed. */
export interface UnitFormValues { name: string; factor: string; sellingPrice: string }

export const EMPTY_UNIT_FORM: UnitFormValues = { name: "", factor: "", sellingPrice: "" };

/** The unit as the edit form receives it (same shape as ProductUnit of @sis/core). */
export interface UnitFormSource { name: string; factor: number; sellingPrice: number }

export function unitFormFrom(unit: UnitFormSource): UnitFormValues {
  return { name: unit.name, factor: String(unit.factor), sellingPrice: String(unit.sellingPrice) };
}

/** Same shape as NewProductUnit of @sis/core. */
export interface ParsedUnit { name: string; factor: number; sellingPrice: number }
export type UnitFormResult = { readonly ok: true; readonly value: ParsedUnit } | { readonly ok: false; readonly code: string };

/** Text to values. The factor and the price are required. Other checks (length, 2 or more, limits, names) are the core's. */
export function parseUnitForm(values: UnitFormValues): UnitFormResult {
  const factor = parseWholeNumber(values.factor);
  if (factor === undefined) return { ok: false, code: "factor_invalid" };
  const sellingPrice = parseWholeNumber(values.sellingPrice);
  if (sellingPrice === undefined) return { ok: false, code: "price_invalid" };
  return { ok: true, value: { name: values.name, factor, sellingPrice } };
}

export type UnitFormField = "name" | "factor" | "sellingPrice";

/** The unit field an error belongs to; undefined for errors that belong to the whole section. */
export function unitErrorField(code: string): UnitFormField | undefined {
  switch (code) {
    case "unit_name_invalid": case "unit_name_taken": return "name";
    case "factor_invalid": case "factor_locked": return "factor";
    case "price_invalid": return "sellingPrice";
    default: return undefined;
  }
}

/** True for the errors that belong to the barcode field. */
export const isBarcodeFieldError = (code: string): boolean => code === "barcode_invalid" || code === "barcode_checksum" || code === "barcode_taken";
