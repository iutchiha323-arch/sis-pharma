// Password login (task 2.6.5). Checks credentials only: sessions are 2.6.7, the attempt limit is login-guard.ts (2.6.6).
// Storage and the Argon2id engine are injected.
import { DEFAULT_PARAMS, encodeHash, hashPassword, verifyPassword, type PasswordDeps } from "./password.ts";

/** Same shape as LoginRecord in @sis/db. */
export interface LoginRecord {
  id: string;
  pharmacyId: string;
  username: string;
  displayName: string;
  status: string;
  passwordHash: string;
}

/** Same shape as these two methods of Storage in @sis/db, so a Storage can be passed directly. */
export interface LoginStore {
  findUserForLogin(username: string): Promise<LoginRecord | undefined>;
  replacePasswordHash(pharmacyId: string, userId: string, passwordHash: string): Promise<void>;
}

export interface LoginDeps extends PasswordDeps { store: LoginStore }
export interface LoginInput { username: string; password: string }
export interface LoggedInUser { id: string; pharmacyId: string; username: string; displayName: string }

/** The reason never says whether the username exists. */
export type LoginFailure = "invalid_credentials" | "account_disabled" | "account_locked";

export type LoginResult =
  | { ok: true; user: LoggedInUser; passwordRehashed: boolean }
  | { ok: false; reason: LoginFailure };

/** The system could not check the password (storage or engine problem). This is not a wrong password. */
export class LoginError extends Error {
  readonly code = "login_unavailable";
  constructor() {
    super("login error: login_unavailable"); // never include the username, password or hash
    this.name = "LoginError";
  }
}

/** A well-formed hash that matches nothing, built with the CURRENT parameters. */
const decoy = (): string =>
  encodeHash({ params: { ...DEFAULT_PARAMS }, salt: new Uint8Array(16).fill(1), hash: new Uint8Array(32).fill(2) });

export async function authenticate(deps: LoginDeps, input: LoginInput): Promise<LoginResult> {
  const username = input.username.normalize("NFC").trim();
  let record: LoginRecord | undefined;
  try {
    record = username === "" ? undefined : await deps.store.findUserForLogin(username);
  } catch {
    throw new LoginError();
  }

  // An unknown user costs the same hashing work as a known one, so timing does not reveal who exists.
  let check: Awaited<ReturnType<typeof verifyPassword>>;
  try {
    check = await verifyPassword(deps, input.password, record?.passwordHash ?? decoy());
  } catch {
    throw new LoginError();
  }
  if (record === undefined || !check.ok) return { ok: false, reason: "invalid_credentials" };

  // Only after the right password: the person may be told why they cannot enter.
  if (record.status === "locked") return { ok: false, reason: "account_locked" };
  if (record.status !== "active") return { ok: false, reason: "account_disabled" };

  let passwordRehashed = false;
  if (check.needsRehash) {
    try {
      await deps.store.replacePasswordHash(record.pharmacyId, record.id, await hashPassword(deps, input.password));
      passwordRehashed = true;
    } catch {
      // The upgrade is optional: a failed upgrade must not block a correct login.
    }
  }
  return {
    ok: true,
    user: { id: record.id, pharmacyId: record.pharmacyId, username: record.username, displayName: record.displayName },
    passwordRehashed,
  };
}
