import { argon2id } from "hash-wasm";
import { createWasmEngine, secureRandomBytes, type Argon2idEngine, type PasswordDeps, type RandomSource, type WasmArgon2id } from "@sis/core";

// Task 3.16.4. The web version of argon2.ts: Metro picks this file on the web, and argon2.ts on Android (unchanged).
// Task 3.18.4.3: the Windows window shows the web export, so this same file is the Windows engine too (docs/security/ARGON2ID-WINDOWS.md).
// The Argon2id engine of the web is hash-wasm (WebAssembly), reviewed in docs/security/ARGON2ID-WEB-LIBRARY.md.
// It runs on the main thread: the page may freeze for a moment while a password is checked. Random bytes come from the
// browser's crypto.getRandomValues only. Nothing here is a security claim about the web storage (see 3.16.5).
const run: WasmArgon2id = async (options) => (await argon2id({ ...options, outputType: "binary" })) as unknown as Uint8Array;

let engine: Argon2idEngine | undefined;

export function getArgon2Engine(): Argon2idEngine {
  engine ??= createWasmEngine(run);
  return engine;
}

export function getPasswordDeps(): PasswordDeps {
  return {
    engine: getArgon2Engine(),
    randomBytes: (n) => secureRandomBytes((globalThis as unknown as { crypto?: RandomSource }).crypto, n),
  };
}
