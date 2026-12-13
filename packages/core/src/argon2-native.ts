// Bridge between the Argon2idEngine interface (2.6.2) and the native Android module (2.6.3).
// Bytes cross the native boundary as hex strings. Pure logic, so it is tested without a device.
import type { Argon2idEngine } from "./password.ts";

export interface NativeArgon2 {
  hashHex(
    passwordHex: string,
    saltHex: string,
    memoryKiB: number,
    iterations: number,
    parallelism: number,
    hashLength: number,
  ): Promise<string>;
}

const HEX = /^(?:[0-9a-f]{2})*$/i;

export function toHex(bytes: Uint8Array): string {
  let out = "";
  for (const byte of bytes) out += (byte < 16 ? "0" : "") + byte.toString(16);
  return out;
}

export function fromHex(text: string): Uint8Array {
  if (!HEX.test(text)) throw new Error("argon2_bad_hex");
  return Uint8Array.from({ length: text.length / 2 }, (_, i) => parseInt(text.slice(2 * i, 2 * i + 2), 16));
}

const inRange = (value: number, min: number, max: number): boolean =>
  Number.isInteger(value) && value >= min && value <= max;

/** The limits of every Argon2id engine (native and web): same on both.  Messages never contain the password, salt or hash. */
export function assertArgon2Input(password: Uint8Array, salt: Uint8Array, memoryKiB: number, iterations: number, parallelism: number, hashLength: number): void {
  const ok =
    inRange(password.length, 1, 512) &&
    inRange(salt.length, 8, 64) &&
    inRange(hashLength, 16, 64) &&
    inRange(parallelism, 1, 4) &&
    inRange(iterations, 1, 10) &&
    inRange(memoryKiB, 8 * parallelism, 131072);
  if (!ok) throw new Error("argon2_bad_input");
}

export function createNativeEngine(native: NativeArgon2): Argon2idEngine {
  return {
    async hash(password, salt, params, hashLength) {
      const { memoryKiB, iterations, parallelism } = params;
      assertArgon2Input(password, salt, memoryKiB, iterations, parallelism, hashLength);
      const out = await native.hashHex(toHex(password), toHex(salt), memoryKiB, iterations, parallelism, hashLength);
      if (typeof out !== "string" || out.length !== hashLength * 2) throw new Error("argon2_bad_output");
      return fromHex(out);
    },
  };
}
