// Task 4.8. The words of the suppliers screen and its form, Arabic and English, how the typed text becomes values, and which field
// each error belongs to. Pure. The core (suppliers.ts) checks everything again; this only turns text into values.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "الموردون",
  search: "ابحث بالاسم أو رقم الهاتف",
  filterActive: "الفعّالون",
  filterInactive: "المعطّلون",
  filterAll: "الكل",
  name: "اسم المورد",
  phone: "رقم الهاتف (اختياري)",
  address: "العنوان (اختياري)",
  notes: "ملاحظات (اختياري)",
  status: "الحالة",
  add: "إضافة مورد",
  edit: "تعديل المورد",
  save: "حفظ المورد",
  saveChanges: "حفظ التعديلات",
  cancel: "إلغاء",
  disable: "تعطيل المورد",
  enable: "إعادة تفعيل المورد",
  added: "تمت إضافة المورد.",
  updated: "تم حفظ التعديلات.",
  unchanged: "لا توجد تعديلات لحفظها.",
  statusChanged: "تم تغيير حالة المورد.",
  loading: "جارٍ تحميل الموردين…",
  loadFailed: "تعذّر عرض الموردين. لم يتغيّر أي شيء في بياناتك.",
  retry: "إعادة المحاولة",
  more: "عرض المزيد",
  empty: "لا يوجد موردون بعد.",
  noResults: "لا يوجد مورد مطابق للبحث.",
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
  errors: {
    name_invalid: "أدخل اسم المورد (حتى 120 حرفاً).",
    name_taken: "يوجد مورد بهذا الاسم.",
    phone_invalid: "رقم الهاتف: أرقام فقط (يجوز + ومسافة وشرطة وقوسان)، من 3 إلى 20 رقماً.",
    address_invalid: "العنوان أطول من 200 حرف أو فيه رمز غير مقبول.",
    notes_invalid: "الملاحظات أطول من 500 حرف أو فيها رمز غير مقبول.",
    status_invalid: "حالة المورد غير صالحة.",
    not_found: "المورد غير موجود.",
    conflict: "تغيّر المورد منذ فتحته. أغلق النموذج وافتحه من جديد، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية إدارة الموردين.",
    failed: "تعذّر الحفظ، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Suppliers",
  search: "Search by name or phone number",
  filterActive: "Active",
  filterInactive: "Inactive",
  filterAll: "All",
  name: "Supplier name",
  phone: "Phone number (optional)",
  address: "Address (optional)",
  notes: "Notes (optional)",
  status: "Status",
  add: "Add supplier",
  edit: "Edit supplier",
  save: "Save supplier",
  saveChanges: "Save changes",
  cancel: "Cancel",
  disable: "Deactivate supplier",
  enable: "Activate supplier",
  added: "The supplier was added.",
  updated: "The changes were saved.",
  unchanged: "There are no changes to save.",
  statusChanged: "The supplier status was changed.",
  loading: "Loading suppliers…",
  loadFailed: "The suppliers could not be shown. Nothing in your data was changed.",
  retry: "Try again",
  more: "Show more",
  empty: "No suppliers yet.",
  noResults: "No supplier matches the search.",
  statuses: { active: "Active", inactive: "Inactive" },
  errors: {
    name_invalid: "Enter the supplier name (up to 120 characters).",
    name_taken: "A supplier with this name already exists.",
    phone_invalid: "Phone number: digits only (a +, spaces, dashes and brackets are allowed), 3 to 20 digits.",
    address_invalid: "The address is longer than 200 characters or has a character that is not accepted.",
    notes_invalid: "The notes are longer than 500 characters or have a character that is not accepted.",
    status_invalid: "The supplier status is not valid.",
    not_found: "The supplier was not found.",
    conflict: "The supplier changed since you opened it. Close the form and open it again. Nothing was saved.",
    forbidden: "You are not allowed to manage suppliers.",
    failed: "Could not save. Nothing was changed.",
  },
};

export type SupplierWords = typeof AR;
export type SupplierField = "name" | "phone" | "address" | "notes";

export function supplierWords(language: AppLanguage): SupplierWords {
  return language === "en" ? EN : AR;
}

/** What the person typed. */
export interface SupplierFormValues { name: string; phone: string; address: string; notes: string }

export const EMPTY_SUPPLIER_FORM: SupplierFormValues = Object.freeze({ name: "", phone: "", address: "", notes: "" });

export function supplierFormFrom(supplier: { name: string; phone: string | null; address: string | null; notes: string | null }): SupplierFormValues {
  return { name: supplier.name, phone: supplier.phone ?? "", address: supplier.address ?? "", notes: supplier.notes ?? "" };
}

/** Same shape as SupplierChanges of @sis/core: an empty optional field means "clear it" (null). */
export function parseSupplierForm(values: SupplierFormValues): { name: string; phone: string | null; address: string | null; notes: string | null } {
  const optional = (text: string): string | null => (text.trim() === "" ? null : text);
  return { name: values.name, phone: optional(values.phone), address: optional(values.address), notes: optional(values.notes) };
}

/** The field an error is shown under; undefined: shown above the save button. */
export function supplierErrorField(code: string): SupplierField | undefined {
  if (code === "name_invalid" || code === "name_taken") return "name";
  if (code === "phone_invalid") return "phone";
  if (code === "address_invalid") return "address";
  if (code === "notes_invalid") return "notes";
  return undefined;
}
