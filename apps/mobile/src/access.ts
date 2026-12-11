import { DEFAULT_ACCESS_CATALOG } from "@sis/core";
import type { Storage } from "@sis/db";

/**
 * Makes sure the pharmacy has the default roles and permissions (task 2.7.1).
 * Safe to call on every login: it only adds what is missing and never changes what the owner edited.
 */
export function ensureAccessControl(storage: Storage, pharmacyId: string) {
  return storage.installAccessControl(pharmacyId, DEFAULT_ACCESS_CATALOG);
}
