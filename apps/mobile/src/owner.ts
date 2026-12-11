import { createFirstOwner, type OwnerSetupInput, type OwnerSetupResult } from "@sis/core";
import type { Storage } from "@sis/db";
import { getPasswordDeps } from "./argon2";

/** True on first run (no user yet): show the owner setup screen instead of login. */
export async function needsFirstOwner(storage: Storage): Promise<boolean> {
  return !(await storage.hasAnyUser());
}

/** Creates the pharmacy, the first user and the owner role atomically. The screen comes in task 3.5. */
export function createFirstOwnerAccount(storage: Storage, input: OwnerSetupInput): Promise<OwnerSetupResult> {
  return createFirstOwner({ ...getPasswordDeps(), store: storage }, input);
}
