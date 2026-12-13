// What each platform can and cannot promise (task 3.16.1). Pure functions, no React Native, so mobile, web and Windows read the same rules.
// `true` means: the engine the app uses on that platform CAN provide it. It is NOT a proof that it works; proofs are the device checks
// (3.7) and the tests. The web has no SQLCipher and no device secret store, so it must never say "encrypted" about what it keeps
// (docs/SPEC.md rule 10, docs/db/DATABASE-ARCHITECTURE.md decision 4). Windows (task 3.18.1) runs the web export inside a Tauri window:
// it is its own platform. Task 3.18.4.4 connected its encrypted database and its key store, so it CAN provide both now (it is still a
// preview that no real PC has run: the limits notice stays, see `needsLimitNotice`).

/**
 * Task 3.18.5. False until a real Windows PC passed the check list (docs/windows/REAL-PC-CHECK.md) and
 * `node scripts/verify-windows-pc-report.mjs --record` wrote PASSED in docs/windows/REAL-PC-RESULT.json. That script is the only thing that
 * turns it on, and scripts/test/windows-real-pc.test.mjs fails if the flag and the record disagree. It changes ONE line of the notice
 * (the database line); the notice itself stays for Windows. Keep the line below exactly as it is: the script finds it by its text.
 */
export const WINDOWS_REAL_PC_CHECKED = false;

export const APP_PLATFORMS = Object.freeze(["android", "web", "windows"] as const);
export type AppPlatform = (typeof APP_PLATFORMS)[number];

/**
 * True when the page runs inside the Windows app (a Tauri window). Tauri puts `__TAURI_INTERNALS__` on the page before any script runs.
 * Only Windows builds are shipped, so this is the Windows app. Anything that is not an object, or throws when read, is not the Windows app.
 */
export function windowsShellOf(host: unknown): boolean {
  try {
    if (typeof host !== "object" || host === null) return false;
    return (host as Record<string, unknown>)["__TAURI_INTERNALS__"] !== undefined;
  } catch {
    return false;
  }
}

/** The platform for a `Platform.OS` value. null for anything the app does not support (it is never guessed). Only a web page can be the Windows app. */
export function platformFromOs(os: string, inWindowsShell = false): AppPlatform | null {
  if (os === "android") return "android";
  if (os === "web") return inWindowsShell ? "windows" : "web";
  return null;
}

export const CAPABILITY_NAMES = Object.freeze(["encryptedDatabase", "deviceSecretStore", "nativePasswordHashing", "hardwareBackButton"] as const);
export type CapabilityName = (typeof CAPABILITY_NAMES)[number];
export type Capabilities = Readonly<Record<CapabilityName, boolean>>;

const NONE: Capabilities = Object.freeze({ encryptedDatabase: false, deviceSecretStore: false, nativePasswordHashing: false, hardwareBackButton: false });

const CAPABILITIES: Readonly<Record<AppPlatform, Capabilities>> = Object.freeze({
  android: Object.freeze({ encryptedDatabase: true, deviceSecretStore: true, nativePasswordHashing: true, hardwareBackButton: true }),
  web: NONE,
  // Task 3.18.4.4: the SQLCipher database (3.18.2, 3.18.3) and the Credential Manager vault (3.18.4.2) are connected. The password engine is
  // WebAssembly, not a native module (3.18.4.3), and a PC has no hardware back button. `true` is "can provide", not "was proved on a PC" (3.18.5).
  windows: Object.freeze({ encryptedDatabase: true, deviceSecretStore: true, nativePasswordHashing: false, hardwareBackButton: false }),
});

/** What the platform can provide. An unknown platform (null) can provide nothing. */
export function capabilitiesOf(platform: AppPlatform | null): Capabilities {
  return platform === null ? NONE : CAPABILITIES[platform];
}

/** Which kind of Argon2id engine a platform uses (task 3.18.4.3). `native_module`: the Kotlin module (Android). `webassembly`: hash-wasm inside the page (web, and the Windows window). `none`: an unknown system. */
export type PasswordEngineKind = "native_module" | "webassembly" | "none";

/**
 * The engine rule. Windows uses the SAME WebAssembly engine as the web (docs/security/ARGON2ID-WINDOWS.md): the password is typed in the page, so
 * hashing it in Rust would not keep it out of the page. It is NOT `nativePasswordHashing`: that capability stays false for Windows.
 */
export function passwordEngineOf(platform: AppPlatform | null): PasswordEngineKind {
  if (platform === "android") return "native_module";
  if (platform === "web" || platform === "windows") return "webassembly";
  return "none";
}

/** Where the session token may live (task 3.16.3). `memory_only`: gone when the page is reloaded or closed. */
export type SessionTokenHome = "device_secret_store" | "memory_only" | "none";

/** A platform without a device secret store keeps the token in memory only; an unknown platform keeps none. */
export function sessionTokenHome(platform: AppPlatform | null): SessionTokenHome {
  if (platform === null) return "none";
  return capabilitiesOf(platform).deviceSecretStore ? "device_secret_store" : "memory_only";
}

/**
 * True when the screens must show the limits: the platform cannot keep the data or the secrets protected on the device, or (Windows) it can
 * but nothing has been checked on a real PC yet and Credential Manager has limits worth saying. The Windows notice is removed only by 3.18.5.
 */
export function needsLimitNotice(platform: AppPlatform | null): boolean {
  if (platform === "windows") return true;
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
  windowsTitle: "قيود نسخة ويندوز الأولية",
  windowsPreview: "هذه نسخة أولية لتجربة الشاشات فقط، فلا تستعملها لبيانات صيدلية حقيقية.",
  windowsDatabase: "قاعدة البيانات مشفّرة بـ SQLCipher ومفتاحها في مدير بيانات اعتماد ويندوز، لكن هذا لم يُفحص على جهاز ويندوز حقيقي بعد.",
  windowsSecretStore: "الجلسة ومفتاح التدقيق محفوظان في مدير بيانات اعتماد ويندوز، وهو لا يحميهما من برنامج آخر يعمل بحساب ويندوز نفسه ولا من مدير النظام.",
  windowsDatabaseChecked: "قاعدة البيانات مشفّرة بـ SQLCipher ومفتاحها في مدير بيانات اعتماد ويندوز، وقد فُحص هذا على جهاز ويندوز حقيقي واحد، وهذا لا يضمنه لكل جهاز.",
  windowsNoBackup: "لا توجد نسخة احتياطية لمفتاح القاعدة: إن حُذف من ويندوز وبقي ملف القاعدة فلن تُفتح البيانات.",
  windowsSession: "تبقى الجلسة بعد إغلاق التطبيق حتى تسجّل الخروج أو تنتهي مدة الخمول.",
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
  windowsTitle: "Windows preview limits",
  windowsPreview: "This is a first preview to try the screens only. Do not use it for real pharmacy data.",
  windowsDatabase: "The database uses SQLCipher encryption with its key in Windows Credential Manager, but this was not checked on a real Windows PC yet.",
  windowsSecretStore: "The session and the audit key are kept in Windows Credential Manager, which does not protect them from another program run by the same Windows user or from an administrator.",
  windowsDatabaseChecked: "The database uses SQLCipher encryption with its key in Windows Credential Manager. This was checked on one real Windows PC; it is not a promise for every PC.",
  windowsNoBackup: "The database key has no backup: if it is deleted from Windows while the database file stays, the data cannot be opened.",
  windowsSession: "The session stays after the app is closed until you sign out or the idle time ends.",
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
  // Task 3.18.1: the Windows app is not a browser, so it has its own lines (no "browser" wording, no web-only lines).
  if (platform === "windows") return [words.windowsPreview, WINDOWS_REAL_PC_CHECKED ? words.windowsDatabaseChecked : words.windowsDatabase, words.windowsSecretStore, words.windowsNoBackup, words.windowsSession];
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
