// First owner account (task 2.6.4). Pure rules: the storage and the Argon2id engine are injected.
import { hashPassword, type PasswordDeps } from "./password.ts";
import { DEFAULT_ACCESS_CATALOG, type AccessCatalog } from "./permissions.ts";

export const OWNER_ROLE_NAME = "owner";

export interface OwnerSetupInput {
  pharmacyName: string;
  /** No default currency: the owner must choose one (ISO 4217 letters, e.g. YER). */
  currencyCode: string;
  username: string;
  displayName: string;
  password: string;
}

export interface OwnerSetupResult { pharmacyId: string; userId: string; roleId: string }

/** Same shape as Storage.setupFirstOwner in @sis/db, so a Storage can be passed directly. */
export interface OwnerSetupStore {
  setupFirstOwner(values: {
    pharmacy: { name: string; currency_code: string };
    owner: { username: string; display_name: string; password_hash: string };
    /** Roles and permissions installed in the same transaction (task 2.7.1). */
    access?: AccessCatalog;
  }): Promise<OwnerSetupResult>;
}

export interface OwnerSetupDeps extends PasswordDeps { store: OwnerSetupStore }

export type OwnerSetupErrorCode =
  | "pharmacy_name_invalid" | "currency_invalid" | "username_invalid" | "display_name_invalid"
  | "password_same_as_username" | "already_setup" | "setup_failed";

export class OwnerSetupError extends Error {
  readonly code: OwnerSetupErrorCode;
  constructor(code: OwnerSetupErrorCode) {
    super(`owner setup error: ${code}`); // never include the password, hash or typed values
    this.name = "OwnerSetupError";
    this.code = code;
  }
}

export const USERNAME_PATTERN = /^[\p{L}\p{M}\p{N}._-]{3,50}$/u;
const CONTROL = /[\p{Cc}\p{Cf}]/u;

const nfc = (text: string): string => text.normalize("NFC");
/** Trim, NFC, collapse inner spaces. Rejects control characters and out-of-range length. */
function text(value: string, max: number): string | undefined {
  const clean = nfc(value).replace(/\s+/gu, " ").trim();
  const length = [...clean].length;
  return length >= 1 && length <= max && !/\p{Cc}/u.test(clean) ? clean : undefined;
}

export const displayNameOf = (value: string): string | undefined => text(value, 100);

export async function createFirstOwner(deps: OwnerSetupDeps, input: OwnerSetupInput): Promise<OwnerSetupResult> {
  const pharmacyName = text(input.pharmacyName, 120);
  if (pharmacyName === undefined) throw new OwnerSetupError("pharmacy_name_invalid");
  const currency = input.currencyCode.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new OwnerSetupError("currency_invalid");
  const username = nfc(input.username).trim();
  if (!USERNAME_PATTERN.test(username) || CONTROL.test(username)) throw new OwnerSetupError("username_invalid");
  const displayName = text(input.displayName, 100);
  if (displayName === undefined) throw new OwnerSetupError("display_name_invalid");
  if (nfc(input.password).toLowerCase() === username.toLowerCase()) throw new OwnerSetupError("password_same_as_username");

  // Password length/text errors come from hashPassword as PasswordError. Nothing is stored before this succeeds.
  const passwordHash = await hashPassword(deps, input.password);
  try {
    return await deps.store.setupFirstOwner({
      pharmacy: { name: pharmacyName, currency_code: currency },
      owner: { username, display_name: displayName, password_hash: passwordHash },
      access: DEFAULT_ACCESS_CATALOG,
    });
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    throw new OwnerSetupError(code === "already_setup" ? "already_setup" : "setup_failed");
  }
}
