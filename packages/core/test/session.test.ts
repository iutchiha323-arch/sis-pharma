import { describe, expect, it } from "vitest";
import { createSessionService, DEFAULT_SESSION_POLICY, type SessionRecord } from "../src/session.ts";
import { sha256Hex } from "../src/sha256.ts";

const MIN = 60_000;
const IDLE = DEFAULT_SESSION_POLICY.idleMs;
const ABSOLUTE = DEFAULT_SESSION_POLICY.absoluteMs;

interface Row extends SessionRecord { tokenHash: string }

function setup() {
  const clock = { t: 10_000_000 };
  let n = 0;
  const store = {
    rows: [] as Row[],
    userStatus: "active",
    fail: false,
    touches: 0,
    check() { if (store.fail) throw new Error("db down"); },
    async createSession(v: { pharmacyId: string; userId: string; tokenHash: string; expiresAt: number }) {
      store.check();
      const id = `s${++n}`;
      store.rows.push({ id, pharmacyId: v.pharmacyId, userId: v.userId, tokenHash: v.tokenHash, expiresAt: v.expiresAt, revokedAt: null, lastActivityAt: clock.t, userStatus: "active" });
      return id;
    },
    async findSessionByTokenHash(hash: string) {
      store.check();
      const row = store.rows.find((r) => r.tokenHash === hash);
      return row ? { ...row, userStatus: store.userStatus } : undefined;
    },
    async touchSession(_p: string, id: string) {
      store.check();
      store.touches++;
      const row = store.rows.find((r) => r.id === id && r.revokedAt === null);
      if (row) row.lastActivityAt = clock.t;
    },
    async revokeSession(_p: string, id: string) {
      store.check();
      const row = store.rows.find((r) => r.id === id && r.revokedAt === null);
      if (!row) return false;
      row.revokedAt = clock.t;
      return true;
    },
    async revokeUserSessions(p: string, u: string) {
      store.check();
      const open = store.rows.filter((r) => r.pharmacyId === p && r.userId === u && r.revokedAt === null);
      open.forEach((r) => { r.revokedAt = clock.t; });
      return open.length;
    },
  };
  let seed = 0;
  const randomBytes = (len: number) => Uint8Array.from({ length: len }, (_, i) => (i * 7 + ++seed * 13) & 255);
  const sessions = createSessionService({ store, randomBytes, now: () => clock.t });
  const user = { id: "u1", pharmacyId: "p1" };
  return { sessions, store, clock, user };
}

describe("sessions", () => {
  it("starts a session whose token is 43 URL-safe characters and is never stored", async () => {
    const { sessions, store, user, clock } = setup();
    const started = await sessions.start(user);
    expect(started.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(started.expiresAt).toBe(clock.t + ABSOLUTE);
    expect(JSON.stringify(store.rows).includes(started.token)).toBe(false);
    expect(store.rows[0]?.tokenHash).toBe(sha256Hex(new TextEncoder().encode(started.token)));
  });

  it("gives every session a different token", async () => {
    const { sessions, user } = setup();
    const a = await sessions.start(user);
    const b = await sessions.start(user);
    expect(a.token === b.token).toBe(false);
  });

  it("accepts a valid token and returns who it belongs to", async () => {
    const { sessions, user } = setup();
    const { token, sessionId, expiresAt } = await sessions.start(user);
    expect(await sessions.validate(token)).toEqual({ ok: true, session: { id: sessionId, pharmacyId: "p1", userId: "u1", expiresAt } });
  });

  it("rejects unknown, malformed and empty tokens as invalid, without touching storage for bad formats", async () => {
    const { sessions, store } = setup();
    store.fail = true; // any storage call would throw
    for (const bad of ["", "abc", "x".repeat(42), "x".repeat(44), "!".repeat(43), " ".repeat(43)]) {
      expect(await sessions.validate(bad)).toEqual({ ok: false, reason: "invalid" });
    }
    store.fail = false;
    expect(await sessions.validate("A".repeat(43))).toEqual({ ok: false, reason: "invalid" });
  });

  it("ends the session after the idle time, and the end is final", async () => {
    const { sessions, clock, user, store } = setup();
    const { token } = await sessions.start(user);
    clock.t += IDLE;
    expect(await sessions.validate(token)).toEqual({ ok: false, reason: "expired" });
    expect(store.rows[0]?.revokedAt).not.toBe(null);
    clock.t -= IDLE; // even a clock moved back cannot bring it back
    expect(await sessions.validate(token)).toEqual({ ok: false, reason: "revoked" });
  });

  it("activity keeps the session alive, but never past the absolute limit", async () => {
    const { sessions, clock, user } = setup();
    const { token } = await sessions.start(user);
    for (let i = 0; i < 20; i++) {
      clock.t += 20 * MIN;
      expect(await sessions.validate(token)).toMatchObject({ ok: true });
    }
    clock.t = 10_000_000 + ABSOLUTE;
    expect(await sessions.validate(token)).toEqual({ ok: false, reason: "expired" });
  });

  it("writes activity at most once per touch interval", async () => {
    const { sessions, clock, user, store } = setup();
    const { token } = await sessions.start(user);
    clock.t += 10_000;
    await sessions.validate(token);
    await sessions.validate(token);
    expect(store.touches).toBe(0);
    clock.t += MIN;
    await sessions.validate(token);
    expect(store.touches).toBe(1);
  });

  it("logout ends the session, and is safe to repeat or use with a bad token", async () => {
    const { sessions, user } = setup();
    const { token } = await sessions.start(user);
    await sessions.end(token);
    expect(await sessions.validate(token)).toEqual({ ok: false, reason: "revoked" });
    await sessions.end(token);
    await sessions.end("A".repeat(43));
    await sessions.end("not a token");
  });

  it("ends the session of a user who was disabled", async () => {
    const { sessions, user, store } = setup();
    const { token } = await sessions.start(user);
    store.userStatus = "disabled";
    expect(await sessions.validate(token)).toEqual({ ok: false, reason: "user_inactive" });
    store.userStatus = "active";
    expect(await sessions.validate(token)).toEqual({ ok: false, reason: "revoked" });
  });

  it("ends all sessions of one user and no one else's", async () => {
    const { sessions, user } = setup();
    const a = await sessions.start(user);
    const b = await sessions.start(user);
    const other = await sessions.start({ id: "u2", pharmacyId: "p1" });
    expect(await sessions.endAllForUser("p1", "u1")).toBe(2);
    expect(await sessions.validate(a.token)).toMatchObject({ ok: false });
    expect(await sessions.validate(b.token)).toMatchObject({ ok: false });
    expect(await sessions.validate(other.token)).toMatchObject({ ok: true });
  });

  it("reports storage problems as session_unavailable, never as an invalid session", async () => {
    const { sessions, store, user } = setup();
    const { token } = await sessions.start(user);
    store.fail = true;
    await expect(sessions.validate(token)).rejects.toMatchObject({ code: "session_unavailable" });
    await expect(sessions.start(user)).rejects.toMatchObject({ code: "session_unavailable" });
    await expect(sessions.end(token)).rejects.toMatchObject({ code: "session_unavailable" });
    await expect(sessions.endAllForUser("p1", "u1")).rejects.toMatchObject({ code: "session_unavailable" });
  });

  it("rejects a random source of the wrong size and a nonsense policy", async () => {
    const { store, user } = setup();
    const short = createSessionService({ store, randomBytes: (n) => new Uint8Array(n - 1) });
    await expect(short.start(user)).rejects.toMatchObject({ code: "session_unavailable" });
    const rb = (n: number) => new Uint8Array(n);
    expect(() => createSessionService({ store, randomBytes: rb, policy: { idleMs: 0 } })).toThrow(RangeError);
    expect(() => createSessionService({ store, randomBytes: rb, policy: { absoluteMs: -1 } })).toThrow(RangeError);
  });
});
