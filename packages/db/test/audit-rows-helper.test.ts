// Task 2.8.2.6.1. The shared helper for hand-written audit rows behaves exactly like the production writer.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  canonicalAuditText, migrate, migrations, openStorage, type AuditRowFields, type AuditSigner, type MigrationDb, type SqlDriver,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { allowUnlinkedAuditRows, allowUnsignedAuditRows, insertLegacyAuditRow, insertRawAuditRow, insertSignedAuditRow } from "./helpers/audit-rows.ts";

const KEY = "0123456789abcdef".repeat(4);
const sign = createHmacSigner(KEY);
const signer: AuditSigner = { version: 2, sign };
type Row = Record<string, string | number | null>;

async function open() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage = await openStorage(driver, { audit: signer });
  const rows = (pharmacyId: string) => db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as Row[];
  return { db, storage, rows };
}

/** Independent check: recomputes every link and every HMAC from the stored columns. */
function assertChain(rows: Row[]): void {
  let prev: string | null = null;
  let seq = 0;
  for (const r of rows) {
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

test("raw rows: defaults, seq counts per pharmacy, given columns win, ids are unique", async () => {
  const { db, storage, rows } = await open();
  const a = await storage.createPharmacy({ name: "A", currency_code: "YER" });
  const b = await storage.createPharmacy({ name: "B", currency_code: "YER" });
  allowUnsignedAuditRows(db); // these raw rows are unsigned: recreate the state before 0004
  const r1 = insertRawAuditRow(db, a);
  const r2 = insertRawAuditRow(db, a, { action: "custom", outcome: "denied" });
  const r3 = insertRawAuditRow(db, b);
  assert.deepEqual([r1.seq, r2.seq, r3.seq], [1, 2, 1]);
  assert.equal(new Set([r1.id, r2.id, r3.id]).size, 3);
  assert.equal(r1.id.length, 36);
  const all = rows(a);
  assert.equal(all[0]!["action"], "test");
  assert.equal(all[1]!["action"], "custom");
  assert.equal(all[1]!["outcome"], "denied");
  assert.equal(all[0]!["hmac"], null);
});

test("raw rows are explicit: they can carry any given hmac columns and an explicit id and seq", async () => {
  const { db, storage, rows } = await open();
  const a = await storage.createPharmacy({ name: "A", currency_code: "YER" });
  const hex = "a1".repeat(32);
  allowUnlinkedAuditRows(db); // seq 5 as a first row does not continue a chain
  insertRawAuditRow(db, a, { id: "00000000-0000-0000-0000-0000000000ff", seq: 5, hmac: hex, hmac_version: 1 });
  const r = rows(a)[0]!;
  assert.equal(r["id"], "00000000-0000-0000-0000-0000000000ff");
  assert.equal(r["seq"], 5);
  assert.equal(r["hmac"], hex);
  assert.equal(r["prev_hmac"], null);
});

test("raw rows work on a database that is still at schema version 2 (no hmac columns yet)", async () => {
  const raw = new DatabaseSync(":memory:");
  const db: MigrationDb = { exec: async (sql) => { raw.exec(sql); }, all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[] };
  await migrate(db, migrations.slice(0, 2));
  const p = "00000000-0000-0000-0000-000000000001";
  raw.exec(`INSERT INTO pharmacies (id,name,currency_code,created_at,updated_at) VALUES ('${p}','P','YER',1,1)`);
  insertRawAuditRow(raw, p);
  insertLegacyAuditRow(raw, p);
  assert.equal(raw.prepare("SELECT count(*) AS c FROM audit_events").get()!["c"], 2);
});

test("legacy rows are unsigned and keep the seq they are given", async () => {
  const { db, storage, rows } = await open();
  const a = await storage.createPharmacy({ name: "A", currency_code: "YER" });
  allowUnsignedAuditRows(db); // legacy rows only exist from before 0004
  insertLegacyAuditRow(db, a, { seq: 1 });
  insertLegacyAuditRow(db, a);
  const all = rows(a);
  assert.deepEqual(all.map((r) => r["seq"]), [1, 2]);
  assert.equal(all[0]!["action"], "old.event");
  for (const r of all) assert.deepEqual([r["hmac"], r["prev_hmac"], r["hmac_version"]], [null, null, null]);
});

test("signed rows form a valid chain with the signer's version, independently per pharmacy", async () => {
  const { db, storage, rows } = await open();
  const a = await storage.createPharmacy({ name: "A", currency_code: "YER" });
  const b = await storage.createPharmacy({ name: "B", currency_code: "YER" });
  insertSignedAuditRow(db, signer, a);
  insertSignedAuditRow(db, signer, b, { action: "b.first" });
  insertSignedAuditRow(db, signer, a, { action: "a.second", outcome: "failure", metadata: '{"k":"é"}', entity_type: "sale", entity_id: "s-1", created_at: 77 });
  const last = insertSignedAuditRow(db, signer, a);
  assertChain(rows(a));
  assertChain(rows(b));
  assert.equal(rows(a).length, 3);
  assert.equal(rows(a)[1]!["metadata"], '{"k":"é"}');
  assert.equal(rows(a)[2]!["hmac_version"], 2);
  assert.equal(last.seq, 3);
  assert.equal(rows(a)[1]!["prev_hmac"], rows(a)[0]!["hmac"]);
  assert.equal(rows(b)[0]!["prev_hmac"], null);
});

test("signed rows continue the chain of tx.audit() and tx.audit() continues theirs (same format as production)", async () => {
  const { db, storage, rows } = await open();
  const a = await storage.createPharmacy({ name: "A", currency_code: "YER" });
  const scope = { pharmacyId: a, system: true as const };
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.one" }));
  insertSignedAuditRow(db, signer, a, { action: "test.two" });
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.three" }));
  insertSignedAuditRow(db, signer, a, { action: "test.four" });
  const all = rows(a);
  assert.deepEqual(all.map((r) => r["action"]), ["test.one", "test.two", "test.three", "test.four"]);
  assertChain(all);
});
