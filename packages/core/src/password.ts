// Password hashing rules (task 2.6.2). The Argon2id computation itself is injected:
// the native Android engine is task 2.6.3.

export interface Argon2idParams {
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

export interface Argon2idEngine {
  /** Raw Argon2id (version 0x13) output of `hashLength` bytes. */
  hash(password: Uint8Array, salt: Uint8Array, params: Argon2idParams, hashLength: number): Promise<Uint8Array>;
}

export interface PasswordDeps {
  engine: Argon2idEngine;
  randomBytes(length: number): Uint8Array;
}

/** OWASP minimum for Argon2id. To be measured on a real device. */
export const DEFAULT_PARAMS: Readonly<Argon2idParams> = { memoryKiB: 19456, iterations: 2, parallelism: 1 };
export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

export type PasswordErrorCode = "password_too_short" | "password_too_long" | "password_invalid" | "hash_invalid" | "engine_failed";

export class PasswordError extends Error {
  readonly code: PasswordErrorCode;
  constructor(code: PasswordErrorCode) {
    super(`password error: ${code}`); // never include the password or the hash
    this.name = "PasswordError";
    this.code = code;
  }
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

export function toBase64(bytes: Uint8Array): string {
  let out = "";
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = ((buffer << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += B64.charAt((buffer >> bits) & 63);
    }
  }
  if (bits > 0) out += B64.charAt((buffer << (6 - bits)) & 63);
  return out;
}

function fromBase64(text: string): Uint8Array {
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of text) {
    buffer = ((buffer << 6) | B64.indexOf(char)) & 0xffff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 255);
    }
  }
  const bytes = Uint8Array.from(out);
  if (toBase64(bytes) !== text) throw new PasswordError("hash_invalid");
  return bytes;
}

export interface EncodedPassword {
  params: Argon2idParams;
  salt: Uint8Array;
  hash: Uint8Array;
}

export function encodeHash({ params, salt, hash }: EncodedPassword): string {
  return `$argon2id$v=19$m=${params.memoryKiB},t=${params.iterations},p=${params.parallelism}$${toBase64(salt)}$${toBase64(hash)}`;
}

const PHC = /^\$argon2id\$v=19\$m=([1-9]\d{0,6}),t=([1-9]\d?),p=([1-9])\$([A-Za-z0-9+/]{11,86})\$([A-Za-z0-9+/]{22,86})$/;

export function decodeHash(encoded: string): EncodedPassword {
  const match = PHC.exec(encoded);
  if (!match) throw new PasswordError("hash_invalid");
  const [, m, t, p, salt, hash] = match as unknown as [string, string, string, string, string, string];
  return {
    params: { memoryKiB: Number(m), iterations: Number(t), parallelism: Number(p) },
    salt: fromBase64(salt),
    hash: fromBase64(hash),
  };
}

/** Rejects weakened (downgraded) or abusive parameters read from storage. */
function checkParams({ memoryKiB, iterations, parallelism }: Argon2idParams): void {
  const ok =
    memoryKiB >= DEFAULT_PARAMS.memoryKiB && memoryKiB <= 131072 &&
    iterations >= DEFAULT_PARAMS.iterations && iterations <= 10 &&
    parallelism >= 1 && parallelism <= 4;
  if (!ok) throw new PasswordError("hash_invalid");
}

/** NFC then UTF-8, so the same Arabic text typed on two keyboards gives the same bytes. */
function toUtf8(password: string): Uint8Array {
  const out: number[] = [];
  for (const char of password.normalize("NFC")) {
    const c = char.codePointAt(0) as number;
    if (c >= 0xd800 && c <= 0xdfff) throw new PasswordError("password_invalid");
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return Uint8Array.from(out);
}

const lengthOf = (password: string): number => [...password.normalize("NFC")].length;

async function compute(deps: PasswordDeps, password: string, salt: Uint8Array, params: Argon2idParams, length: number): Promise<Uint8Array> {
  const bytes = toUtf8(password);
  try {
    const hash = await deps.engine.hash(bytes, salt, params, length);
    if (hash.length !== length || hash.every((b) => b === 0)) throw new PasswordError("engine_failed");
    return hash;
  } catch (error) {
    if (error instanceof PasswordError) throw error;
    throw new PasswordError("engine_failed");
  } finally {
    bytes.fill(0);
  }
}

export async function hashPassword(deps: PasswordDeps, password: string): Promise<string> {
  const length = lengthOf(password);
  if (length < MIN_PASSWORD_LENGTH) throw new PasswordError("password_too_short");
  if (length > MAX_PASSWORD_LENGTH) throw new PasswordError("password_too_long");
  const salt = deps.randomBytes(SALT_BYTES);
  if (salt.length !== SALT_BYTES || salt.every((b) => b === 0)) throw new PasswordError("engine_failed");
  const params = { ...DEFAULT_PARAMS };
  const hash = await compute(deps, password, salt, params, HASH_BYTES);
  return encodeHash({ params, salt, hash });
}

export interface VerifyResult {
  ok: boolean;
  /** True after a successful check of a hash made with older settings. */
  needsRehash: boolean;
}

export async function verifyPassword(deps: PasswordDeps, password: string, encoded: string): Promise<VerifyResult> {
  const stored = decodeHash(encoded);
  checkParams(stored.params);
  const length = lengthOf(password);
  if (length === 0 || length > MAX_PASSWORD_LENGTH) return { ok: false, needsRehash: false };
  const actual = await compute(deps, password, stored.salt, stored.params, stored.hash.length);
  let diff = 0;
  for (let i = 0; i < actual.length; i++) diff |= (actual[i] as number) ^ (stored.hash[i] as number);
  const ok = diff === 0;
  const outdated =
    stored.params.memoryKiB !== DEFAULT_PARAMS.memoryKiB ||
    stored.params.iterations !== DEFAULT_PARAMS.iterations ||
    stored.params.parallelism !== DEFAULT_PARAMS.parallelism ||
    stored.salt.length !== SALT_BYTES ||
    stored.hash.length !== HASH_BYTES;
  return { ok, needsRehash: ok && outdated };
}
