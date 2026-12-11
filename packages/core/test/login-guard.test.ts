import { describe, expect, it } from "vitest";
import { createLoginGuard, DEFAULT_LOGIN_POLICY, type LoginAttempt } from "../src/login-guard.ts";
import type { LoginRecord } from "../src/login.ts";
import { hashPassword, type Argon2idEngine } from "../src/password.ts";

const MIN = 60_000;
const LOCK = DEFAULT_LOGIN_POLICY.lockoutMs;

// Test double only: NOT a real hash.
function makeEngine() {
  const state = { calls: 0 };
  const engine: Argon2idEngine = {
    async hash(password, salt, params, length) {
      state.calls++;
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
async function setup(options: { disabled?: boolean } = {}) {
  const { engine, state } = makeEngine();
  const base = { engine, randomBytes: (n: number) => new Uint8Array(n).fill(++seed) };
  const hash = await hashPassword(base, "correct horse 1");
  const records: LoginRecord[] = [
    { id: "u1", pharmacyId: "p1", username: "Ahmed", displayName: "أحمد", status: options.disabled ? "disabled" : "active", passwordHash: hash },
    { id: "u2", pharmacyId: "p1", username: "Sara", displayName: "سارة", status: "active", passwordHash: hash },
  ];
  const clock = { t: 1_000_000 };
  const store = {
    attempts: [] as { pharmacyId: string; userId: string; username: string; succeeded: boolean; at: number }[],
    failRecord: false,
    failRead: false,
    failRecordSuccess: false,
    async findUserForLogin(name: string) { return records.find((r) => r.username.toLowerCase() === name.toLowerCase()); },
    async replacePasswordHash() {},
    async recordLoginAttempt(v: { pharmacyId: string; userId: string; username: string; succeeded: boolean }) {
      if (store.failRecord && !v.succeeded) throw new Error("db down");
      if (store.failRecordSuccess && v.succeeded) throw new Error("db down");
      store.attempts.push({ ...v, at: clock.t });
    },
    async recentLoginAttempts(pharmacyId: string, userId: string, limit: number): Promise<LoginAttempt[]> {
      if (store.failRead) throw new Error("db down");
      return store.attempts
        .filter((a) => a.pharmacyId === pharmacyId && a.userId === userId)
        .reverse().slice(0, limit)
        .map((a) => ({ succeeded: a.succeeded, at: a.at }));
    },
  };
  const guard = createLoginGuard({ ...base, store, now: () => clock.t });
  state.calls = 0;
  return { guard, store, state, clock };
}

const wrong = (username = "Ahmed") => ({ username, password: "wrong password 1" });
const right = (username = "Ahmed") => ({ username, password: "correct horse 1" });
const invalid = { ok: false, reason: "invalid_credentials" };

describe("login attempt limit", () => {
  it("allows 4 wrong passwords, rejects the 5th as usual, then locks", async () => {
    const { guard } = await setup();
    for (let i = 0; i < 5; i++) expect(await guard.login(wrong())).toEqual(invalid);
    expect(await guard.login(wrong())).toEqual({ ok: false, reason: "too_many_attempts", retryAfterMs: LOCK });
  });

  it("refuses even the correct password while locked, without testing it", async () => {
    const { guard, state, clock } = await setup();
    for (let i = 0; i < 5; i++) await guard.login(wrong());
    const before = state.calls;
    clock.t += 5 * MIN;
    expect(await guard.login(right())).toEqual({ ok: false, reason: "too_many_attempts", retryAfterMs: LOCK - 5 * MIN });
    expect(state.calls).toBe(before);
  });

  it("unlocks by itself after the lock time, and a correct login clears the count", async () => {
    const { guard, clock } = await setup();
    for (let i = 0; i < 5; i++) await guard.login(wrong());
    clock.t += LOCK;
    expect(await guard.login(right())).toMatchObject({ ok: true });
    for (let i = 0; i < 4; i++) expect(await guard.login(wrong())).toEqual(invalid); // fresh count
    expect(await guard.login(right())).toMatchObject({ ok: true });
  });

  it("locks again at once if the first guess after a lock is wrong", async () => {
    const { guard, clock } = await setup();
    for (let i = 0; i < 5; i++) await guard.login(wrong());
    clock.t += LOCK;
    expect(await guard.login(wrong())).toEqual(invalid);
    expect(await guard.login(right())).toMatchObject({ ok: false, reason: "too_many_attempts" });
  });

  it("a correct login in between resets the streak", async () => {
    const { guard } = await setup();
    for (let i = 0; i < 4; i++) await guard.login(wrong());
    expect(await guard.login(right())).toMatchObject({ ok: true });
    for (let i = 0; i < 4; i++) await guard.login(wrong());
    expect(await guard.login(right())).toMatchObject({ ok: true });
  });

  it("locks only the user who was guessed at", async () => {
    const { guard } = await setup();
    for (let i = 0; i < 5; i++) await guard.login(wrong("Ahmed"));
    expect(await guard.login(right("Ahmed"))).toMatchObject({ reason: "too_many_attempts" });
    expect(await guard.login(right("Sara"))).toMatchObject({ ok: true });
  });

  it("treats an unknown username exactly like a known one, with no hashing once locked", async () => {
    const { guard, state } = await setup();
    for (let i = 0; i < 5; i++) expect(await guard.login(wrong("nobody"))).toEqual(invalid);
    const before = state.calls;
    expect(await guard.login(wrong("NOBODY"))).toEqual({ ok: false, reason: "too_many_attempts", retryAfterMs: LOCK });
    expect(state.calls).toBe(before);
  });

  it("limits parallel guesses too: logins run one at a time", async () => {
    const { guard, state } = await setup();
    const results = await Promise.all(Array.from({ length: 12 }, () => guard.login(wrong())));
    expect(state.calls).toBe(5);
    expect(results.filter((r) => !r.ok && r.reason === "too_many_attempts").length).toBe(7);
  });

  it("does not count a correct password on a disabled account as a guess", async () => {
    const { guard, store } = await setup({ disabled: true });
    for (let i = 0; i < 8; i++) expect(await guard.login(right())).toEqual({ ok: false, reason: "account_disabled" });
    expect(store.attempts.length).toBe(0);
  });

  it("stores the real username, never the typed text", async () => {
    const { guard, store } = await setup();
    await guard.login({ username: "  aHMED ", password: "wrong password 1" });
    await guard.login({ username: "nobody", password: "wrong password 1" });
    expect(store.attempts.map((a) => [a.username, a.succeeded])).toEqual([["Ahmed", false]]);
  });

  it("never reports a lock longer than the lock time, even if the clock moved backwards", async () => {
    const { guard, clock } = await setup();
    for (let i = 0; i < 5; i++) await guard.login(wrong());
    clock.t -= 3 * 60 * MIN;
    expect(await guard.login(right())).toEqual({ ok: false, reason: "too_many_attempts", retryAfterMs: LOCK });
  });

  it("fails closed when a failure cannot be recorded or the history cannot be read", async () => {
    const a = await setup();
    a.store.failRecord = true;
    await expect(a.guard.login(wrong())).rejects.toMatchObject({ code: "login_unavailable" });
    const b = await setup();
    b.store.failRead = true;
    await expect(b.guard.login(right())).rejects.toMatchObject({ code: "login_unavailable" });
  });

  it("still logs in when the success record cannot be written", async () => {
    const { guard, store } = await setup();
    store.failRecordSuccess = true;
    expect(await guard.login(right())).toMatchObject({ ok: true });
  });

  it("rejects a nonsense policy", async () => {
    const { store } = await setup();
    const { engine } = makeEngine();
    const deps = { engine, randomBytes: (n: number) => new Uint8Array(n), store };
    expect(() => createLoginGuard({ ...deps, policy: { maxFailures: 0 } })).toThrow(RangeError);
    expect(() => createLoginGuard({ ...deps, policy: { lockoutMs: 0 } })).toThrow(RangeError);
  });
});
