// Task 4.9. The words of the customers screen and its form, Arabic and English, how the typed text becomes values, and which field
// each error belongs to. Pure. The core (customers.ts) checks everything again; this only turns text into values.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "العملاء",
  search: "ابحث بالاسم أو رقم الهاتف",
  filterActive: "الفعّالون",
  filterInactive: "المعطّلون",
  filterAll: "الكل",
  name: "اسم العميل",
  phone: "رقم الهاتف (اختياري)",
  address: "العنوان (اختياري)",
  notes: "ملاحظات (اختياري)",
  status: "الحالة",
  add: "إضافة عميل",
  edit: "تعديل العميل",
  save: "حفظ العميل",
  saveChanges: "حفظ التعديلات",
  cancel: "إلغاء",
  disable: "تعطيل العميل",
  enable: "إعادة تفعيل العميل",
  added: "تمت إضافة العميل.",
  updated: "تم حفظ التعديلات.",
  unchanged: "لا توجد تعديلات لحفظها.",
  statusChanged: "تم تغيير حالة العميل.",
  loading: "جارٍ تحميل العملاء…",
  loadFailed: "تعذّر عرض العملاء. لم يتغيّر أي شيء في بياناتك.",
  retry: "إعادة المحاولة",
  more: "عرض المزيد",
  empty: "لا يوجد عملاء بعد.",
  noResults: "لا يوجد عميل مطابق للبحث.",
  statuses: { active: "فعّال", inactive: "معطّل" } as Record<string, string>,
  errors: {
    name_invalid: "أدخل اسم العميل (حتى 120 حرفاً).",
    phone_invalid: "رقم الهاتف: أرقام فقط (يجوز + ومسافة وشرطة وقوسان)، من 3 إلى 20 رقماً.",
    address_invalid: "العنوان أطول من 200 حرف أو فيه رمز غير مقبول.",
    notes_invalid: "الملاحظات أطول من 500 حرف أو فيها رمز غير مقبول.",
    status_invalid: "حالة العميل غير صالحة.",
    not_found: "العميل غير موجود.",
    conflict: "تغيّر العميل منذ فتحته. أغلق النموذج وافتحه من جديد، ولم يُحفظ شيء.",
    forbidden: "ليست لديك صلاحية إدارة العملاء.",
    failed: "تعذّر الحفظ، ولم يتغيّر شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  title: "Customers",
  search: "Search by name or phone number",
  filterActive: "Active",
  filterInactive: "Inactive",
  filterAll: "All",
  name: "Customer name",
  phone: "Phone number (optional)",
  address: "Address (optional)",
  notes: "Notes (optional)",
  status: "Status",
  add: "Add customer",
  edit: "Edit customer",
  save: "Save customer",
  saveChanges: "Save changes",
  cancel: "Cancel",
  disable: "Deactivate customer",
  enable: "Activate customer",
  added: "The customer was added.",
  updated: "The changes were saved.",
  unchanged: "There are no changes to save.",
  statusChanged: "The customer status was changed.",
  loading: "Loading customers…",
  loadFailed: "The customers could not be shown. Nothing in your data was changed.",
  retry: "Try again",
  more: "Show more",
  empty: "No customers yet.",
  noResults: "No customer matches the search.",
  statuses: { active: "Active", inactive: "Inactive" },
  errors: {
    name_invalid: "Enter the customer name (up to 120 characters).",
    phone_invalid: "Phone number: digits only (a +, spaces, dashes and brackets are allowed), 3 to 20 digits.",
    address_invalid: "The address is longer than 200 characters or has a character that is not accepted.",
    notes_invalid: "The notes are longer than 500 characters or have a character that is not accepted.",
    status_invalid: "The customer status is not valid.",
    not_found: "The customer was not found.",
    conflict: "The customer changed since you opened it. Close the form and open it again. Nothing was saved.",
    forbidden: "You are not allowed to manage customers.",
    failed: "Could not save. Nothing was changed.",
  },
};

export type CustomerWords = typeof AR;
export type CustomerField = "name" | "phone" | "address" | "notes";

export function customerWords(language: AppLanguage): CustomerWords {
  return language === "en" ? EN : AR;
}

/** What the person typed. */
export interface CustomerFormValues { name: string; phone: string; address: string; notes: string }

export const EMPTY_CUSTOMER_FORM: CustomerFormValues = Object.freeze({ name: "", phone: "", address: "", notes: "" });

export function customerFormFrom(customer: { name: string; phone: string | null; address: string | null; notes: string | null }): CustomerFormValues {
  return { name: customer.name, phone: customer.phone ?? "", address: customer.address ?? "", notes: customer.notes ?? "" };
}

/** Same shape as CustomerChanges of @sis/core: an empty optional field means "clear it" (null). */
export function parseCustomerForm(values: CustomerFormValues): { name: string; phone: string | null; address: string | null; notes: string | null } {
  const optional = (text: string): string | null => (text.trim() === "" ? null : text);
  return { name: values.name, phone: optional(values.phone), address: optional(values.address), notes: optional(values.notes) };
}

/** The field an error is shown under; undefined: shown above the save button. */
export function customerErrorField(code: string): CustomerField | undefined {
  if (code === "name_invalid") return "name";
  if (code === "phone_invalid") return "phone";
  if (code === "address_invalid") return "address";
  if (code === "notes_invalid") return "notes";
  return undefined;
}
