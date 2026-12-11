// Task 2.8.2.5.1. The audit events of the named storage methods (first-owner setup, access install, sessions,
// password hash replace, login attempts), described in ONE place. Pure: no database, no key, no clock.
// Each builder takes only the few fields it needs and returns an `AuditEvent` for `tx.audit()`. Nothing else can get in:
// a password, a hash, a token hash or a key has no parameter to travel through, so it can never reach the metadata.
// Who did it and when come from the scope and the clock (2.8.2.3), never from here. Writing the events is 2.8.2.5.2 to 2.8.2.5.4.
import { StorageError } from "./errors.ts";
import { normalizeAuditEvent, type AuditEvent } from "./audit-event.ts";

/** The action of every named event. Stable identifiers: reports and the chain check (2.8.3) rely on them. */
export const NAMED_AUDIT_ACTIONS = {
  ownerSetup: "owner.setup",
  accessInstall: "access.install",
  sessionCreate: "session.create",
  sessionRevoke: "session.revoke",
  sessionRevokeAll: "session.revoke_all",
  passwordReplace: "password.replace",
  loginSucceeded: "login.succeeded",
  loginFailed: "login.failed",
} as const;

export type NamedAuditAction = (typeof NAMED_AUDIT_ACTIONS)[keyof typeof NAMED_AUDIT_ACTIONS];

/** What `installAccessControl` / `setupFirstOwner` added. Counts only: no names, no codes. */
export interface AuditAccessCounts {
  permissionsAdded: number;
  rolesAdded: number;
  linksAdded: number;
}

// Messages never contain field values: they may hold personal or pharmacy data.
const bad = (what: string): StorageError => new StorageError("invalid", `invalid audit event: ${what}`);

function count(name: string, value: unknown): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw bad(`${name} must be an integer >= 0`);
  return value;
}

/** Checks the finished event with the same rules `tx.audit()` applies, so a wrong id fails here and not later. */
function checked(event: AuditEvent): AuditEvent {
  normalizeAuditEvent(event);
  return event;
}

function accessMetadata(counts: AuditAccessCounts): Record<string, number> {
  return {
    permissions_added: count("permissionsAdded", counts.permissionsAdded),
    roles_added: count("rolesAdded", counts.rolesAdded),
    links_added: count("linksAdded", counts.linksAdded),
  };
}

/** The first owner was created. `access` is given when the access catalog was installed in the same transaction. */
export function ownerSetupEvent(input: { userId: string; access?: AuditAccessCounts | null }): AuditEvent {
  const access = input.access ?? null;
  return checked({
    action: NAMED_AUDIT_ACTIONS.ownerSetup,
    entityType: "user",
    entityId: input.userId,
    metadata: { access_installed: access !== null, ...(access === null ? {} : accessMetadata(access)) },
  });
}

/** Permissions, roles and links were installed for a pharmacy. */
export function accessInstallEvent(input: { pharmacyId: string; counts: AuditAccessCounts }): AuditEvent {
  return checked({
    action: NAMED_AUDIT_ACTIONS.accessInstall,
    entityType: "pharmacy",
    entityId: input.pharmacyId,
    metadata: accessMetadata(input.counts),
  });
}

/** A session was created. The token hash is NOT part of the event. */
export function sessionCreateEvent(input: { sessionId: string; expiresAt: number }): AuditEvent {
  return checked({
    action: NAMED_AUDIT_ACTIONS.sessionCreate,
    entityType: "user_session",
    entityId: input.sessionId,
    metadata: { expires_at: count("expiresAt", input.expiresAt) },
  });
}

/** One session was revoked (sign-out, or expiry handled by the session service). */
export function sessionRevokeEvent(input: { sessionId: string }): AuditEvent {
  return checked({
    action: NAMED_AUDIT_ACTIONS.sessionRevoke,
    entityType: "user_session",
    entityId: input.sessionId,
  });
}

/** Every open session of one user was revoked. `revokedCount` is how many were open. */
export function sessionRevokeAllEvent(input: { userId: string; revokedCount: number }): AuditEvent {
  return checked({
    action: NAMED_AUDIT_ACTIONS.sessionRevokeAll,
    entityType: "user",
    entityId: input.userId,
    metadata: { revoked_count: count("revokedCount", input.revokedCount) },
  });
}

/** A user's password hash was replaced. Neither the old nor the new hash is part of the event. */
export function passwordReplaceEvent(input: { userId: string }): AuditEvent {
  return checked({
    action: NAMED_AUDIT_ACTIONS.passwordReplace,
    entityType: "user",
    entityId: input.userId,
  });
}

/** A login attempt for a known user. Not the username, not the password: the user id is enough to find the account. */
export function loginAttemptEvent(input: { userId: string; succeeded: boolean }): AuditEvent {
  if (typeof input.succeeded !== "boolean") throw bad("succeeded must be true or false");
  return checked({
    action: input.succeeded ? NAMED_AUDIT_ACTIONS.loginSucceeded : NAMED_AUDIT_ACTIONS.loginFailed,
    entityType: "user",
    entityId: input.userId,
    outcome: input.succeeded ? "success" : "failure",
  });
}
