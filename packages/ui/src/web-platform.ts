// What each platform can and cannot promise (task 3.16.1). Pure functions, no React Native, so mobile, web and Windows read the same rules.
// `true` means: the engine the app uses on that platform CAN provide it. It is NOT a proof that it works; proofs are the device checks
// (3.7) and the tests. The web has no SQLCipher and no device secret store, so it must never say "encrypted" about what it keeps
// (docs/SPEC.md rule 10, docs/db/DATABASE-ARCHITECTURE.md decision 4). Windows is decided in 3.17 and is not listed yet.

export const APP_PLATFORMS = Object.freeze(["android", "web"] as const);
export type AppPlatform = (typeof APP_PLATFORMS)[number];

/** The platform for a `Platform.OS` value. null for anything the app does not support (it is never guessed). */
export function platformFromOs(os: string): AppPlatform | null {
  return os === "android" ? "android" : os === "web" ? "web" : null;
}

export const CAPABILITY_NAMES = Object.freeze(["encryptedDatabase", "deviceSecretStore", "nativePasswordHashing", "hardwareBackButton"] as const);
export type CapabilityName = (typeof CAPABILITY_NAMES)[number];
export type Capabilities = Readonly<Record<CapabilityName, boolean>>;

const NONE: Capabilities = Object.freeze({ encryptedDatabase: false, deviceSecretStore: false, nativePasswordHashing: false, hardwareBackButton: false });

const CAPABILITIES: Readonly<Record<AppPlatform, Capabilities>> = Object.freeze({
  android: Object.freeze({ encryptedDatabase: true, deviceSecretStore: true, nativePasswordHashing: true, hardwareBackButton: true }),
  web: NONE,
});

/** What the platform can provide. An unknown platform (null) can provide nothing. */
export function capabilitiesOf(platform: AppPlatform | null): Capabilities {
  return platform === null ? NONE : CAPABILITIES[platform];
}

/** Where the session token may live (task 3.16.3). `memory_only`: gone when the page is reloaded or closed. */
export type SessionTokenHome = "device_secret_store" | "memory_only" | "none";

/** A platform without a device secret store keeps the token in memory only; an unknown platform keeps none. */
export function sessionTokenHome(platform: AppPlatform | null): SessionTokenHome {
  if (platform === null) return "none";
  return capabilitiesOf(platform).deviceSecretStore ? "device_secret_store" : "memory_only";
}

/** True when the screens must show the limits: the platform cannot keep the data or the secrets protected on the device. */
export function needsLimitNotice(platform: AppPlatform | null): boolean {
  const c = capabilitiesOf(platform);
  return !c.encryptedDatabase || !c.deviceSecretStore;
}

const AR = Object.freeze({
  title: "قيود نسخة الويب",
  noEncryption: "لا تُشفَّر بيانات هذه النسخة داخل المتصفح.",
  noSecretStore: "لا يوجد في المتصفح مخزن آمن للمفاتيح والأسرار.",
  sessionEnds: "تنتهي الجلسة عند إغلاق الصفحة أو إعادة تحميلها، فتسجّل الدخول من جديد.",
  erasable: "قد تُفقد بيانات هذه النسخة إذا مُسحت بيانات الموقع من المتصفح، فلا تعتمد عليها وحدها.",
  oneWindow: "افتح التطبيق في نافذة واحدة فقط في كل مرة.",
  sharedBrowser: "من يستطيع فتح هذا المتصفح على هذا الجهاز قد يصل إلى البيانات المحفوظة فيه.",
  advice: "لا تستخدم هذه النسخة على جهاز لا تثق به.",
  unsupported: "هذا النظام غير مدعوم في التطبيق.",
});
const EN: Readonly<Record<keyof typeof AR, string>> = Object.freeze({
  title: "Web version limits",
  noEncryption: "The data of this version is not encrypted inside the browser.",
  noSecretStore: "The browser has no secure store for keys and secrets.",
  sessionEnds: "The session ends when the page is closed or reloaded, so you sign in again.",
  erasable: "The data of this version may be lost if the site data of the browser is cleared, so do not rely on it alone.",
  oneWindow: "Open the app in one window or tab at a time.",
  sharedBrowser: "Anyone who can open this browser on this device may reach the data saved in it.",
  advice: "Do not use this version on a device you do not trust.",
  unsupported: "This system is not supported by the app.",
});

export type WebLimitWords = Readonly<Record<keyof typeof AR, string>>;

/** The words of the limits notice. An unknown language gives Arabic, never an empty string. */
export function webLimitWords(language: string): WebLimitWords {
  return language === "en" ? EN : AR;
}

/** The lines of the notice, in the order they are shown (without the title). Only the lines that apply to the platform. */
export function webLimitLines(platform: AppPlatform | null, language: string): readonly string[] {
  const words = webLimitWords(language);
  if (platform === null) return [words.unsupported];
  const c = capabilitiesOf(platform);
  const lines: string[] = [];
  if (!c.encryptedDatabase) lines.push(words.noEncryption);
  if (!c.deviceSecretStore) lines.push(words.noSecretStore);
  if (sessionTokenHome(platform) === "memory_only") lines.push(words.sessionEnds);
  // Task 3.16.5: the web keeps its data in the browser (SQLite WASM), which the browser or the person may clear, and one page at a time may hold it.
  if (platform === "web") lines.push(words.erasable, words.oneWindow);
  if (lines.length > 0) lines.push(words.sharedBrowser, words.advice);
  return lines;
}
