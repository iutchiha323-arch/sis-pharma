// HMAC-SHA-256 (task 2.8.2.1, RFC 2104). Used to sign the audit log chain (tasks 2.8.2 and 2.8.3).
// Pure TypeScript on top of sha256.ts: no platform dependency, so it runs the same on Android, web and Windows.
// This file holds NO key and stores nothing. The key is passed in by the caller (its safe storage is task 2.9.1).
import { sha256Hex } from "./sha256.ts";

const BLOCK_SIZE = 64;
const HEX = /^(?:[0-9a-f]{2})*$/;
/** Same shape as the database key: 32 random bytes as 64 lowercase hex characters. */
const KEY_HEX = /^[0-9a-f]{64}$/;

export class HmacError extends Error {
  constructor(message: string) {
    super(message); // never include key material
    this.name = "HmacError";
  }
}

export function hexToBytes(hex: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !HEX.test(hex)) {
    throw new HmacError("expected lowercase hex with an even length");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** HMAC-SHA-256 of `message` under `key`, as 64 lowercase hex characters. Any key length is accepted (RFC 2104). */
export function hmacSha256Hex(key: Uint8Array, message: Uint8Array): string {
  const k = key.length > BLOCK_SIZE ? hexToBytes(sha256Hex(key)) : key;
  const inner = new Uint8Array(BLOCK_SIZE + message.length);
  const outer = new Uint8Array(BLOCK_SIZE + 32);
  for (let i = 0; i < BLOCK_SIZE; i++) {
    const byte = k[i] ?? 0;
    inner[i] = byte ^ 0x36;
    outer[i] = byte ^ 0x5c;
  }
  inner.set(message, BLOCK_SIZE);
  outer.set(hexToBytes(sha256Hex(inner)), BLOCK_SIZE);
  return sha256Hex(outer);
}

/**
 * A signing function for text, bound to one key. `keyHex` must be 64 lowercase hex characters and not all zeros.
 * The text is signed as UTF-8. The returned function never exposes the key.
 */
export function createHmacSigner(keyHex: string): (message: string) => string {
  if (typeof keyHex !== "string" || !KEY_HEX.test(keyHex) || /^0+$/.test(keyHex)) {
    throw new HmacError("the signing key must be 64 lowercase hex characters and not all zeros");
  }
  const key = hexToBytes(keyHex);
  const encoder = new TextEncoder();
  return (message) => hmacSha256Hex(key, encoder.encode(message));
}
