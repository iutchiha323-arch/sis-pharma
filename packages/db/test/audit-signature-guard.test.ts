// Task 2.8.2.6.2: trigger audit_events_require_signature (migration 0004).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { currentVersion, migrate, migrations, rollbackTo, type AuditSigner, type MigrationDb } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { insertLegacyAuditRow, insertRawAuditRow, insertSignedAuditRow } from "./helpers/audit-rows.ts";

const PHARMACY = "00000000-0000-0000-0000-000000000001";
const HEX64 = "a1".repeat(32);
const signer: AuditSigner = { version: 1, sign: createHmacSigner("0123456789abcdef".repeat(4)) };
const TRIGGER = "audit_events_require_signature";

function open() {
  const raw = new DatabaseSync(":memory:");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  return { raw, db };
}
const addPharmacy = (raw: DatabaseSync) =>
  raw.exec(`INSERT INTO pharmacies (id,name,currency_code,created_at,updated_at) VALUES ('${PHARMACY}','P','YER',1,1)`);
const count = (raw: DatabaseSync) => Number(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"]);
const hasTrigger = (raw: DatabaseSync) =>
  raw.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = ?").get(TRIGGER) !== undefined;

test("0004 exists, has a down script, and is the version after 0003", () => {
  const m = migrations.find((x) => x.version === 4);
  assert.equal(m?.name, "audit_chain_guard");
  assert.match(m?.down ?? "", /DROP TRIGGER/);
});

test("an unsigned row is refused with audit_unsigned: no hmac, no version, or neither", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  const bad: Record<string, string | number | null>[] = [
    {},
    { hmac: HEX64 },
    { hmac_version: 1 },
    { prev_hmac: HEX64 },
    { hmac: null, hmac_version: 1 },
    { hmac: HEX64, hmac_version: null },
  ];
  for (const extra of bad) assert.throws(() => insertRawAuditRow(raw, PHARMACY, extra), /audit_unsigned/, JSON.stringify(extra));
  assert.equal(count(raw), 0);
});

test("INSERT OR REPLACE cannot bypass the guard", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  const id = "00000000-0000-0000-0000-0000000000aa";
  assert.throws(
    () => raw.exec(`INSERT OR REPLACE INTO audit_events (id, pharmacy_id, seq, action, outcome, created_at) VALUES ('${id}', '${PHARMACY}', 1, 'x', 'success', 1)`),
    /audit_unsigned/,
  );
  assert.equal(count(raw), 0);
});

test("a signed row is accepted, and so is a chain of them", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  insertSignedAuditRow(raw, signer, PHARMACY);
  insertSignedAuditRow(raw, signer, PHARMACY);
  assert.equal(count(raw), 2);
});

test("the error message names the rule only and carries no row values", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  try {
    insertRawAuditRow(raw, PHARMACY, { action: "secret.action.name", metadata: '{"k":"secret-value"}' });
    assert.fail("insert should have been refused");
  } catch (e) {
    const text = String((e as Error).message);
    assert.match(text, /audit_unsigned/);
    assert.doesNotMatch(text, /secret/);
  }
});

test("upgrade 3 -> 4 keeps old unsigned rows untouched; only new inserts are checked", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 3));
  addPharmacy(raw);
  insertLegacyAuditRow(raw, PHARMACY);
  insertLegacyAuditRow(raw, PHARMACY);
  assert.deepEqual(await migrate(db, migrations), migrations.slice(3).map((m) => m.version));
  const rows = raw.prepare("SELECT seq, hmac, prev_hmac, hmac_version FROM audit_events ORDER BY seq").all();
  assert.equal(rows.length, 2);
  for (const r of rows) assert.deepEqual([r["hmac"], r["prev_hmac"], r["hmac_version"]], [null, null, null]);
  assert.throws(() => insertLegacyAuditRow(raw, PHARMACY), /audit_unsigned/);
  assert.equal(count(raw), 2);
  assert.equal(raw.prepare("PRAGMA integrity_check").get()!["integrity_check"], "ok");
});

test("audit_events stays append-only with the guard in place", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  insertSignedAuditRow(raw, signer, PHARMACY);
  assert.throws(() => raw.exec("UPDATE audit_events SET action = 'x'"), /append_only/);
  assert.throws(() => raw.exec("DELETE FROM audit_events"), /append_only/);
});

test("down removes only the trigger and keeps every audit row; up again restores it", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  insertSignedAuditRow(raw, signer, PHARMACY);
  assert.equal(hasTrigger(raw), true);

  await rollbackTo(db, migrations, 3);
  assert.equal(await currentVersion(db, migrations.slice(0, 3)), 3);
  assert.equal(hasTrigger(raw), false);
  assert.equal(count(raw), 1);
  insertLegacyAuditRow(raw, PHARMACY); // possible again below version 4
  assert.equal(count(raw), 2);

  assert.deepEqual(await migrate(db, migrations), migrations.slice(3).map((m) => m.version));
  assert.equal(hasTrigger(raw), true);
  assert.equal(count(raw), 2);
  assert.throws(() => insertLegacyAuditRow(raw, PHARMACY), /audit_unsigned/);
});
