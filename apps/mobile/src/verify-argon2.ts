import { DEFAULT_PARAMS, fromHex, hashPassword, toHex, verifyPassword } from "@sis/core";
import { getArgon2Engine, getPasswordDeps } from "./argon2";
import type { Check } from "./verify";

// Reference vector of the Argon2 project (Argon2id, t=2, m=64 MiB, p=1, "password" / "somesalt").
const REFERENCE_HEX = "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7";
const ascii = (text: string) => Uint8Array.from(text, (c) => c.charCodeAt(0));

export async function runArgon2Checks(): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (label: string, ok: boolean) => checks.push({ label, state: ok ? "pass" : "fail" });
  try {
    const out = await getArgon2Engine().hash(
      ascii("password"), ascii("somesalt"), { memoryKiB: 65536, iterations: 2, parallelism: 1 }, 32);
    add("Argon2id على الجهاز يطابق المتجه المرجعي", toHex(out) === REFERENCE_HEX && fromHex(REFERENCE_HEX).length === 32);

    const deps = getPasswordDeps();
    const secret = "\u0623\u062D\u0645\u062F-Verify-123";
    const started = Date.now();
    const stored = await hashPassword(deps, secret);
    const elapsed = Date.now() - started;
    add(`تجزئة كلمة المرور (${DEFAULT_PARAMS.memoryKiB} KiB) استغرقت ${elapsed} ms`, stored.startsWith("$argon2id$v=19$"));
    add("كلمة المرور الصحيحة مقبولة", (await verifyPassword(deps, secret, stored)).ok);
    add("كلمة المرور الخاطئة مرفوضة", !(await verifyPassword(deps, secret + "x", stored)).ok);
  } catch (error) {
    add(`خطأ Argon2id: ${error instanceof Error ? error.message : "غير معروف"}`, false);
  }
  return checks;
}
