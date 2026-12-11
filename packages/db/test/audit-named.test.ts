import { test } from "node:test";
import assert from "node:assert/strict";
import {
  NAMED_AUDIT_ACTIONS, ownerSetupEvent, accessInstallEvent, sessionCreateEvent, sessionRevokeEvent,
  sessionRevokeAllEvent, passwordReplaceEvent, loginAttemptEvent, normalizeAuditEvent, uuidv7, type AuditEvent,
} from "../src/index.ts";

const U = uuidv7();
const P = uuidv7();
const S = uuidv7();
const COUNTS = { permissionsAdded: 3, rolesAdded: 1, linksAdded: 7 };
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;
// Words that must never be a key of the metadata.
const SECRET_KEY = /pass|hash|token|secret|key|hmac|credential/i;
const SECRET_VALUE = "hunter2-SECRET-value";

function all(): AuditEvent[] {
  return [
    ownerSetupEvent({ userId: U }),
    ownerSetupEvent({ userId: U, access: COUNTS }),
    accessInstallEvent({ pharmacyId: P, counts: COUNTS }),
    sessionCreateEvent({ sessionId: S, expiresAt: 1_800_000_000_000 }),
    sessionRevokeEvent({ sessionId: S }),
    sessionRevokeAllEvent({ userId: U, revokedCount: 2 }),
    passwordReplaceEvent({ userId: U }),
    loginAttemptEvent({ userId: U, succeeded: true }),
    loginAttemptEvent({ userId: U, succeeded: false }),
  ];
}

test("every event is accepted by the same checks as tx.audit()", () => {
  for (const e of all()) assert.doesNotThrow(() => normalizeAuditEvent(e), e.action);
});

test("every action is one of the named actions, and each named action is used", () => {
  const known = new Set<string>(Object.values(NAMED_AUDIT_ACTIONS));
  const used = new Set(all().map((e) => e.action));
  for (const a of used) assert.ok(known.has(a), a);
  for (const a of known) assert.ok(used.has(a), `unused: ${a}`);
});

test("metadata never has a key that looks like a secret", () => {
  for (const e of all()) {
    for (const k of Object.keys(e.metadata ?? {})) assert.ok(!SECRET_KEY.test(k), `${e.action}: ${k}`);
  }
});

test("extra fields passed by mistake never reach the event", () => {
  const evil = { password: SECRET_VALUE, passwordHash: SECRET_VALUE, tokenHash: SECRET_VALUE, key: SECRET_VALUE, username: SECRET_VALUE };
  const events = [
    ownerSetupEvent({ userId: U, access: { ...COUNTS, ...evil } as never, ...evil } as never),
    accessInstallEvent({ pharmacyId: P, counts: { ...COUNTS, ...evil }, ...evil } as never),
    sessionCreateEvent({ sessionId: S, expiresAt: 5, ...evil } as never),
    sessionRevokeEvent({ sessionId: S, ...evil } as never),
    sessionRevokeAllEvent({ userId: U, revokedCount: 1, ...evil } as never),
    passwordReplaceEvent({ userId: U, ...evil } as never),
    loginAttemptEvent({ userId: U, succeeded: false, ...evil } as never),
  ];
  for (const e of events) assert.ok(!JSON.stringify(e).includes(SECRET_VALUE), e.action);
});

test("owner setup: with and without the access catalog", () => {
  assert.deepEqual(ownerSetupEvent({ userId: U }).metadata, { access_installed: false });
  assert.deepEqual(ownerSetupEvent({ userId: U, access: COUNTS }).metadata, {
    access_installed: true, permissions_added: 3, roles_added: 1, links_added: 7,
  });
  const e = ownerSetupEvent({ userId: U });
  assert.equal(e.action, "owner.setup");
  assert.equal(e.entityType, "user");
  assert.equal(e.entityId, U);
});

test("sessions, password and access events name the right record", () => {
  assert.deepEqual(accessInstallEvent({ pharmacyId: P, counts: COUNTS }), {
    action: "access.install", entityType: "pharmacy", entityId: P,
    metadata: { permissions_added: 3, roles_added: 1, links_added: 7 },
  });
  assert.deepEqual(sessionCreateEvent({ sessionId: S, expiresAt: 42 }), {
    action: "session.create", entityType: "user_session", entityId: S, metadata: { expires_at: 42 },
  });
  assert.deepEqual(sessionRevokeEvent({ sessionId: S }), { action: "session.revoke", entityType: "user_session", entityId: S });
  assert.deepEqual(sessionRevokeAllEvent({ userId: U, revokedCount: 0 }), {
    action: "session.revoke_all", entityType: "user", entityId: U, metadata: { revoked_count: 0 },
  });
  assert.deepEqual(passwordReplaceEvent({ userId: U }), { action: "password.replace", entityType: "user", entityId: U });
});

test("login attempts: the outcome follows the result and the username is not recorded", () => {
  const ok = loginAttemptEvent({ userId: U, succeeded: true });
  const no = loginAttemptEvent({ userId: U, succeeded: false });
  assert.deepEqual(ok, { action: "login.succeeded", entityType: "user", entityId: U, outcome: "success" });
  assert.deepEqual(no, { action: "login.failed", entityType: "user", entityId: U, outcome: "failure" });
  assert.equal("metadata" in ok, false);
});

test("bad input is refused with StorageError(invalid) and no value in the message", () => {
  assert.throws(() => ownerSetupEvent({ userId: "has space" }), code("invalid"));
  assert.throws(() => ownerSetupEvent({ userId: "" }), code("invalid"));
  assert.throws(() => accessInstallEvent({ pharmacyId: P, counts: { ...COUNTS, rolesAdded: -1 } }), code("invalid"));
  assert.throws(() => accessInstallEvent({ pharmacyId: P, counts: { ...COUNTS, linksAdded: 1.5 } }), code("invalid"));
  assert.throws(() => sessionCreateEvent({ sessionId: S, expiresAt: Number.NaN }), code("invalid"));
  assert.throws(() => sessionRevokeAllEvent({ userId: U, revokedCount: "2" as never }), code("invalid"));
  assert.throws(() => loginAttemptEvent({ userId: U, succeeded: 1 as never }), code("invalid"));
  try {
    sessionRevokeEvent({ sessionId: `bad id ${SECRET_VALUE}` });
    assert.fail("should throw");
  } catch (error) {
    assert.ok(!(error as Error).message.includes(SECRET_VALUE));
  }
});
