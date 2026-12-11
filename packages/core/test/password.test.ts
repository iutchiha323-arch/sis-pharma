import { describe, expect, it } from "vitest";
import {
  decodeHash, encodeHash, hashPassword, verifyPassword, DEFAULT_PARAMS,
  type Argon2idEngine, type PasswordDeps,
} from "../src/password.js";

// Test double only: NOT a real hash. The real engine is task 2.6.3.
const fake: Argon2idEngine = {
  async hash(password, salt, params, length) {
    let h = params.memoryKiB + params.iterations * 31 + params.parallelism * 961;
    const mix = (b: number) => { h = (Math.imul(h ^ b, 16777619) >>> 0); };
    password.forEach(mix);
    salt.forEach(mix);
    return Uint8Array.from({ length }, (_, i) => { mix(i); return h & 255; });
  },
};
let seed = 0;
const deps: PasswordDeps = { engine: fake, randomBytes: (n) => { seed++; return new Uint8Array(n).fill(seed); } };
const good = "correct horse 1";

describe("password hashing", () => {
  it("matches the reference Argon2 encoding", () => {
    // Vector from the reference implementation (password "password", salt "somesalt").
    const reference = "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
    const hex = "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7";
    const hash = Uint8Array.from(hex.match(/../g) as string[], (x) => parseInt(x, 16));
    const salt = Uint8Array.from("somesalt", (c) => c.charCodeAt(0));
    expect(encodeHash({ params: { memoryKiB: 65536, iterations: 2, parallelism: 1 }, salt, hash })).toBe(reference);
    expect(decodeHash(reference).hash).toEqual(hash);
    expect(decodeHash(reference).salt).toEqual(salt);
  });

  it("produces a value the database accepts, with a new salt each time", async () => {
    const a = await hashPassword(deps, good);
    const b = await hashPassword(deps, good);
    expect(a.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(a === b).toBe(false);
    expect(a.includes(good)).toBe(false);
  });

  it("accepts the right password and rejects a wrong one", async () => {
    const stored = await hashPassword(deps, good);
    expect(await verifyPassword(deps, good, stored)).toEqual({ ok: true, needsRehash: false });
    expect(await verifyPassword(deps, good + "x", stored)).toEqual({ ok: false, needsRehash: false });
    expect(await verifyPassword(deps, "", stored)).toEqual({ ok: false, needsRehash: false });
  });

  it("treats composed and decomposed Arabic as the same password", async () => {
    const stored = await hashPassword(deps, "\u0623\u062D\u0645\u062F12345");
    expect((await verifyPassword(deps, "\u0627\u0654\u062D\u0645\u062F12345", stored)).ok).toBe(true);
  });

  it("enforces the length and text rules", async () => {
    await expect(hashPassword(deps, "1234567")).rejects.toMatchObject({ code: "password_too_short" });
    await expect(hashPassword(deps, "x".repeat(129))).rejects.toMatchObject({ code: "password_too_long" });
    await expect(hashPassword(deps, "abcdefgh\uD800")).rejects.toMatchObject({ code: "password_invalid" });
  });

  it("refuses damaged or weakened stored values", async () => {
    const stored = await hashPassword(deps, good);
    for (const bad of ["", "plain", stored.replace("argon2id", "argon2i"), stored.replace("m=19456", "m=8"), stored.replace("t=2", "t=1")]) {
      await expect(verifyPassword(deps, good, bad)).rejects.toMatchObject({ code: "hash_invalid" });
    }
  });

  it("asks to rehash a hash made with other settings", async () => {
    const params = { ...DEFAULT_PARAMS, iterations: 3 };
    const salt = new Uint8Array(16).fill(7);
    const hash = await fake.hash(new TextEncoder().encode(good), salt, params, 32);
    expect(await verifyPassword(deps, good, encodeHash({ params, salt, hash }))).toEqual({ ok: true, needsRehash: true });
  });

  it("fails closed when the engine fails", async () => {
    const broken: PasswordDeps = { ...deps, engine: { hash: async () => new Uint8Array(32) } };
    await expect(hashPassword(broken, good)).rejects.toMatchObject({ code: "engine_failed" });
  });
});
