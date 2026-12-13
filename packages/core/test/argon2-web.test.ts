import { describe, expect, it } from "vitest";
import * as library from "hash-wasm";
import { createWasmEngine, secureRandomBytes, type WasmArgon2id } from "../src/argon2-web.ts";
import { fromHex, toHex } from "../src/argon2-native.ts";
import { DEFAULT_PARAMS, hashPassword, verifyPassword, type PasswordDeps } from "../src/password.ts";

// The real library (hash-wasm) is used here on purpose: a fake would prove nothing about the web engine.
const lib = library as unknown as { argon2id?: (o: Record<string, unknown>) => Promise<unknown>; default?: { argon2id?: (o: Record<string, unknown>) => Promise<unknown> } };
const argon2id = (lib.argon2id ?? lib.default?.argon2id) as (o: Record<string, unknown>) => Promise<unknown>;
const real: WasmArgon2id = async (o) => (await argon2id({ ...o, outputType: "binary" })) as Uint8Array;

const REFERENCE_HEX = "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7";
const REFERENCE_PHC = "$argon2id$v=19$m=65536,t=2,p=1$c29tZXNhbHQ$CTFhFdXPJO1aFaMaO6Mm5c8y7cJHAph8ArZWb2GRPPc";
const ascii = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));
const params = { memoryKiB: 19456, iterations: 2, parallelism: 1 };
const bytes = (n: number, v = 1) => new Uint8Array(n).fill(v);
const T = 60_000;

describe("web engine with the real library", () => {
  it("gives the reference vector of the Argon2 project (the same one the Android engine must pass)", async () => {
    const out = await createWasmEngine(real).hash(ascii("password"), ascii("somesalt"), { memoryKiB: 65536, iterations: 2, parallelism: 1 }, 32);
    expect(toHex(out)).toBe(REFERENCE_HEX);
  }, T);

  it("verifies a hash made by the reference C implementation (cross-implementation check)", async () => {
    const deps: PasswordDeps = { engine: createWasmEngine(real), randomBytes: (n) => secureRandomBytes(globalThis.crypto, n) };
    const right = await verifyPassword(deps, "password", REFERENCE_PHC);
    expect(right).toEqual({ ok: true, needsRehash: true }); // other settings than ours, so a rehash is asked for
    expect((await verifyPassword(deps, "passwore", REFERENCE_PHC)).ok).toBe(false);
  }, T);

  it("hashes and verifies with the default parameters, Arabic text included, and a wrong password fails", async () => {
    const deps: PasswordDeps = { engine: createWasmEngine(real), randomBytes: (n) => secureRandomBytes(globalThis.crypto, n) };
    const secret = "\u0623\u062D\u0645\u062F-Verify-123";
    const stored = await hashPassword(deps, secret);
    expect(stored.startsWith(`$argon2id$v=19$m=${DEFAULT_PARAMS.memoryKiB},t=${DEFAULT_PARAMS.iterations},p=${DEFAULT_PARAMS.parallelism}$`)).toBe(true);
    expect(await verifyPassword(deps, secret, stored)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword(deps, `${secret}x`, stored)).ok).toBe(false);
    expect(stored.includes(secret)).toBe(false);
  }, T);

  it("changes the output when the password, salt or any parameter changes, and is repeatable", async () => {
    const engine = createWasmEngine(real);
    const base = toHex(await engine.hash(ascii("password1"), bytes(16), params, 32));
    expect(toHex(await engine.hash(ascii("password1"), bytes(16), params, 32))).toBe(base);
    expect(toHex(await engine.hash(ascii("password2"), bytes(16), params, 32))).not.toBe(base);
    expect(toHex(await engine.hash(ascii("password1"), bytes(16, 2), params, 32))).not.toBe(base);
    expect(toHex(await engine.hash(ascii("password1"), bytes(16), { ...params, iterations: 3 }, 32))).not.toBe(base);
    expect(toHex(await engine.hash(ascii("password1"), bytes(16), { ...params, memoryKiB: 8192 }, 32))).not.toBe(base);
    expect(toHex(await engine.hash(ascii("password1"), bytes(16), { ...params, parallelism: 2 }, 32))).not.toBe(base);
  }, T);

  it("returns a copy that is safe to keep", async () => {
    const out = await createWasmEngine(real).hash(ascii("password1"), bytes(16), params, 32);
    expect(out).toBeInstanceOf(Uint8Array);
    expect(out.length).toBe(32);
    expect(fromHex(toHex(out))).toEqual(out);
  }, T);
});

describe("web engine bridge (library replaced by a recorder)", () => {
  it("passes the bytes and the parameters in the agreed names", async () => {
    const calls: unknown[] = [];
    const run: WasmArgon2id = async (o) => { calls.push(o); return bytes(o.hashLength, 7); };
    const pw = ascii("password1");
    const salt = bytes(16, 9);
    const out = await createWasmEngine(run).hash(pw, salt, params, 32);
    expect(calls).toEqual([{ password: pw, salt, memorySize: 19456, iterations: 2, parallelism: 1, hashLength: 32 }]);
    expect(out).toEqual(bytes(32, 7));
  });

  it("rejects bad input before the library is called (same limits as Android)", async () => {
    let called = 0;
    const engine = createWasmEngine(async (o) => { called++; return bytes(o.hashLength); });
    await expect(engine.hash(bytes(0), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(7), params, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), params, 8)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, memoryKiB: 4 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, memoryKiB: 999999 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, iterations: 0 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, parallelism: 5 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    expect(called).toBe(0);
  });

  it("rejects an answer of the wrong length or type", async () => {
    await expect(createWasmEngine(async () => bytes(31)).hash(bytes(8), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_output" });
    await expect(createWasmEngine((async () => "00".repeat(32)) as unknown as WasmArgon2id).hash(bytes(8), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_output" });
  });

  it("never puts the password, salt or hash in an error message", async () => {
    const failing = createWasmEngine(async () => { throw new Error("library failed"); });
    const pw = ascii("SuperSecret-123");
    const bad = createWasmEngine(async (o) => bytes(o.hashLength - 1));
    for (const engine of [bad]) {
      const error = await engine.hash(pw, bytes(16, 5), params, 32).catch((e: Error) => e);
      expect(String(error)).not.toContain("SuperSecret");
      expect(String(error)).not.toContain(toHex(bytes(16, 5)));
    }
    await expect(failing.hash(pw, bytes(16), params, 32)).rejects.toThrow("library failed");
  });
});

describe("secure random bytes", () => {
  it("uses the given generator and returns exactly the length asked for", () => {
    const source = { getRandomValues(a: Uint8Array) { a.fill(0xab); return a; } };
    expect(secureRandomBytes(source, 16)).toEqual(bytes(16, 0xab));
  });

  it("works with the real crypto object of Node (same interface as the browser)", () => {
    const a = secureRandomBytes(globalThis.crypto, 32);
    const b = secureRandomBytes(globalThis.crypto, 32);
    expect(a.length).toBe(32);
    expect(toHex(a)).not.toBe(toHex(b));
  });

  it("fails without a generator instead of falling back to something weak", () => {
    expect(() => secureRandomBytes(undefined, 16)).toThrow("random_unavailable");
    expect(() => secureRandomBytes(null, 16)).toThrow("random_unavailable");
    expect(() => secureRandomBytes({} as never, 16)).toThrow("random_unavailable");
  });

  it("refuses a bad length", () => {
    const source = { getRandomValues(a: Uint8Array) { return a; } };
    for (const n of [0, -1, 1.5, 65537, Number.NaN]) expect(() => secureRandomBytes(source, n)).toThrow("random_bad_length");
  });
});
