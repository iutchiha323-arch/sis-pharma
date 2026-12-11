// Sessions (task 2.6.7): start after a successful login, check, expire, log out.
// The app keeps the token (in secure storage); the database keeps only its SHA-256 hash,
// so a copy of the database cannot be used to enter. Storage is injected.
import { sha256Hex } from "./sha256.ts";

/** Same shape as SessionRecord in @sis/db. */
export interface SessionRecord {
  id: string;
  pharmacyId: string;
  userId: string;
  expiresAt: number;
  revokedAt: number | null;
  /** Last activity (the row's updated_at). */
  lastActivityAt: number;
  /** Current status of the user, so disabling a user ends their session at once. */
  userStatus: string;
}

/** Same shape as these methods of Storage in @sis/db, so a Storage can be passed directly. */
export interface SessionStore {
  createSession(values: { pharmacyId: string; userId: string; tokenHash: string; expiresAt: number }): Promise<string>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | undefined>;
  touchSession(pharmacyId: string, sessionId: string): Promise<void>;
  /** true if this call revoked it, false if it was already revoked or does not exist. */
  revokeSession(pharmacyId: string, sessionId: string): Promise<boolean>;
  /** Returns how many sessions were revoked. */
  revokeUserSessions(pharmacyId: string, userId: string): Promise<number>;
}

export interface SessionPolicy {
  /** The session ends after this long without any check. */
  idleMs: number;
  /** The session ends this long after login, whatever the activity. */
  absoluteMs: number;
  /** Activity is written to the database at most this often. */
  touchEveryMs: number;
}

export const DEFAULT_SESSION_POLICY: SessionPolicy = {
  idleMs: 30 * 60 * 1000,
  absoluteMs: 12 * 60 * 60 * 1000,
  touchEveryMs: 60 * 1000,
};

export interface SessionDeps {
  store: SessionStore;
  randomBytes(length: number): Uint8Array;
  now?: () => number;
  policy?: Partial<SessionPolicy>;
}

export interface StartedSession { token: string; sessionId: string; expiresAt: number }

export type SessionFailure = "invalid" | "expired" | "revoked" | "user_inactive";

export type SessionCheck =
  | { ok: true; session: { id: string; pharmacyId: string; userId: string; expiresAt: number } }
  | { ok: false; reason: SessionFailure };

/** The system could not check the session (storage problem). This is not an invalid session. */
export class SessionError extends Error {
  readonly code = "session_unavailable";
  constructor() {
    super("session error: session_unavailable"); // never include the token or its hash
    this.name = "SessionError";
  }
}

const TOKEN_BYTES = 32;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const TOKEN_LENGTH = Math.ceil((TOKEN_BYTES * 8) / 6); // 43 characters, base64url without padding
const TOKEN_FORMAT = new RegExp(`^[A-Za-z0-9_-]{${TOKEN_LENGTH}}$`);

function toBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i]! << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[(n >> 18) & 63]! + ALPHABET[(n >> 12) & 63]! + ALPHABET[(n >> 6) & 63]! + ALPHABET[n & 63]!;
  }
  return out.slice(0, TOKEN_LENGTH);
}

const hashToken = (token: string): string => sha256Hex(new TextEncoder().encode(token));

export function createSessionService(deps: SessionDeps) {
  const clock = deps.now ?? Date.now;
  const policy: SessionPolicy = { ...DEFAULT_SESSION_POLICY, ...deps.policy };
  if (!(policy.idleMs > 0) || !(policy.absoluteMs > 0) || !(policy.touchEveryMs >= 0)) {
    throw new RangeError("invalid session policy");
  }
  const guard = async <T>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch {
      throw new SessionError();
    }
  };

  return {
    /** Call only after a successful login. The token is returned once and is never stored in readable form. */
    async start(user: { id: string; pharmacyId: string }): Promise<StartedSession> {
      const bytes = deps.randomBytes(TOKEN_BYTES);
      if (bytes.length !== TOKEN_BYTES) throw new SessionError();
      const token = toBase64Url(bytes);
      const expiresAt = clock() + policy.absoluteMs;
      const sessionId = await guard(() =>
        deps.store.createSession({ pharmacyId: user.pharmacyId, userId: user.id, tokenHash: hashToken(token), expiresAt }));
      return { token, sessionId, expiresAt };
    },

    /** Checks a token and counts as activity. Call it before every protected action. */
    async validate(token: string): Promise<SessionCheck> {
      if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) return { ok: false, reason: "invalid" };
      const record = await guard(() => deps.store.findSessionByTokenHash(hashToken(token)));
      if (!record) return { ok: false, reason: "invalid" };
      if (record.revokedAt !== null) return { ok: false, reason: "revoked" };

      const now = clock();
      let failure: SessionFailure | undefined;
      if (now >= record.expiresAt || now - record.lastActivityAt >= policy.idleMs) failure = "expired";
      else if (record.userStatus !== "active") failure = "user_inactive";
      if (failure) {
        // Make the end final, so a later clock change cannot bring the session back.
        await deps.store.revokeSession(record.pharmacyId, record.id).catch(() => false);
        return { ok: false, reason: failure };
      }

      if (now - record.lastActivityAt >= policy.touchEveryMs) {
        await guard(() => deps.store.touchSession(record.pharmacyId, record.id));
      }
      return { ok: true, session: { id: record.id, pharmacyId: record.pharmacyId, userId: record.userId, expiresAt: record.expiresAt } };
    },

    /** Logout. Safe to call twice, or with a token that is unknown or already ended. */
    async end(token: string): Promise<void> {
      if (typeof token !== "string" || !TOKEN_FORMAT.test(token)) return;
      await guard(async () => {
        const record = await deps.store.findSessionByTokenHash(hashToken(token));
        if (record) await deps.store.revokeSession(record.pharmacyId, record.id);
      });
    },

    /** Ends every session of a user (for later use: password change, disabling a user). Returns how many ended. */
    endAllForUser(pharmacyId: string, userId: string): Promise<number> {
      return guard(() => deps.store.revokeUserSessions(pharmacyId, userId));
    },
  };
}
