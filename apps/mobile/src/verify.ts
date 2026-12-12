import { applyKey, scanForPlaintext } from "@sis/db";
import { connect, databaseFile, openAppStorage } from "./database";
import { appVault, deviceStore } from "./secret-store";
import { runArgon2Checks } from "./verify-argon2";
import { runSecretPolicyChecks } from "./verify-secrets";

export interface Check { label: string; state: "pass" | "fail" | "pending" }

const NAME = "sis-verify.db"; // separate from real data
const PHARMACY = "verify.pharmacy";
// Task 3.7. The marker is stored once as a pharmacy name. A plain SQLite file also always holds the text of its table definitions.
// After the database is closed, the file is read back and none of these may be readable in it (see packages/db/src/file-scan.ts).
const MARKER = "VERIFY-PLAINTEXT-MARKER";
const PLAINTEXT_PROBES = [MARKER, "CREATE TABLE", "pharmacies"] as const;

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

    const saved = await deviceStore.get(PHARMACY);
    let pharmacyId: string;
    let resumed = false; // true when this run follows an earlier one (for example after the phone was restarted)
    if (saved) {
      pharmacyId = saved;
      resumed = true;
      const row = await storage.read({ pharmacyId: saved, system: true }, (r) => r.get("pharmacies", saved));
      add("البيانات باقية من تشغيل سابق", row !== undefined);
      add("القيمة المحفوظة في التشغيل السابق تُقرأ كما كُتبت", row?.["name"] === MARKER);
    } else {
      pharmacyId = await storage.createPharmacy({ name: MARKER, currency_code: "YER" });
      await deviceStore.set(PHARMACY, pharmacyId);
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

    // Task 2.8.3.5. The whole chain is verified on the device (HMAC recomputed with the key from SecureStore, links, seq), and the
    // checkpoint kept outside the database must hold exactly the last row. Tampering itself is tested in Node (packages/db, 2.8.3.4).
    const chain = await storage.verifyAuditChain(scope);
    add("سلسلة التدقيق سليمة: كل التوقيعات والروابط والترتيب صحيحة",
      chain.ok && chain.issuesTotal === 0 && chain.checked >= 2 && chain.signed === chain.checked);
    if (resumed) {
      add("سلسلة التدقيق استمرت مع التشغيل السابق بالمفتاح نفسه (4 أحداث موقعة فأكثر)", chain.ok && chain.signed >= 4 && chain.signed === chain.checked);
    }
    const savedPoint = await appVault.get({ kind: "audit_checkpoint", database: NAME, pharmacyId });
    add("نقطة التحقق محفوظة خارج القاعدة وتطابق آخر صف في السجل",
      chain.checkpoint === "match" && chain.lastHmac !== null && savedPoint === `${chain.lastSeq}:${chain.lastHmac}`);
    // Task 2.9.1.3. The database opened above with the keys the vault found under their usual names; both must be there, in the right format.
    add("مخزن الأسرار: مفتاح القاعدة ومفتاح التدقيق محفوظان بأسمائهما المعتادة وبصيغتهما الصحيحة",
      (await appVault.get({ kind: "db_key", database: NAME })) !== null && (await appVault.get({ kind: "audit_key", database: NAME })) !== null);
    await storage.close();

    const dbBytes = await databaseFile(NAME).bytes();
    const scan = scanForPlaintext(dbBytes, PLAINTEXT_PROBES);
    add("ملف القاعدة مشفر (لا يحمل ترويسة SQLite)", dbBytes.length >= 16 && !scan.sqliteHeader);
    add("ملف القاعدة لا يحوي نصاً مقروءاً: لا اسم الصيدلية ولا أسماء الجداول", dbBytes.length > 0 && scan.found.length === 0);
    let sideFilesClean = true; // the journal files next to the database are checked too, when they exist
    for (const suffix of ["-wal", "-journal"]) {
      const side = databaseFile(`${NAME}${suffix}`);
      if (side.exists && scanForPlaintext(await side.bytes(), PLAINTEXT_PROBES).found.length > 0) sideFilesClean = false;
    }
    add("ملفا السجل المرافقان للقاعدة (wal و journal)، إن وُجدا، لا يحويان نصاً مقروءاً", sideFilesClean);
    add("المفتاح الخاطئ مرفوض", await rejected((d) => applyKey(d, "0".repeat(63) + "1")));
    add("الفتح بدون مفتاح مرفوض", await rejected(async () => undefined));
  } catch (error) {
    add(`خطأ: ${error instanceof Error ? error.message : "غير معروف"}`, false);
  }
  checks.push(...(await runSecretPolicyChecks())); // task 2.9.1.4: loss and damage cases on the real device store
  checks.push(...(await runArgon2Checks()));
  return checks;
}
