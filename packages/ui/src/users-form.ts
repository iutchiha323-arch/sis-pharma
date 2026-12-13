// Tasks 4.1.3 and 4.2. The words of the add and edit user forms, Arabic and English, and which field each error belongs to. Pure.
import type { AppLanguage } from "./rtl.ts";

const AR = {
  open: "إضافة مستخدم",
  cancel: "إلغاء",
  save: "حفظ المستخدم",
  displayName: "الاسم الكامل",
  username: "اسم الدخول",
  password: "كلمة المرور",
  confirm: "تأكيد كلمة المرور",
  role: "اختر الدور",
  added: "تمت إضافة المستخدم.",
  edit: "تعديل المستخدم",
  saveChanges: "حفظ التعديلات",
  updated: "تم حفظ التعديلات.",
  sellerCode: "رقم البائع",
  errors: {
    username_invalid: "اسم الدخول: من 3 إلى 50 حرفاً أو رقماً أو نقطة أو شرطة، دون مسافات.",
    username_taken: "اسم الدخول مستخدم من قبل.",
    display_name_invalid: "أدخل الاسم الكامل (حتى 100 حرف).",
    password_too_short: "كلمة المرور 8 أحرف على الأقل.",
    password_too_long: "كلمة المرور أطول من 128 حرفاً.",
    password_invalid: "في كلمة المرور رمز غير مقبول.",
    password_same_as_username: "كلمة المرور يجب ألا تطابق اسم الدخول.",
    password_mismatch: "كلمتا المرور غير متطابقتين.",
    role_invalid: "اختر دوراً للمستخدم.",
    forbidden: "ليست لديك صلاحية إضافة مستخدم.",
    not_found: "المستخدم غير موجود.",
    owner_locked: "حساب المالك لا يعدّله إلا صاحبه، ودوره لا يتغيّر.",
    update_forbidden: "ليست لديك صلاحية تعديل المستخدم.",
    update_failed: "تعذّر حفظ التعديلات، ولم يتغيّر شيء.",
    failed: "تعذّرت إضافة المستخدم، ولم يُحفظ شيء.",
  } as Record<string, string>,
};

const EN: typeof AR = {
  open: "Add user",
  cancel: "Cancel",
  save: "Save user",
  displayName: "Full name",
  username: "Sign-in name",
  password: "Account password",
  confirm: "Confirm password",
  role: "Choose a role",
  added: "The user was added.",
  edit: "Edit user",
  saveChanges: "Save changes",
  updated: "The changes were saved.",
  sellerCode: "Seller ID",
  errors: {
    username_invalid: "Sign-in name: 3 to 50 letters, digits, dots, dashes or underscores, no spaces.",
    username_taken: "This sign-in name is already used.",
    display_name_invalid: "Enter the full name (up to 100 characters).",
    password_too_short: "The password needs at least 8 characters.",
    password_too_long: "The password is longer than 128 characters.",
    password_invalid: "The password contains a character that is not accepted.",
    password_same_as_username: "The password must differ from the sign-in name.",
    password_mismatch: "The two passwords do not match.",
    role_invalid: "Choose a role for the user.",
    forbidden: "You are not allowed to add a user.",
    not_found: "The user was not found.",
    owner_locked: "Only the owner can edit the owner account, and its role cannot change.",
    update_forbidden: "You are not allowed to edit this user.",
    update_failed: "The changes could not be saved. Nothing was changed.",
    failed: "The user could not be added. Nothing was saved.",
  },
};

export type UserFormWords = typeof AR;
export type UserFormField = "displayName" | "username" | "password" | "confirm";

export function userFormWords(language: AppLanguage): UserFormWords {
  return language === "en" ? EN : AR;
}

/** The field an error is shown under; undefined: shown above the save button. */
export function userErrorField(code: string): UserFormField | undefined {
  if (code === "username_invalid" || code === "username_taken") return "username";
  if (code === "display_name_invalid") return "displayName";
  if (code === "password_mismatch") return "confirm";
  return code.startsWith("password_") ? "password" : undefined;
}
