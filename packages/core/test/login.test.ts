import { describe, expect, it } from "vitest";
import { authenticate, type LoginDeps, type LoginRecord } from "../src/login.ts";
import { DEFAULT_PARAMS, encodeHash, hashPassword, type Argon2idEngine } from "../src/password.ts";

// Test double only: NOT a real hash.
function makeEngine() {
  const state = { calls: 0, fail: false };
  const engine: Argon2idEngine = {
    async hash(password, salt, params, length) {
      state.calls++;
      if (state.fail) throw new Error("engine down");
      let h = params.memoryKiB + params.iterations * 31;
      const mix = (b: number) => { h = Math.imul(h ^ b, 16777619) >>> 0; };
      password.forEach(mix);
      salt.forEach(mix);
      return Uint8Array.from({ length }, (_, i) => { mix(i); return (h & 255) || 1; });
    },
  };
  return { engine, state };
}

let seed = 0;
async function setup(overrides: Partial<LoginRecord> = {}, password = "correct horse 1") {
  const { engine, state } = makeEngine();
  const base = { engine, randomBytes: (n: number) => new Uint8Array(n).fill(++seed) };
  const record: LoginRecord = {
    id: "u1", pharmacyId: "p1", username: "Ahmed", displayName: "أحمد", status: "active",
    passwordHash: await hashPassword(base, password), ...overrides,
  };
  const store = {
    replaced: [] as string[][],
    failLookup: false,
    failReplace: false,
    async findUserForLogin(name: string) {
      if (store.failLookup) throw new Error("db down");
      return name.toLowerCase() === record.username.toLowerCase() ? record : undefined;
    },
    async replacePasswordHash(p: string, u: string, h: string) {
      if (store.failReplace) throw new Error("db down");
      store.replaced.push([p, u, h]);
    },
  };
  const deps: LoginDeps = { ...base, store };
  state.calls = 0;
  return { deps, store, state, record };
}

describe("login", () => {
  it("accepts the right password and returns the user without the hash", async () => {
    const { deps } = await setup();
    const result = await authenticate(deps, { username: " ahmed ", password: "correct horse 1" });
    expect(result).toEqual({
      ok: true, passwordRehashed: false,
      user: { id: "u1", pharmacyId: "p1", username: "Ahmed", displayName: "أحمد" },
    });
    expect(JSON.stringify(result).includes("argon2id")).toBe(false);
  });

  it("rejects a wrong password, an unknown user and empty input the same way", async () => {
    const { deps } = await setup();
    const fail = { ok: false, reason: "invalid_credentials" };
    expect(await authenticate(deps, { username: "Ahmed", password: "correct horse 2" })).toEqual(fail);
    expect(await authenticate(deps, { username: "nobody", password: "correct horse 1" })).toEqual(fail);
    expect(await authenticate(deps, { username: "", password: "correct horse 1" })).toEqual(fail);
    expect(await authenticate(deps, { username: "Ahmed", password: "" })).toEqual(fail);
    expect(await authenticate(deps, { username: "Ahmed", password: "correct horse 1 " })).toEqual(fail); // not trimmed
  });

  it("does the same hashing work for an unknown user as for a known one", async () => {
    const { deps, state } = await setup();
    await authenticate(deps, { username: "Ahmed", password: "wrong password 1" });
    const known = state.calls;
    state.calls = 0;
    await authenticate(deps, { username: "nobody", password: "wrong password 1" });
    expect(known).toBe(1);
    expect(state.calls).toBe(known);
  });

  it("treats composed and decomposed Arabic usernames as the same", async () => {
    const { deps } = await setup({ username: "\u0623\u062D\u0645\u062F1" });
    const result = await authenticate(deps, { username: "\u0627\u0654\u062D\u0645\u062F1", password: "correct horse 1" });
    expect(result.ok).toBe(true);
  });

  it("explains a disabled or locked account only after the right password", async () => {
    for (const [status, reason] of [["disabled", "account_disabled"], ["locked", "account_locked"]] as const) {
      const { deps, store } = await setup({ status });
      expect(await authenticate(deps, { username: "Ahmed", password: "correct horse 1" })).toEqual({ ok: false, reason });
      expect(await authenticate(deps, { username: "Ahmed", password: "wrong password 1" })).toEqual({ ok: false, reason: "invalid_credentials" });
      expect(store.replaced.length).toBe(0);
    }
  });

  it("upgrades a hash made with older settings, and still logs in if the upgrade fails", async () => {
    const { engine } = makeEngine();
    const params = { ...DEFAULT_PARAMS, iterations: 3 };
    const salt = new Uint8Array(16).fill(7);
    const old = encodeHash({ params, salt, hash: await engine.hash(new TextEncoder().encode("correct horse 1"), salt, params, 32) });

    const first = await setup({ passwordHash: old });
    const result = await authenticate(first.deps, { username: "Ahmed", password: "correct horse 1" });
    expect(result).toMatchObject({ ok: true, passwordRehashed: true });
    expect(first.store.replaced.length).toBe(1);
    expect(first.store.replaced[0]?.slice(0, 2)).toEqual(["p1", "u1"]);
    expect(first.store.replaced[0]?.[2]?.startsWith("$argon2id$v=19$m=19456,t=2,p=1$")).toBe(true);

    const second = await setup({ passwordHash: old });
    second.store.failReplace = true;
    expect(await authenticate(second.deps, { username: "Ahmed", password: "correct horse 1" })).toMatchObject({ ok: true, passwordRehashed: false });
  });

  it("reports system problems as login_unavailable, never as a wrong password", async () => {
    const a = await setup();
    a.store.failLookup = true;
    await expect(authenticate(a.deps, { username: "Ahmed", password: "correct horse 1" })).rejects.toMatchObject({ code: "login_unavailable" });
    const b = await setup();
    b.state.fail = true;
    await expect(authenticate(b.deps, { username: "Ahmed", password: "correct horse 1" })).rejects.toMatchObject({ code: "login_unavailable" });
    const c = await setup({ passwordHash: "$argon2id$damaged" });
    await expect(authenticate(c.deps, { username: "Ahmed", password: "correct horse 1" })).rejects.toMatchObject({ code: "login_unavailable" });
  });

  it("never puts the password or username in an error message", async () => {
    const { deps, state } = await setup();
    state.fail = true;
    const error = await authenticate(deps, { username: "Ahmed", password: "correct horse 1" }).catch((e: unknown) => e);
    const text = String((error as Error).message);
    expect(text.includes("correct horse 1") || text.includes("Ahmed")).toBe(false);
  });
});
