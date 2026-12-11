import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const owner = { username: "Ahmed", display_name: "أحمد", password_hash: HASH };
const pharmacy = { name: "P", currency_code: "YER" };

function open() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  return { driver, db };
}
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

test("records attempts and returns them newest first, even within the same millisecond", async () => {
  const { driver } = open();
  const storage = await openStorage(driver, { now: () => 5_000 });
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const base = { pharmacyId, userId, username: "Ahmed" };
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  await storage.recordLoginAttempt({ ...base, succeeded: true });
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  assert.deepEqual(
    (await storage.recentLoginAttempts(pharmacyId, userId, 10)).map((a) => a.succeeded),
    [false, true, false, false],
  );
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 2)).length, 2);
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 1))[0]?.at, 5_000);
});

test("keeps attempts of different users and pharmacies apart", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: "Ahmed", succeeded: false });
  assert.equal((await storage.recentLoginAttempts(other, userId, 10)).length, 0);
  assert.equal((await storage.recentLoginAttempts(pharmacyId, "x".repeat(36), 10)).length, 0);
});

test("refuses an attempt for a user that does not exist in that pharmacy", async () => {
  const storage = await openStorage(open().driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await assert.rejects(storage.recordLoginAttempt({ pharmacyId: other, userId, username: "Ahmed", succeeded: false }));
  await assert.rejects(storage.recordLoginAttempt({ pharmacyId, userId: "x".repeat(36), username: "Ahmed", succeeded: false }));
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 10)).length, 0);
});

test("rejects a bad limit, and the history cannot be edited or erased", async () => {
  const { driver, db } = open();
  const storage = await openStorage(driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: "Ahmed", succeeded: false });
  for (const bad of [0, -1, 1.5, 1001]) {
    await assert.rejects(storage.recentLoginAttempts(pharmacyId, userId, bad), code("invalid"));
  }
  assert.throws(() => db.exec("DELETE FROM login_attempts"));
  assert.throws(() => db.exec("UPDATE login_attempts SET succeeded = 1"));
});

// ---- Task 2.8.2.5.4: login attempts write their own audit events inside their own transaction ----
import { canonicalAuditText, type AuditRowFields, type AuditSigner, type StorageError } from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";

const SIGN_KEY = "0123456789abcdef".repeat(4);
const goodSigner: AuditSigner = { version: 1, sign: createHmacSigner(SIGN_KEY) };
type StoredRow = Record<string, string | number | null>;

async function signedOpen(audit: AuditSigner = goodSigner) {
  const { driver, db } = open();
  const fail = { auditInsert: false };
  const realRun = driver.run;
  driver.run = async (sql, p) => {
    if (fail.auditInsert && sql.startsWith("INSERT INTO audit_events")) throw new Error("disk full");
    return realRun(sql, p);
  };
  const clock = { t: 1_000 };
  const refusals: StorageError[] = [];
  const storage = await openStorage(driver, { audit, now: () => clock.t, onAuditFailure: (e) => { refusals.push(e); } });
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  const events = () => db.prepare("SELECT * FROM audit_events ORDER BY created_at, seq").all() as StoredRow[];
  const attempts = () => Number((db.prepare("SELECT count(*) AS c FROM login_attempts").get() as { c: number }).c);
  const base = { pharmacyId, userId, username: owner.username };
  return { storage, db, fail, clock, refusals, pharmacyId, userId, base, events, attempts };
}

/** Independent check: recomputes every signature and every link of one pharmacy's chain from the stored columns. */
function chainOk(rows: StoredRow[], pharmacyId: string): void {
  const sign = createHmacSigner(SIGN_KEY);
  let prev: string | null = null;
  let seq = 0;
  for (const r of rows.filter((x) => x["pharmacy_id"] === pharmacyId).sort((a, b) => Number(a["seq"]) - Number(b["seq"]))) {
    seq += 1;
    assert.equal(r["seq"], seq);
    assert.equal(r["prev_hmac"], prev);
    const fields: AuditRowFields = {
      id: r["id"] as string, pharmacyId: r["pharmacy_id"] as string, seq: r["seq"] as number, userId: r["user_id"] as string | null,
      action: r["action"] as string, entityType: r["entity_type"] as string | null, entityId: r["entity_id"] as string | null,
      outcome: r["outcome"] as "success", metadata: r["metadata"] as string | null, createdAt: r["created_at"] as number,
      createdBy: r["created_by"] as string | null, originDeviceId: r["origin_device_id"] as string | null,
      prevHmac: r["prev_hmac"] as string | null, hmacVersion: r["hmac_version"] as number,
    };
    assert.equal(r["hmac"], sign(canonicalAuditText(fields)));
    prev = r["hmac"] as string;
  }
}

test("audit: a failed attempt writes one signed login.failed event, with the user as actor", async () => {
  const { storage, base, pharmacyId, userId, events, attempts } = await signedOpen();
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  const rows = events();
  assert.equal(rows.length, 2); // owner.setup + login.failed
  const r = rows[1]!;
  assert.equal(r["action"], "login.failed");
  assert.equal(r["outcome"], "failure");
  assert.equal(r["entity_type"], "user");
  assert.equal(r["entity_id"], userId);
  assert.equal(r["user_id"], userId);
  assert.equal(r["created_by"], userId);
  assert.equal(r["created_at"], 1_000);
  assert.equal(r["metadata"], null);
  assert.equal(attempts(), 1);
  chainOk(rows, pharmacyId);
});

test("audit: a successful attempt writes one signed login.succeeded event", async () => {
  const { storage, base, pharmacyId, userId, events } = await signedOpen();
  await storage.recordLoginAttempt({ ...base, succeeded: true });
  const rows = events();
  assert.equal(rows.length, 2);
  const r = rows[1]!;
  assert.equal(r["action"], "login.succeeded");
  assert.equal(r["outcome"], "success");
  assert.equal(r["entity_id"], userId);
  assert.equal(r["user_id"], userId);
  chainOk(rows, pharmacyId);
});

test("audit: no username, display name or password hash reaches any stored event", async () => {
  const { storage, base, events } = await signedOpen();
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  await storage.recordLoginAttempt({ ...base, succeeded: true });
  const text = JSON.stringify(events());
  for (const secret of [owner.username, owner.display_name, HASH, "argon2"]) assert.ok(!text.includes(secret), secret);
});

test("audit: repeated failures (what makes the lock) each write one event, in order, and the chain stays whole", async () => {
  const { storage, base, pharmacyId, events, attempts } = await signedOpen();
  for (let i = 0; i < 5; i++) await storage.recordLoginAttempt({ ...base, succeeded: false });
  await storage.recordLoginAttempt({ ...base, succeeded: true });
  const rows = events();
  assert.deepEqual(rows.map((r) => r["action"]), ["owner.setup", "login.failed", "login.failed", "login.failed", "login.failed", "login.failed", "login.succeeded"]);
  assert.equal(attempts(), 6);
  chainOk(rows, pharmacyId);
});

test("audit: a refused attempt (unknown user) is rolled back, then recorded as a failure in its own transaction", async () => {
  const { storage, base, pharmacyId, events, attempts, refusals } = await signedOpen();
  await assert.rejects(storage.recordLoginAttempt({ ...base, userId: "x".repeat(36), succeeded: false }));
  assert.equal(attempts(), 0); // the attempt itself was rolled back
  const rows = events();
  assert.equal(rows.length, 2); // owner.setup + the refusal
  const r = rows[1]!;
  assert.equal(r["action"], "operation.failed");
  assert.equal(r["outcome"], "failure");
  assert.equal(r["user_id"], null); // the user does not exist: the event is kept without it
  assert.equal(typeof JSON.parse(String(r["metadata"])).code, "string");
  assert.ok(!rows.some((x) => String(x["action"]).startsWith("login.")));
  assert.equal(refusals.length, 0);
  chainOk(rows, pharmacyId);
});

test("audit: a user of another pharmacy is refused and recorded in the pharmacy of the call", async () => {
  const { storage, base, userId, events, attempts } = await signedOpen();
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await assert.rejects(storage.recordLoginAttempt({ ...base, pharmacyId: other, succeeded: false }));
  assert.equal(attempts(), 0);
  const refusal = events().filter((r) => r["pharmacy_id"] === other);
  assert.equal(refusal.length, 1);
  assert.equal(refusal[0]!["action"], "operation.failed");
  assert.equal(refusal[0]!["entity_id"], userId);
  chainOk(events(), other);
});

test("audit: bad values are refused before anything starts and write no event", async () => {
  const { storage, base, events, attempts } = await signedOpen();
  const before = events().length;
  await assert.rejects(storage.recordLoginAttempt({ ...base, username: undefined as never, succeeded: false }), code("invalid"));
  await assert.rejects(storage.recordLoginAttempt({ ...base, userId: undefined as never, succeeded: false }), code("invalid"));
  assert.equal(attempts(), 0);
  assert.equal(events().length, before);
});

test("audit: if the event cannot be written, the attempt is rolled back with it, and the failure is reported", async () => {
  const { storage, base, fail, pharmacyId, events, attempts, refusals } = await signedOpen();
  const before = events().length;
  fail.auditInsert = true;
  await assert.rejects(storage.recordLoginAttempt({ ...base, succeeded: false }));
  assert.equal(attempts(), 0);
  assert.equal(events().length, before);
  assert.ok(refusals.length >= 1); // onAuditFailure was told: the refusal could not be written either
  fail.auditInsert = false;
  await storage.recordLoginAttempt({ ...base, succeeded: false }); // the storage still works afterwards
  assert.equal(attempts(), 1);
  chainOk(events(), pharmacyId);
});

test("audit: a failed signature rolls the attempt back too", async () => {
  let broken = false;
  const flaky: AuditSigner = { version: 1, sign: (text) => { if (broken) throw new Error("key lost"); return goodSigner.sign(text); } };
  const { storage, base, attempts } = await signedOpen(flaky);
  broken = true;
  await assert.rejects(storage.recordLoginAttempt({ ...base, succeeded: false }), code("invalid"));
  assert.equal(attempts(), 0);
});

test("audit: two simultaneous attempts never share a seq", async () => {
  const { storage, base, pharmacyId, events, attempts } = await signedOpen();
  await Promise.all([
    storage.recordLoginAttempt({ ...base, succeeded: false }),
    storage.recordLoginAttempt({ ...base, succeeded: true }),
  ]);
  assert.equal(events().length, 3);
  assert.equal(attempts(), 2);
  chainOk(events(), pharmacyId);
});

test("audit: reading the attempts writes no event", async () => {
  const { storage, base, pharmacyId, userId, events } = await signedOpen();
  await storage.recordLoginAttempt({ ...base, succeeded: false });
  const before = events().length;
  await storage.recentLoginAttempts(pharmacyId, userId, 10);
  assert.equal(events().length, before);
});

test("audit: without a signer nothing is written and attempts work as before", async () => {
  const { driver, db } = open();
  const storage = await openStorage(driver);
  const { pharmacyId, userId } = await storage.setupFirstOwner({ pharmacy, owner });
  await storage.recordLoginAttempt({ pharmacyId, userId, username: "Ahmed", succeeded: false });
  assert.equal((await storage.recentLoginAttempts(pharmacyId, userId, 10)).length, 1);
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c), 0);
});
