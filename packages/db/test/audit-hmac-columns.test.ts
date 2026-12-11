import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrate, migrations, rollbackTo, type MigrationDb } from "../src/index.ts";
import { allowUnlinkedAuditRows, insertRawAuditRow } from "./helpers/audit-rows.ts";

const PHARMACY = "00000000-0000-0000-0000-000000000001";
const HEX64 = "a1".repeat(32);

function open() {
  const raw = new DatabaseSync(":memory:");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  return { raw, db };
}

function addPharmacy(raw: DatabaseSync) {
  raw.exec(`INSERT INTO pharmacies (id,name,currency_code,created_at,updated_at) VALUES ('${PHARMACY}','P','YER',1,1)`);
}

function addEvent(raw: DatabaseSync, extra: Record<string, string | number | null> = {}) {
  insertRawAuditRow(raw, PHARMACY, extra);
}

test("0003 adds the three HMAC columns, all nullable", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  const cols = raw.prepare("PRAGMA table_info(audit_events)").all() as { name: string; type: string; notnull: number }[];
  for (const [name, type] of [["prev_hmac", "TEXT"], ["hmac", "TEXT"], ["hmac_version", "INTEGER"]] as const) {
    const col = cols.find((c) => c.name === name);
    assert.ok(col, `${name} is missing`);
    assert.equal(col.type, type);
    assert.equal(col.notnull, 0);
  }
});

test("upgrading keeps existing audit rows, unsigned (NULL)", async () => {
  const { raw, db } = open();
  await migrate(db, migrations.slice(0, 2));
  addPharmacy(raw);
  addEvent(raw);
  assert.deepEqual(await migrate(db, migrations), migrations.slice(2).map((m) => m.version)); // 3, then 4: old rows are not touched
  const row = raw.prepare("SELECT action, hmac, prev_hmac, hmac_version FROM audit_events").get()!;
  assert.equal(row["action"], "test");
  assert.equal(row["hmac"], null);
  assert.equal(row["prev_hmac"], null);
  assert.equal(row["hmac_version"], null);
  assert.equal(raw.prepare("PRAGMA integrity_check").get()!["integrity_check"], "ok");
});

test("a well-formed signed row is stored as given", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  addEvent(raw, { prev_hmac: null, hmac: HEX64, hmac_version: 1 });
  addEvent(raw, { prev_hmac: HEX64, hmac: "0f".repeat(32), hmac_version: 1 });
  const rows = raw.prepare("SELECT hmac, prev_hmac, hmac_version FROM audit_events ORDER BY seq").all();
  assert.equal(rows[1]!["prev_hmac"], rows[0]!["hmac"]);
});

test("malformed HMAC values are refused", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  allowUnlinkedAuditRows(raw); // this test is about the column CHECKs
  const bad: Record<string, string | number>[] = [
    { hmac: "abc" },
    { hmac: "A".repeat(64) },
    { hmac: `${"a".repeat(63)}g` },
    { hmac: "a".repeat(65) },
    { prev_hmac: "xyz" },
    { prev_hmac: "G".repeat(64) },
    { hmac_version: 0 },
    { hmac_version: -1 },
  ];
  // Since 0004 a row without hmac and hmac_version fails earlier (audit_unsigned), so the other column is always given here.
  for (const extra of bad) assert.throws(() => addEvent(raw, { hmac: HEX64, hmac_version: 1, ...extra }), /CHECK/, JSON.stringify(extra));
  assert.equal(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"], 0);
});

test("audit_events stays append-only after 0003 (signed rows cannot be edited or removed)", async () => {
  const { raw, db } = open();
  await migrate(db, migrations);
  addPharmacy(raw);
  addEvent(raw, { hmac: HEX64, hmac_version: 1 });
  assert.throws(() => raw.exec(`UPDATE audit_events SET hmac = '${"b2".repeat(32)}'`), /append_only/);
  assert.throws(() => raw.exec("UPDATE audit_events SET prev_hmac = NULL"), /append_only/);
  assert.throws(() => raw.exec("DELETE FROM audit_events"), /append_only/);
});

test("0003 has no down script: rolling back would erase the integrity chain", async () => {
  const { db } = open();
  await migrate(db, migrations);
  const m = migrations.find((x) => x.version === 3);
  assert.equal(m?.name, "audit_hmac_columns");
  assert.equal(m?.down, undefined);
  await assert.rejects(rollbackTo(db, migrations, 2), /cannot be rolled back/);
});
