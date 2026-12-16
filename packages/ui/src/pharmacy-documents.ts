// Task 5.1: bilingual words and simple form helpers. Validation remains authoritative in @sis/core.
import type { AppLanguage } from "./rtl.ts";
export interface PharmacyIdentityForm {
  name: string;
  address: string;
  phone: string;
}
export const EMPTY_PHARMACY_IDENTITY_FORM: PharmacyIdentityForm = { name: "", address: "", phone: "" };
export function pharmacyIdentityFormFrom(value: { name: string; address: string | null; phone: string | null }): PharmacyIdentityForm {
  return { name: value.name, address: value.address ?? "", phone: value.phone ?? "" };
}
export function pharmacyIdentityErrorField(code: string): keyof PharmacyIdentityForm | undefined {
  if (code === "name_invalid") return "name";
  if (code === "address_invalid") return "address";
  if (code === "phone_invalid") return "phone";
  return undefined;
}
const AR = {
  title: "هوية الصيدلية والمستندات",
  identityTitle: "هوية الصيدلية",
  pharmacyName: "اسم الصيدلية",
  address: "العنوان",
  phone: "رقم الهاتف",
  currency: "العملة المعتمدة",
  currencyLocked: "العملة لا تتغير من هذه الشاشة حتى لا تتغير دلالة المبالغ التاريخية.",
  saveIdentity: "حفظ الهوية",
  identitySaved: "تم حفظ هوية الصيدلية.",
  templatesTitle: "قوالب المستندات",
  templatePreview: "إعداد القالب",
  style: "التصميم",
  paper: "حجم الورق",
  showAddress: "إظهار العنوان",
  hideAddress: "إخفاء العنوان",
  showPhone: "إظهار الهاتف",
  hidePhone: "إخفاء الهاتف",
  footer: "عبارة أسفل المستند (اختياري)",
  saveTemplates: "حفظ القوالب",
  templatesSaved: "تم حفظ إعدادات القوالب.",
  unchanged: "لا توجد تغييرات لحفظها.",
  readOnly: "يمكنك عرض الهوية والقوالب، ولا تملك صلاحية تعديلها.",
  loading: "جارٍ تحميل الهوية والقوالب…",
  failed: "تعذّر تحميل الإعدادات.",
  retry: "إعادة المحاولة",
  styles: { classic: "كلاسيكي", modern: "حديث", compact: "مضغوط" } as Record<string, string>,
  papers: { a4: "A4", receipt_80: "إيصال حراري 80 مم" } as Record<string, string>,
  documents: {
    sale_invoice: "فاتورة البيع", purchase_invoice: "فاتورة الشراء", sale_return: "مرتجع البيع",
    purchase_return: "مرتجع الشراء", receipt: "الإيصال", cash_voucher: "سند القبض والصرف",
  } as Record<string, string>,
  errors: {
    name_invalid: "اسم الصيدلية مطلوب وبحد أقصى 120 حرفاً.",
    address_invalid: "العنوان غير صالح أو يتجاوز 200 حرف.",
    phone_invalid: "رقم الهاتف غير صالح.",
    template_invalid: "إعدادات القالب غير صالحة.",
    not_found: "بيانات الصيدلية أو الإعداد غير موجودة.",
    conflict: "تغيّرت الإعدادات منذ فتحها. أعد تحميلها قبل الحفظ.",
    forbidden: "ليست لديك صلاحية إدارة هوية الصيدلية والقوالب.",
    corrupt: "إعدادات القوالب المحفوظة غير صالحة. لم يتم استبدالها.",
    failed: "تعذّر الحفظ. لم يتم اعتماد التغييرات.",
  } as Record<string, string>,
};
const EN: typeof AR = {
  title: "Pharmacy identity and documents",
  identityTitle: "Pharmacy identity",
  pharmacyName: "Pharmacy name",
  address: "Address",
  phone: "Phone number",
  currency: "Configured currency",
  currencyLocked: "Currency cannot be changed here because that would reinterpret historical amounts.",
  saveIdentity: "Save identity",
  identitySaved: "Pharmacy identity saved.",
  templatesTitle: "Document templates",
  templatePreview: "Template settings",
  style: "Style",
  paper: "Paper size",
  showAddress: "Show address",
  hideAddress: "Hide address",
  showPhone: "Show phone",
  hidePhone: "Hide phone",
  footer: "Document footer text (optional)",
  saveTemplates: "Save templates",
  templatesSaved: "Document-template settings saved.",
  unchanged: "There are no changes to save.",
  readOnly: "You can view the identity and templates, but cannot edit them.",
  loading: "Loading identity and templates…",
  failed: "Settings could not be loaded.",
  retry: "Retry",
  styles: { classic: "Classic", modern: "Modern", compact: "Compact" },
  papers: { a4: "A4", receipt_80: "80 mm receipt" },
  documents: {
    sale_invoice: "Sales invoice", purchase_invoice: "Purchase invoice", sale_return: "Sales return",
    purchase_return: "Purchase return", receipt: "Receipt", cash_voucher: "Cash voucher",
  },
  errors: {
    name_invalid: "Enter a pharmacy name (up to 120 characters).",
    address_invalid: "The address is invalid or longer than 200 characters.",
    phone_invalid: "The phone number is invalid.",
    template_invalid: "The template settings are invalid.",
    not_found: "The pharmacy or setting was not found.",
    conflict: "The settings changed since they were opened. Reload before saving.",
    forbidden: "You do not have permission to manage pharmacy identity and templates.",
    corrupt: "The saved template settings are invalid. They were not replaced.",
    failed: "The changes could not be saved.",
  },
};
export function pharmacyDocumentsWords(language: AppLanguage) { return language === "ar" ? AR : EN; }
