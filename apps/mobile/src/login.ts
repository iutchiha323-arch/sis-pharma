import { authenticate, type LoginInput, type LoginResult } from "@sis/core";
import type { Storage } from "@sis/db";
import { getPasswordDeps } from "./argon2";

/** Checks a username and password. Returns the user or a reason; it does not open a session (task 2.6.7). */
export function loginWithPassword(storage: Storage, input: LoginInput): Promise<LoginResult> {
  return authenticate({ ...getPasswordDeps(), store: storage }, input);
}
