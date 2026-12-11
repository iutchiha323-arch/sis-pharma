import { describe, expect, it } from "vitest";
import { createNativeEngine, fromHex, toHex, type NativeArgon2 } from "../src/argon2-native.ts";
import { hashPassword, verifyPassword, type PasswordDeps } from "../src/password.ts";

type Call = { passwordHex: string; saltHex: string; memoryKiB: number; iterations: number; parallelism: number; hashLength: number };

// Test double only: NOT a real hash. The real engine runs on the device (checked by the app's verify screen).
function fakeNative(calls: Call[] = []): NativeArgon2 {
  return {
    async hashHex(passwordHex, saltHex, memoryKiB, iterations, parallelism, hashLength) {
      calls.push({ passwordHex, saltHex, memoryKiB, iterations, parallelism, hashLength });
      let h = memoryKiB + iterations * 31 + parallelism * 961;
      const mix = (b: number) => { h = Math.imul(h ^ b, 16777619) >>> 0; };
      fromHex(passwordHex).forEach(mix);
      fromHex(saltHex).forEach(mix);
      return toHex(Uint8Array.from({ length: hashLength }, (_, i) => { mix(i); return (h & 255) || 1; }));
    },
  };
}

const bytes = (n: number, v = 1) => new Uint8Array(n).fill(v);
const params = { memoryKiB: 19456, iterations: 2, parallelism: 1 };

describe("hex helpers", () => {
  it("round-trips bytes, including zeros and 255", () => {
    const data = Uint8Array.from([0, 1, 15, 16, 127, 128, 255]);
    expect(toHex(data)).toBe("00010f107f80ff");
    expect(fromHex("00010f107f80ff")).toEqual(data);
    expect(fromHex("00010F107F80FF")).toEqual(data);
  });

  it("rejects odd length and non-hex text", () => {
    expect(() => fromHex("abc")).toThrow("argon2_bad_hex");
    expect(() => fromHex("zz")).toThrow("argon2_bad_hex");
    expect(() => fromHex("12 4")).toThrow("argon2_bad_hex");
  });
});

describe("native engine bridge", () => {
  it("sends bytes as hex in the agreed order and decodes the answer", async () => {
    const calls: Call[] = [];
    const out = await createNativeEngine(fakeNative(calls)).hash(Uint8Array.from([0x61, 0x62]), bytes(16, 0xab), params, 32);
    expect(calls).toEqual([{ passwordHex: "6162", saltHex: "ab".repeat(16), ...params, hashLength: 32 }]);
    expect(out.length).toBe(32);
  });

  it("rejects bad input before calling native code", async () => {
    const calls: Call[] = [];
    const engine = createNativeEngine(fakeNative(calls));
    await expect(engine.hash(bytes(0), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(7), params, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), params, 8)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, memoryKiB: 4 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, memoryKiB: 999999 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, iterations: 0 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    await expect(engine.hash(bytes(8), bytes(16), { ...params, parallelism: 5 }, 32)).rejects.toMatchObject({ message: "argon2_bad_input" });
    expect(calls.length).toBe(0);
  });

  it("rejects an answer of the wrong length or with non-hex text", async () => {
    const wrongLength: NativeArgon2 = { hashHex: async () => "00".repeat(31) };
    const notHex: NativeArgon2 = { hashHex: async () => "zz".repeat(32) };
    const notText = { hashHex: async () => 5 } as unknown as NativeArgon2;
    await expect(createNativeEngine(wrongLength).hash(bytes(8), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_output" });
    await expect(createNativeEngine(notHex).hash(bytes(8), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_hex" });
    await expect(createNativeEngine(notText).hash(bytes(8), bytes(16), params, 32)).rejects.toMatchObject({ message: "argon2_bad_output" });
  });
});

describe("native engine inside the password rules", () => {
  let seed = 0;
  const deps = (native: NativeArgon2): PasswordDeps => ({
    engine: createNativeEngine(native),
    randomBytes: (n) => { seed++; return bytes(n, seed); },
  });

  it("hashes and verifies end to end, with Arabic text", async () => {
    const d = deps(fakeNative());
    const stored = await hashPassword(d, "\u0623\u062D\u0645\u062F12345");
    expect(stored.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);
    expect(await verifyPassword(d, "\u0623\u062D\u0645\u062F12345", stored)).toEqual({ ok: true, needsRehash: false });
    expect((await verifyPassword(d, "\u0623\u062D\u0645\u062F12346", stored)).ok).toBe(false);
  });

  it("turns a native failure into engine_failed without leaking the password", async () => {
    const secret = "very-secret-pass-1";
    const broken: NativeArgon2 = { hashHex: async (hex) => { throw new Error(`boom ${hex}`); } };
    const error = await hashPassword(deps(broken), secret).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "engine_failed" });
    expect(String((error as Error).message).includes(secret)).toBe(false);
    expect(String((error as Error).message).includes(toHex(new TextEncoder().encode(secret)))).toBe(false);
  });
});
