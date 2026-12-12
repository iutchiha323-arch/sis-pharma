// Sign-in and first-owner screens (task 3.5). Pure functions, no React Native: Node tests cover every decision here.
// The rules of the account itself (who may enter, the failed-attempt limit, the password hash) stay in @sis/core and @sis/db.
// This file only decides what the person SEES: which screen opens first, which words explain a refusal, which field is wrong.
//
// Rules:
// - A refusal never says whether a username exists (same words for a wrong name and a wrong password).
// - "Cannot check right now" (storage or engine problem) is never shown as "wrong password".
// - The limits below repeat the ones of @sis/core to give quick feedback; the core still decides (a test keeps them equal).
// - Every message says what is wrong in words. Color is never the only sign.

import type { StatusKind } from "./components.ts";

export const AUTH_LIMITS = Object.freeze({
  passwordMin: 8,
  passwordMax: 128,
  usernameMin: 3,
  usernameMax: 50,
  pharmacyNameMax: 120,
  displayNameMax: 100,
} as const);

/** Only a shortcut for typing. The owner still chooses; there is no default currency (see docs/ARCHITECTURE.md, stage 2.2). */
export const QUICK_CURRENCIES: readonly string[] = Object.freeze(["YER", "SAR", "MRU", "USD"]);

export type AuthGate = "setup" | "login" | "home";

/** Which screen opens first: no user yet means the owner setup, a living session means the app, anything else means sign-in. */
export function bootGate(input: { readonly hasAnyUser: boolean; readonly sessionValid: boolean }): AuthGate {
  if (!input.hasAnyUser) return "setup";
  return input.sessionValid ? "home" : "login";
}

export interface Notice {
  readonly status: StatusKind;
  readonly text: string;
}

// ---------------------------------------------------------------- words

export const AUTH_TEXT = Object.freeze({
  brand: "SIS PHARMA",
  tagline: "إدارة الصيدلية",
  loginTitle: "تسجيل الدخول",
  loginIntro: "أدخل اسم المستخدم وكلمة المرور للمتابعة.",
  username: "اسم المستخدم",
  password: "كلمة المرور",
  showPassword: "إظهار",
  hidePassword: "إخفاء",
  loginButton: "دخول",
  setupTitle: "إعداد الصيدلية",
  setupIntro: "هذه أول مرة يُفتح فيها التطبيق. أنشئ حساب المالك لبدء الاستخدام.",
  pharmacyName: "اسم الصيدلية",
  currency: "العملة (رمز من ثلاثة أحرف)",
  displayName: "اسمك الظاهر",
  confirmPassword: "تأكيد كلمة المرور",
  setupButton: "إنشاء حساب المالك",
  setupPasswordWarning: "لا توجد حالياً وسيلة لاسترجاع كلمة المرور. احتفظ بها في مكان آمن.",
  setupDone: "تم إنشاء حساب المالك. سجّل الدخول للمتابعة.",
  alreadySetup: "الصيدلية معدّة من قبل. سجّل الدخول بحسابك.",
  unavailable: "تعذّر التحقق الآن. لم يُرفض دخولك: حاول مرة أخرى.",
  setupUnavailable: "تعذّر إنشاء الحساب. لم يُحفظ شيء. حاول مرة أخرى.",
  openFailed: "تعذّر فتح قاعدة البيانات. لم يُحذف أو يُعدَّل أي شيء. حاول مرة أخرى.",
  retry: "إعادة المحاولة",
  loading: "جارٍ التحميل…",
} as const);

// ---------------------------------------------------------------- counting words (Arabic number agreement)

function plural(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 1) return one;
  if (n === 2) return two;
  return n >= 3 && n <= 10 ? `${n} ${few}` : `${n} ${many}`;
}

/** "بعد دقيقة واحدة", "بعد 3 دقائق", "بعد 20 ثانية". Rounds up, so the person is never told to retry too early. */
export function retryAfterText(ms: number): string {
  const seconds = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 1;
  if (seconds < 60) return `بعد ${plural(seconds, "ثانية واحدة", "ثانيتين", "ثوانٍ", "ثانية")}`;
  const minutes = Math.ceil(seconds / 60);
  return `بعد ${plural(minutes, "دقيقة واحدة", "دقيقتين", "دقائق", "دقيقة")}`;
}

// ---------------------------------------------------------------- sign-in result -> words

export type LoginOutcome =
  | { readonly reason: "invalid_credentials" | "account_disabled" | "account_locked" }
  | { readonly reason: "too_many_attempts"; readonly retryAfterMs: number };

export function loginFailureNotice(outcome: LoginOutcome): Notice {
  switch (outcome.reason) {
    case "invalid_credentials":
      return { status: "danger", text: "اسم المستخدم أو كلمة المرور غير صحيحة." };
    case "account_disabled":
      return { status: "danger", text: "هذا الحساب معطّل. راجع مالك الصيدلية." };
    case "account_locked":
      return { status: "danger", text: "هذا الحساب مقفل. راجع مالك الصيدلية." };
    case "too_many_attempts":
      return { status: "warning", text: `محاولات خاطئة كثيرة. جرّب مرة أخرى ${retryAfterText(outcome.retryAfterMs)}.` };
  }
}

export const UNAVAILABLE_NOTICE: Notice = Object.freeze({ status: "warning", text: AUTH_TEXT.unavailable });

/** Why a saved session ended. "invalid" means there was none (first open or after logout): nothing to say. */
export function sessionEndNotice(reason: string): Notice | null {
  switch (reason) {
    case "expired": return { status: "info", text: "انتهت جلستك. سجّل الدخول من جديد." };
    case "revoked": return { status: "info", text: "أُنهيت هذه الجلسة. سجّل الدخول من جديد." };
    case "user_inactive": return { status: "warning", text: "هذا الحساب لم يعد نشطاً. راجع مالك الصيدلية." };
    default: return null;
  }
}

// ---------------------------------------------------------------- field checks

/** The error code of a thrown error (OwnerSetupError, PasswordError, LoginError...), or undefined. Never the message. */
export function errorCodeOf(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === "string" ? code : undefined;
}

const nfc = (value: string): string => value.normalize("NFC");
const countOf = (value: string): number => [...nfc(value)].length;
/** Same rule as @sis/core: trim, NFC, collapse inner spaces; 1..max characters; no control characters. */
function cleanText(value: string, max: number): string | undefined {
  const clean = nfc(value).replace(/\s+/gu, " ").trim();
  const length = [...clean].length;
  return length >= 1 && length <= max && !/\p{Cc}/u.test(clean) ? clean : undefined;
}
const USERNAME = /^[\p{L}\p{M}\p{N}._-]{3,50}$/u;
const CONTROL = /[\p{Cc}\p{Cf}]/u;

export type FieldErrors<K extends string> = Partial<Record<K, string>>;

export interface LoginForm { readonly username: string; readonly password: string }

/** The password is never trimmed or changed: spaces are part of it. */
export function validateLoginForm(form: LoginForm): FieldErrors<"username" | "password"> {
  const errors: FieldErrors<"username" | "password"> = {};
  if (nfc(form.username).trim() === "") errors.username = "اكتب اسم المستخدم.";
  if (form.password === "") errors.password = "اكتب كلمة المرور.";
  return errors;
}

export interface OwnerForm {
  readonly pharmacyName: string;
  readonly currencyCode: string;
  readonly displayName: string;
  readonly username: string;
  readonly password: string;
  readonly confirmPassword: string;
}
export type OwnerField = keyof OwnerForm;

export const OWNER_FIELD_ORDER: readonly OwnerField[] = Object.freeze(
  ["pharmacyName", "currencyCode", "displayName", "username", "password", "confirmPassword"] as OwnerField[],
);

export function validateOwnerForm(form: OwnerForm): FieldErrors<OwnerField> {
  const errors: FieldErrors<OwnerField> = {};
  if (cleanText(form.pharmacyName, AUTH_LIMITS.pharmacyNameMax) === undefined) {
    errors.pharmacyName = `اكتب اسم الصيدلية (حتى ${AUTH_LIMITS.pharmacyNameMax} حرفاً).`;
  }
  if (!/^[A-Za-z]{3}$/.test(form.currencyCode.trim())) {
    errors.currencyCode = "اكتب رمز العملة من ثلاثة أحرف إنجليزية، مثل YER.";
  }
  if (cleanText(form.displayName, AUTH_LIMITS.displayNameMax) === undefined) {
    errors.displayName = `اكتب اسمك (حتى ${AUTH_LIMITS.displayNameMax} حرفاً).`;
  }
  const username = nfc(form.username).trim();
  if (!USERNAME.test(username) || CONTROL.test(username)) {
    errors.username = `اسم المستخدم من ${AUTH_LIMITS.usernameMin} إلى ${AUTH_LIMITS.usernameMax} حرفاً: حروف وأرقام ونقطة وشرطة فقط، بلا مسافات.`;
  }
  const length = countOf(form.password);
  if (length < AUTH_LIMITS.passwordMin) errors.password = `كلمة المرور أقصر من ${AUTH_LIMITS.passwordMin} أحرف.`;
  else if (length > AUTH_LIMITS.passwordMax) errors.password = `كلمة المرور أطول من ${AUTH_LIMITS.passwordMax} حرفاً.`;
  else if (errors.username === undefined && nfc(form.password).toLowerCase() === username.toLowerCase()) {
    errors.password = "كلمة المرور يجب ألا تطابق اسم المستخدم.";
  }
  if (errors.password === undefined && form.confirmPassword !== form.password) {
    errors.confirmPassword = "كلمتا المرور غير متطابقتين.";
  }
  return errors;
}

/** The first field with an error, in screen order, so the screen can move the cursor there. */
export function firstInvalid<K extends string>(errors: FieldErrors<K>, order: readonly K[]): K | undefined {
  return order.find((key) => errors[key] !== undefined);
}

/** Words for an error thrown while creating the owner. Unknown codes get the general words: never a raw message. */
export function ownerSetupFailureNotice(code: string | undefined): Notice {
  switch (code) {
    case "pharmacy_name_invalid": return { status: "danger", text: "اسم الصيدلية غير صالح." };
    case "currency_invalid": return { status: "danger", text: "رمز العملة غير صالح." };
    case "username_invalid": return { status: "danger", text: "اسم المستخدم غير صالح." };
    case "display_name_invalid": return { status: "danger", text: "الاسم الظاهر غير صالح." };
    case "password_same_as_username": return { status: "danger", text: "كلمة المرور يجب ألا تطابق اسم المستخدم." };
    case "password_too_short": return { status: "danger", text: `كلمة المرور أقصر من ${AUTH_LIMITS.passwordMin} أحرف.` };
    case "password_too_long": return { status: "danger", text: `كلمة المرور أطول من ${AUTH_LIMITS.passwordMax} حرفاً.` };
    case "password_invalid": return { status: "danger", text: "كلمة المرور تحتوي على رمز غير مقبول." };
    case "already_setup": return { status: "info", text: AUTH_TEXT.alreadySetup };
    default: return { status: "warning", text: AUTH_TEXT.setupUnavailable };
  }
}
