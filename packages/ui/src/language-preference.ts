// Remembering the language (task 3.15.4). Pure functions, no React Native. A preference, not a secret.
import { DEFAULT_LANGUAGE, type AppLanguage } from "./rtl.ts";

export const LANGUAGE_STORAGE_KEY = "sis.language";

export interface LanguageStore {
  get(name: string): Promise<string | null | undefined>;
  set(name: string, value: string): Promise<void>;
}

/** Nothing stored, a damaged value or an unreadable store give Arabic. Never throws. */
export async function loadLanguage(store: LanguageStore): Promise<AppLanguage> {
  try {
    return (await store.get(LANGUAGE_STORAGE_KEY)) === "en" ? "en" : DEFAULT_LANGUAGE;
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

/** True only if the choice was written and read back. Never throws. */
export async function saveLanguage(store: LanguageStore, language: AppLanguage): Promise<boolean> {
  try {
    await store.set(LANGUAGE_STORAGE_KEY, language);
    return (await store.get(LANGUAGE_STORAGE_KEY)) === language;
  } catch {
    return false;
  }
}

/** Words of the app shell. `switchTo` is written in the OTHER language, so its reader can find it. */
const AR = Object.freeze({
  switchTo: "English",
  restart: "أغلق التطبيق تماماً ثم افتحه لتغيير اتجاه الشاشة.",
  saveFailed: "تنبيه: تعذّر حفظ اللغة. لن تبقى بعد إعادة تشغيل التطبيق.",
  appearance: "المظهر",
  themeSaveFailed: "تحذير: تعذّر حفظ اختيارك. يعمل الآن لكنه لن يبقى بعد إعادة تشغيل التطبيق.",
  fontFailed: "تعذّر تحميل الخط العربي، يُستخدم خط النظام.",
  welcome: "أهلاً بك",
  signOut: "تسجيل الخروج",
  signOutFailed: "تعذّر تسجيل الخروج. حاول مرة أخرى.",
  checkTitle: "فحص تشفير قاعدة البيانات",
  checkDevBuild: "⚠️ نسخة تطوير: لا تُعتمد النتيجة",
  checkReleaseBuild: "نسخة إنتاج",
  checkRun: "تشغيل الفحص على هذا الجهاز",
});
const EN: Readonly<Record<keyof typeof AR, string>> = Object.freeze({
  switchTo: "العربية",
  restart: "Close the app completely and open it again to change the screen direction.",
  saveFailed: "Warning: the language could not be saved. It will not stay after a restart.",
  appearance: "Appearance",
  themeSaveFailed: "Warning: your choice could not be saved. It applies now but will not stay after a restart.",
  fontFailed: "The Arabic font could not be loaded. The system font is used.",
  welcome: "Welcome",
  signOut: "Sign out",
  signOutFailed: "Could not sign out. Try again.",
  checkTitle: "Database encryption check",
  checkDevBuild: "⚠️ Development build: do not rely on the result",
  checkReleaseBuild: "Release build",
  checkRun: "Run the check on this device",
});

export function shellWords(language: string): Readonly<Record<keyof typeof AR, string>> {
  return language === "en" ? EN : AR;
}
