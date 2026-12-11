import { requireNativeModule } from "expo";
import * as Crypto from "expo-crypto";
import { createNativeEngine, type Argon2idEngine, type NativeArgon2, type PasswordDeps } from "@sis/core";

// The only Argon2id engine on Android: the local Expo module in modules/sis-argon2.
// Loaded on first use, so importing this file never crashes on platforms without the module.
let engine: Argon2idEngine | undefined;

export function getArgon2Engine(): Argon2idEngine {
  engine ??= createNativeEngine(requireNativeModule<NativeArgon2>("SisArgon2"));
  return engine;
}

export function getPasswordDeps(): PasswordDeps {
  return { engine: getArgon2Engine(), randomBytes: (n) => Crypto.getRandomBytes(n) };
}
