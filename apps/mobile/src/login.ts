import { createLoginGuard, type GuardedLoginResult, type LoginInput } from "@sis/core";
import type { Storage } from "@sis/db";
import { getPasswordDeps } from "./argon2";

// One guard per storage: it serializes logins and remembers failed unknown usernames in memory.
const guards = new WeakMap<Storage, ReturnType<typeof createLoginGuard>>();

/**
 * Checks a username and password with the failed-attempt limit (task 2.6.6).
 * Returns the user or a reason ("too_many_attempts" carries retryAfterMs). It does not open a session (task 2.6.7).
 */
export function loginWithPassword(storage: Storage, input: LoginInput): Promise<GuardedLoginResult> {
  let guard = guards.get(storage);
  if (!guard) {
    guard = createLoginGuard({ ...getPasswordDeps(), store: storage });
    guards.set(storage, guard);
  }
  return guard.login(input);
}
