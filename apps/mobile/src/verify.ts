import * as SecureStore from "expo-secure-store";
import { applyKey } from "@sis/db";
import { connect, databaseFile, openAppStorage } from "./database";
import { runArgon2Checks } from "./verify-argon2";

export interface Check { label: string; state: "pass" | "fail" | "pending" }

const NAME = "sis-verify.db"; // separate from real data
const PHARMACY = "verify.pharmacy";

async function rejected(prepare: (d: Awaited<ReturnType<typeof connect>>) => Promise<void>): Promise<boolean> {
  const d = await connect(NAME);
  try {
    await prepare(d);
    await d.all("SELECT count(*) AS c FROM sqlite_schema");
    return false;
  } catch {
    return true;
  } finally {
    await d.close();
  }
}

export async function runChecks(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (label: string, ok: boolean) => checks.push({ label, state: ok ? "pass" : "fail" });
  try {
    const storage = await openAppStorage(NAME);
    add("SQLCipher موجود وفُتحت القاعدة بالمفتاح الصحيح", true);

    const saved = await SecureStore.getItemAsync(PHARMACY);
    let pharmacyId: string;
    if (saved) {
      pharmacyId = saved;
      const row = await storage.read({ pharmacyId: saved, system: true }, (r) => r.get("pharmacies", saved));
      add("البيانات باقية من تشغيل سابق", row !== undefined);
    } else {
      pharmacyId = await storage.createPharmacy({ name: "VERIFY-PLAINTEXT-MARKER", currency_code: "YER" });
      await SecureStore.setItemAsync(PHARMACY, pharmacyId);
      checks.push({ label: "أعد تشغيل الهاتف ثم افتح التطبيق للتحقق من بقاء البيانات", state: "pending" });
    }

    // Task 2.8.2.7: two signed audit events on the device. They must carry a 64-hex HMAC and follow each other in the chain
    // (this also runs the audit triggers of migration 0004 on SQLite for Android with SQLCipher).
    const scope = { pharmacyId, system: true as const };
    const first = await storage.transaction(scope, (tx) => tx.audit({ action: "verify.audit_signature" }));
    const second = await storage.transaction(scope, (tx) => tx.audit({ action: "verify.audit_signature" }));
    const HEX64 = /^[0-9a-f]{64}$/;
    add("سجل التدقيق يُوقَّع بـ HMAC وتتصل صفوفه ببعضها",
      HEX64.test(first.hmac) && HEX64.test(second.hmac) && first.hmac !== second.hmac && second.seq === first.seq + 1);
    await storage.close();

    const header = (await databaseFile(NAME).bytes()).slice(0, 16);
    add("ملف القاعدة مشفر (لا يحمل ترويسة SQLite)",
      header.length === 16 && String.fromCharCode(...header) !== "SQLite format 3\u0000");
    add("المفتاح الخاطئ مرفوض", await rejected((d) => applyKey(d, "0".repeat(63) + "1")));
    add("الفتح بدون مفتاح مرفوض", await rejected(async () => undefined));
  } catch (error) {
    add(`خطأ: ${error instanceof Error ? error.message : "غير معروف"}`, false);
  }
  checks.push(...(await runArgon2Checks()));
  return checks;
}
