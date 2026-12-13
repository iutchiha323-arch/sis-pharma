// Task 2.8.2.6.3: trigger audit_events_require_chain (migration 0004).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrate, migrations, rollbackTo, type AuditSigner, type MigrationDb } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { insertLegacyAuditRow, insertRawAuditRow, insertSignedAuditRow } from "./helpers/audit-rows.ts";

const A = "00000000-0000-0000-0000-000000000001";
const B = "00000000-0000-0000-0000-000000000002";
const HEX = "a1".repeat(32);
const signer: AuditSigner = { version: 1, sign: createHmacSigner("0123456789abcdef".repeat(4)) };
const CHAIN = "audit_events_require_chain";

async function open(upTo = migrations.length) {
  const raw = new DatabaseSync(":memory:");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  await migrate(db, migrations.slice(0, upTo));
  for (const id of [A, B]) raw.exec(`INSERT INTO pharmacies (id,name,currency_code,created_at,updated_at) VALUES ('${id}','P','YER',1,1)`);
  return { raw, db };
}
const count = (raw: DatabaseSync, p?: string) =>
  Number(raw.prepare(p ? "SELECT count(*) c FROM audit_events WHERE pharmacy_id = ?" : "SELECT count(*) c FROM audit_events").get(...(p ? [p] : []))!["c"]);
const hasChain = (raw: DatabaseSync) => raw.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'trigger' AND name = ?").get(CHAIN) !== undefined;
const signed = (seq: number, prev: string | null) => ({ seq, prev_hmac: prev, hmac: HEX, hmac_version: 1 });

test("a correct chain is accepted, per pharmacy, and rows of two pharmacies can interleave", async () => {
  const { raw } = await open();
  insertSignedAuditRow(raw, signer, A);
  insertSignedAuditRow(raw, signer, B);
  insertSignedAuditRow(raw, signer, A);
  insertSignedAuditRow(raw, signer, B);
  assert.equal(count(raw, A), 2);
  assert.equal(count(raw, B), 2);
});

test("the first row must have seq 1 and prev_hmac NULL", async () => {
  const { raw } = await open();
  assert.throws(() => insertRawAuditRow(raw, A, signed(2, null)), /audit_chain_broken/);
  assert.throws(() => insertRawAuditRow(raw, A, signed(1, HEX)), /audit_chain_broken/);
  assert.equal(count(raw), 0);
  insertRawAuditRow(raw, A, signed(1, null));
  assert.equal(count(raw), 1);
});

test("a duplicate or skipped seq is refused", async () => {
  const { raw } = await open();
  const first = insertSignedAuditRow(raw, signer, A);
  assert.throws(() => insertRawAuditRow(raw, A, signed(1, first.hmac)), /audit_chain_broken/); // duplicate
  assert.throws(() => insertRawAuditRow(raw, A, signed(3, first.hmac)), /audit_chain_broken/); // skipped
  assert.throws(() => insertRawAuditRow(raw, A, signed(2, HEX)), /audit_chain_broken/);    // right seq, wrong prev_hmac
  assert.equal(count(raw), 1);
  insertRawAuditRow(raw, A, signed(2, first.hmac));
  assert.equal(count(raw), 2);
});

test("a prev_hmac that is NULL or not the previous hmac is refused", async () => {
  const { raw } = await open();
  insertSignedAuditRow(raw, signer, A);
  assert.throws(() => insertRawAuditRow(raw, A, signed(2, null)), /audit_chain_broken/);
  assert.throws(() => insertRawAuditRow(raw, A, signed(2, "b2".repeat(32))), /audit_chain_broken/);
  assert.equal(count(raw), 1);
});

test("another pharmacy's hmac or seq does not count: each pharmacy has its own chain", async () => {
  const { raw } = await open();
  const a1 = insertSignedAuditRow(raw, signer, A);
  insertSignedAuditRow(raw, signer, A);
  assert.throws(() => insertRawAuditRow(raw, B, signed(1, a1.hmac)), /audit_chain_broken/); // B's first row cannot link to A
  assert.throws(() => insertRawAuditRow(raw, B, signed(3, null)), /audit_chain_broken/);   // B is not at A's seq
  assert.equal(count(raw, B), 0);
  insertRawAuditRow(raw, B, signed(1, null));
  assert.equal(count(raw, B), 1);
});

test("after an old unsigned row the first signed row has prev_hmac NULL and continues seq", async () => {
  const { raw, db } = await open(3);
  insertLegacyAuditRow(raw, A);
  insertLegacyAuditRow(raw, A);
  assert.deepEqual(await migrate(db, migrations), migrations.slice(3).map((m) => m.version));
  assert.throws(() => insertRawAuditRow(raw, A, signed(3, HEX)), /audit_chain_broken/);
  assert.throws(() => insertRawAuditRow(raw, A, signed(1, null)), /audit_chain_broken/);
  insertSignedAuditRow(raw, signer, A);
  insertSignedAuditRow(raw, signer, A);
  assert.deepEqual(raw.prepare("SELECT seq FROM audit_events ORDER BY seq").all().map((r) => r["seq"]), [1, 2, 3, 4]);
});

test("an unsigned row still ends with audit_unsigned, not audit_chain_broken", async () => {
  const { raw } = await open();
  insertSignedAuditRow(raw, signer, A);
  assert.throws(() => insertRawAuditRow(raw, A, { seq: 9 }), /audit_unsigned/);
  assert.throws(() => insertRawAuditRow(raw, A, { seq: 9, prev_hmac: HEX }), /audit_unsigned/);
});

test("INSERT OR REPLACE cannot overwrite a chain row", async () => {
  const { raw } = await open();
  const r = insertSignedAuditRow(raw, signer, A);
  assert.throws(
    () => raw.exec(`INSERT OR REPLACE INTO audit_events (id, pharmacy_id, seq, action, outcome, created_at, hmac, hmac_version) VALUES ('${r.id}', '${A}', 1, 'x', 'success', 1, '${HEX}', 1)`),
    /audit_chain_broken/,
  );
  assert.equal(count(raw), 1);
});

test("the error names the rule only and carries no row values", async () => {
  const { raw } = await open();
  try {
    insertRawAuditRow(raw, A, { ...signed(7, null), action: "secret.action.name", metadata: '{"k":"secret-value"}' });
    assert.fail("insert should have been refused");
  } catch (e) {
    assert.match(String((e as Error).message), /audit_chain_broken/);
    assert.doesNotMatch(String((e as Error).message), /secret/);
  }
});

test("down removes both triggers and keeps every audit row; up again restores the chain guard", async () => {
  const { raw, db } = await open();
  insertSignedAuditRow(raw, signer, A);
  assert.equal(hasChain(raw), true);
  await rollbackTo(db, migrations, 3);
  assert.equal(hasChain(raw), false);
  assert.equal(count(raw), 1);
  insertRawAuditRow(raw, A, { seq: 9 }); // anything goes below version 4
  assert.deepEqual(await migrate(db, migrations), migrations.slice(3).map((m) => m.version));
  assert.equal(hasChain(raw), true);
  assert.equal(count(raw), 2);
  assert.throws(() => insertRawAuditRow(raw, A, signed(3, HEX)), /audit_chain_broken/);
});
