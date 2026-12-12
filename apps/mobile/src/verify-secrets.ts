import { EncryptionError, SecretVaultError, openEncryptedDriver, secretName, vaultCheckpointStore, vaultKeyStore } from "@sis/db";
import { appVault, deviceStore } from "./secret-store";
import type { Check } from "./verify";

// Task 2.9.1.4. Device checks of the failure policy (docs/security/SECRETS-INVENTORY.md section 7), on the REAL secret store of the phone.
// Everything here uses a scratch database name that is not the app's, and removes what it wrote, so no real key, checkpoint or session
// is read, changed or deleted. The names come from secretName (task 2.9.1.2), never written by hand.
// The same cases are proved in Node (packages/db/test/secret-failure-policy.test.ts and secret-leak-scan.test.ts); this proves the
// device store behaves the same: a damaged value is refused and kept, a missing key is not replaced, and no error shows a value.

const SCRATCH = "sis-verify-policy.db";
const PHARMACY = "verify-policy-pharmacy";
const DAMAGED = "DAMAGED-VALUE-MUST-NOT-BE-SHOWN";

const KEY_NAME = secretName({ kind: "db_key", database: SCRATCH });
const CHECKPOINT_NAME = secretName({ kind: "audit_checkpoint", database: SCRATCH, pharmacyId: PHARMACY });

/** The error a promise ends with, or null if it did not fail. */
async function failure(work: Promise<unknown>): Promise<unknown> {
  try {
    await work;
    return null;
  } catch (error) {
    return error;
  }
}

const showsNothing = (error: unknown): boolean => error instanceof Error && !error.message.includes(DAMAGED) && !String(error.stack ?? "").includes(DAMAGED);

async function cleanUp(): Promise<void> {
  await deviceStore.delete(KEY_NAME).catch(() => undefined); // the vault refuses to delete a database key, on purpose: the raw store does it
  await deviceStore.delete(CHECKPOINT_NAME).catch(() => undefined);
}

export async function runSecretPolicyChecks(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (label: string, ok: boolean) => checks.push({ label, state: ok ? "pass" : "fail" });
  try {
    await cleanUp();
    const ref = { kind: "db_key", database: SCRATCH } as const;
    const keys = vaultKeyStore(appVault, ref, () => new EncryptionError("key_invalid"));
    let connected = false;
    const open = (databaseExists: boolean) => openEncryptedDriver({
      connect: async () => { connected = true; throw new Error("unexpected"); },
      databaseExists: async () => databaseExists,
      keyStore: keys,
      randomBytes: (n) => new Uint8Array(n),
    });

    // Row 2: a damaged database key is refused, the database is not opened, and the stored value is not replaced.
    await deviceStore.set(KEY_NAME, DAMAGED);
    const damagedKey = await failure(open(true));
    const damagedRead = await failure(appVault.get(ref));
    add("مفتاح قاعدة تالف: يُرفض ولا يُفتح التطبيق ولا يُستبدل ولا يظهر في الخطأ",
      damagedKey instanceof EncryptionError && damagedKey.code === "key_invalid" && showsNothing(damagedKey)
      && damagedRead instanceof SecretVaultError && damagedRead.code === "invalid_value" && showsNothing(damagedRead)
      && !connected && (await deviceStore.get(KEY_NAME)) === DAMAGED);
    await cleanUp();

    // Row 1: no key and a database exists: key_missing, nothing is opened, and no key is made.
    const missingKey = await failure(open(true));
    add("مفتاح القاعدة مفقود وقاعدة موجودة: key_missing ولا يُنشأ مفتاح جديد",
      missingKey instanceof EncryptionError && missingKey.code === "key_missing" && !connected
      && ((await deviceStore.get(KEY_NAME)) ?? null) === null);

    // Row 7: a damaged checkpoint is refused when read and is not replaced.
    await deviceStore.set(CHECKPOINT_NAME, DAMAGED);
    const checkpoints = vaultCheckpointStore(appVault, SCRATCH);
    const damagedPoint = await failure(checkpoints.get(PHARMACY));
    add("نقطة تحقق تالفة: تُرفض ولا تُستبدل ولا تظهر في الخطأ",
      damagedPoint instanceof SecretVaultError && damagedPoint.code === "invalid_value" && showsNothing(damagedPoint)
      && (await deviceStore.get(CHECKPOINT_NAME)) === DAMAGED);
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    add(`مخزن الأسرار: خطأ غير متوقع في الفحص${typeof code === "string" ? ` (${code})` : ""}`, false);
  } finally {
    await cleanUp();
  }
  return checks;
}
