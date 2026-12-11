// Failed-login throttling (task 2.6.6). Wraps authenticate() from task 2.6.5.
// The lock is computed from the append-only login_attempts table and expires by itself:
// it never changes users.status, so an attacker cannot permanently lock the owner out.
// Storage and the Argon2id engine are injected.
import { LoginError, authenticate, type LoginDeps, type LoginInput, type LoginRecord, type LoginResult } from "./login.ts";

export interface LoginAttempt { succeeded: boolean; at: number }

/** Same shape as these two methods of Storage in @sis/db, so a Storage can be passed directly. */
export interface AttemptStore {
  recordLoginAttempt(values: { pharmacyId: string; userId: string; username: string; succeeded: boolean }): Promise<void>;
  /** Newest first. */
  recentLoginAttempts(pharmacyId: string, userId: string, limit: number): Promise<LoginAttempt[]>;
}

export interface LoginGuardPolicy {
  /** Consecutive wrong passwords that trigger a lock. */
  maxFailures: number;
  /** How long a lock lasts, counted from the last wrong password. */
  lockoutMs: number;
}

export const DEFAULT_LOGIN_POLICY: LoginGuardPolicy = { maxFailures: 5, lockoutMs: 15 * 60 * 1000 };

export interface LoginGuardDeps extends LoginDeps {
  store: LoginDeps["store"] & AttemptStore;
  now?: () => number;
  policy?: Partial<LoginGuardPolicy>;
}

export type GuardedLoginResult =
  | LoginResult
  | { ok: false; reason: "too_many_attempts"; retryAfterMs: number };

/** Unknown usernames are tracked in memory only, so a lock looks the same for names that exist and names that do not. */
const MAX_TRACKED_UNKNOWN = 500;

/** Milliseconds left on the lock, 0 if none. Never more than lockoutMs, even if the clock was moved backwards. */
function remainingLock(failures: number, lastFailureAt: number, now: number, policy: LoginGuardPolicy): number {
  if (failures < policy.maxFailures) return 0;
  return Math.max(0, Math.min(policy.lockoutMs, lastFailureAt + policy.lockoutMs - now));
}

export function createLoginGuard(deps: LoginGuardDeps): { login(input: LoginInput): Promise<GuardedLoginResult> } {
  const clock = deps.now ?? Date.now;
  const policy: LoginGuardPolicy = { ...DEFAULT_LOGIN_POLICY, ...deps.policy };
  if (!Number.isInteger(policy.maxFailures) || policy.maxFailures < 1 || !(policy.lockoutMs > 0)) {
    throw new RangeError("invalid login policy");
  }
  const unknown = new Map<string, { failures: number; lastAt: number }>();

  // One login at a time: the check, the password test and the recording must not interleave,
  // otherwise parallel guesses would all pass the check before any failure is written.
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work);
    chain = run.then(() => undefined, () => undefined);
    return run;
  };

  async function lockFor(record: LoginRecord | undefined, key: string, now: number): Promise<number> {
    if (!record) {
      const entry = unknown.get(key);
      return entry ? remainingLock(entry.failures, entry.lastAt, now, policy) : 0;
    }
    const attempts = await deps.store.recentLoginAttempts(record.pharmacyId, record.id, policy.maxFailures);
    let failures = 0;
    for (const a of attempts) {
      if (a.succeeded) break;
      failures++;
    }
    const last = attempts[0];
    return failures > 0 && last ? remainingLock(failures, last.at, now, policy) : 0;
  }

  function noteUnknownFailure(key: string, now: number): void {
    const failures = (unknown.get(key)?.failures ?? 0) + 1;
    unknown.delete(key);
    unknown.set(key, { failures, lastAt: now });
    if (unknown.size > MAX_TRACKED_UNKNOWN) unknown.delete(unknown.keys().next().value as string);
  }

  async function attempt(input: LoginInput): Promise<GuardedLoginResult> {
    const username = input.username.normalize("NFC").trim();
    let record: LoginRecord | undefined;
    try {
      record = username === "" ? undefined : await deps.store.findUserForLogin(username);
    } catch {
      throw new LoginError();
    }
    const key = username.toLowerCase();

    let remaining: number;
    try {
      remaining = await lockFor(record, key, clock());
    } catch {
      throw new LoginError(); // cannot read the history: do not allow unlimited guessing
    }
    // While locked the password is not even tested, so a correct guess cannot get in either.
    if (remaining > 0) return { ok: false, reason: "too_many_attempts", retryAfterMs: Math.ceil(remaining) };

    const found = record;
    const result = await authenticate(
      { ...deps, store: { findUserForLogin: async () => found, replacePasswordHash: deps.store.replacePasswordHash.bind(deps.store) } },
      input,
    );

    if (result.ok) {
      try {
        await deps.store.recordLoginAttempt({ pharmacyId: result.user.pharmacyId, userId: result.user.id, username: result.user.username, succeeded: true });
      } catch {
        // A correct login must not fail because the reset could not be written.
      }
    } else if (result.reason === "invalid_credentials") {
      if (found) {
        try {
          // The stored name, never the typed text: it may be a password typed into the wrong field.
          await deps.store.recordLoginAttempt({ pharmacyId: found.pharmacyId, userId: found.id, username: found.username, succeeded: false });
        } catch {
          throw new LoginError(); // a failure we cannot count would make the limit meaningless
        }
      } else {
        noteUnknownFailure(key, clock());
      }
    }
    // account_disabled / account_locked come only after a correct password: not a failed guess, not counted.
    return result;
  }

  return { login: (input) => serial(() => attempt(input)) };
}
