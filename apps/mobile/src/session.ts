import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import { createSessionService, type GuardedLoginResult, type LoggedInUser, type LoginInput, type SessionCheck } from "@sis/core";
import type { Storage } from "@sis/db";
import { ensureAccessControl } from "./access";
import { loginWithPassword } from "./login";

// The session token lives only in Keystore-backed secure storage; the database keeps its hash.
const TOKEN_KEY = "sis.session";

const services = new WeakMap<Storage, ReturnType<typeof createSessionService>>();
function sessions(storage: Storage): ReturnType<typeof createSessionService> {
  let service = services.get(storage);
  if (!service) {
    service = createSessionService({ store: storage, randomBytes: (n) => Crypto.getRandomBytes(n) });
    services.set(storage, service);
  }
  return service;
}

export type SignInResult =
  | Extract<GuardedLoginResult, { ok: false }>
  | { ok: true; user: LoggedInUser; expiresAt: number };

/** Password login (with the attempt limit of 2.6.6), then opens a session and keeps its token. */
export async function signIn(storage: Storage, input: LoginInput): Promise<SignInResult> {
  const login = await loginWithPassword(storage, input);
  if (!login.ok) return login;
  await ensureAccessControl(storage, login.user.pharmacyId); // idempotent: also upgrades databases made before task 2.7.1
  const service = sessions(storage);
  const started = await service.start(login.user);
  try {
    await SecureStore.setItemAsync(TOKEN_KEY, started.token);
  } catch (error) {
    await service.end(started.token).catch(() => undefined); // do not leave a session nobody can use or close
    throw error;
  }
  return { ok: true, user: login.user, expiresAt: started.expiresAt };
}

/**
 * Checks the saved session. Call it when the app opens and before every protected action:
 * it also counts as activity. A dead session is removed from the device.
 */
export async function getCurrentSession(storage: Storage): Promise<SessionCheck> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  if (!token) return { ok: false, reason: "invalid" };
  const check = await sessions(storage).validate(token);
  if (!check.ok) await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined);
  return check;
}

/** Logout. The token leaves the device first, so the person is out even if the database step fails. */
export async function signOut(storage: Storage): Promise<void> {
  const token = await SecureStore.getItemAsync(TOKEN_KEY);
  await SecureStore.deleteItemAsync(TOKEN_KEY);
  if (token) await sessions(storage).end(token);
}
