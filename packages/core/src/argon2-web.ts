// Bridge between the Argon2idEngine interface (2.6.2) and a WebAssembly Argon2id function (task 3.16.4, web version).
// The library itself is injected, so this file is pure and tested without a browser. The web app passes hash-wasm
// (apps/mobile/src/argon2.web.ts); the review is docs/security/ARGON2ID-WEB-LIBRARY.md.
import { assertArgon2Input } from "./argon2-native.ts";
import type { Argon2idEngine } from "./password.ts";

/** What the web engine needs from the library. `memorySize` is in KiB, as in the Argon2 reference. */
export interface WasmArgon2Options {
  password: Uint8Array;
  salt: Uint8Array;
  memorySize: number;
  iterations: number;
  parallelism: number;
  hashLength: number;
}
/** Raw Argon2id (version 0x13) output bytes. */
export type WasmArgon2id = (options: WasmArgon2Options) => Promise<Uint8Array>;

/** Same limits as the Android engine (checked before the library is called). Errors never contain the password, salt or hash. */
export function createWasmEngine(run: WasmArgon2id): Argon2idEngine {
  return {
    async hash(password, salt, params, hashLength) {
      const { memoryKiB, iterations, parallelism } = params;
      assertArgon2Input(password, salt, memoryKiB, iterations, parallelism, hashLength);
      const out = await run({ password, salt, memorySize: memoryKiB, iterations, parallelism, hashLength });
      if (!(out instanceof Uint8Array) || out.length !== hashLength) throw new Error("argon2_bad_output");
      return Uint8Array.from(out); // a copy: nothing keeps a view into the library's memory
    },
  };
}

/** The part of the browser's Crypto object that is used. */
export interface RandomSource {
  getRandomValues(array: Uint8Array): unknown;
}

/** Secure random bytes from the browser's own generator. No fallback: without it the error is thrown (never Math.random). */
export function secureRandomBytes(source: RandomSource | null | undefined, length: number): Uint8Array {
  if (!source || typeof source.getRandomValues !== "function") throw new Error("random_unavailable");
  if (!Number.isInteger(length) || length < 1 || length > 65536) throw new Error("random_bad_length");
  const out = new Uint8Array(length);
  source.getRandomValues(out);
  return out;
}
