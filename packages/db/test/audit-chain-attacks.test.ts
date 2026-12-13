// Task 2.8.2.6.5. Attacks by hand-written SQL against audit_events: each one must be refused by the database itself
// (migration 0004), with the connection set up exactly as every connection must be (recursive_triggers ON, see 0001).
// Also: down then up again, and the limits that 0004 does NOT cover (verified by 2.8.3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { migrate, migrations, openStorage, rollbackTo, type AuditSigner, type MigrationDb, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { insertSignedAuditRow } from "./helpers/audit-rows.ts";

const A = "00000000-0000-0000-0000-000000000001";
const B = "00000000-0000-0000-0000-000000000002";
const H1 = "a1".repeat(32);
const H2 = "b2".repeat(32);
const signer: AuditSigner = { version: 1, sign: createHmacSigner("0123456789abcdef".repeat(4)) };
const COLUMNS = "id, pharmacy_id, seq, action, outcome, created_at, prev_hmac, hmac, hmac_version";
type Row = Record<string, string | number | null>;

async function open() {
  const raw = new DatabaseSync(":memory:");
  const db: MigrationDb = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql) => raw.prepare(sql).all() as Record<string, unknown>[],
  };
  await migrate(db, migrations); // also sets PRAGMA recursive_triggers = ON on this connection
  for (const id of [A, B]) raw.exec(`INSERT INTO pharmacies (id,name,currency_code,created_at,updated_at) VALUES ('${id}','P','YER',1,1)`);
  return { raw, db };
}
const values = (id: string, pharmacy: string, seq: number, prev: string | null, hmac: string | null = H1) =>
  `('${id}', '${pharmacy}', ${seq}, 'x', 'success', 1, ${prev === null ? "NULL" : `'${prev}'`}, ${hmac === null ? "NULL" : `'${hmac}'`}, ${hmac === null ? "NULL" : 1})`;
const insert = (head: string, ...rows: string[]) => `${head} audit_events (${COLUMNS}) VALUES ${rows.join(", ")}`;
const idn = (n: number) => `cccccccc-0000-0000-0000-${String(n).padStart(12, "0")}`;
const snapshot = (raw: DatabaseSync): string => JSON.stringify(raw.prepare("SELECT * FROM audit_events ORDER BY pharmacy_id, seq").all());

/** Runs every statement, asserts each is refused with `message`, and that nothing in the table changed. */
function refused(raw: DatabaseSync, message: RegExp, statements: Record<string, string>): void {
  const before = snapshot(raw);
  for (const [name, sql] of Object.entries(statements)) assert.throws(() => raw.exec(sql), message, name);
  assert.equal(snapshot(raw), before, "the table must be unchanged");
}

test("storage connections turn recursive_triggers ON (the guards depend on it)", async () => {
  const raw = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { raw.exec(sql); },
    all: async (sql, p = []) => raw.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(raw.prepare(sql).run(...p).changes) }),
    close: async () => raw.close(),
  };
  await openStorage(driver);
  assert.equal(raw.prepare("PRAGMA recursive_triggers").get()!["recursive_triggers"], 1);
});

test("attack: a duplicate seq (with a copied hmac, with a fresh one, in OR REPLACE / OR IGNORE form)", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  const r2 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /audit_chain_broken/, {
    "same seq as the last row": insert("INSERT INTO", values(idn(1), A, 2, r1.hmac, r2.hmac)),
    "same seq as the first row": insert("INSERT INTO", values(idn(2), A, 1, null, r1.hmac)),
    "or replace": insert("INSERT OR REPLACE INTO", values(idn(3), A, 2, r1.hmac)),
    "or ignore": insert("INSERT OR IGNORE INTO", values(idn(4), A, 2, r1.hmac)),
  });
});

test("attack: a skipped or backwards seq, or one that is zero or negative", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /audit_chain_broken|CHECK/, {
    "gap of one": insert("INSERT INTO", values(idn(1), A, 3, r1.hmac)),
    "far ahead": insert("INSERT INTO", values(idn(2), A, 1_000_000, r1.hmac)),
    "zero": insert("INSERT INTO", values(idn(3), A, 0, r1.hmac)),
    "negative": insert("INSERT INTO", values(idn(4), A, -1, r1.hmac)),
  });
});

test("attack: a wrong prev_hmac (NULL, random, the hmac of an older row, a copy of the row's own hmac)", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  const r2 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /audit_chain_broken/, {
    "NULL": insert("INSERT INTO", values(idn(1), A, 3, null)),
    "random": insert("INSERT INTO", values(idn(2), A, 3, H2)),
    "older row's hmac (skips r2)": insert("INSERT INTO", values(idn(3), A, 3, r1.hmac)),
    "its own hmac": insert("INSERT INTO", values(idn(4), A, 3, H1, H1)),
  });
  raw.exec(insert("INSERT INTO", values(idn(5), A, 3, r2.hmac))); // the honest link is still accepted
  assert.equal(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"], 3);
});

test("attack: rows of another pharmacy (its chain is its own: no borrowed seq, no borrowed prev_hmac)", async () => {
  const { raw } = await open();
  const a1 = insertSignedAuditRow(raw, signer, A);
  const a2 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /audit_chain_broken/, {
    "B continues A's seq": insert("INSERT INTO", values(idn(1), B, 3, a2.hmac)),
    "B starts at 1 but links to A": insert("INSERT INTO", values(idn(2), B, 1, a1.hmac)),
    "B starts at 2": insert("INSERT INTO", values(idn(3), B, 2, null)),
  });
  insertSignedAuditRow(raw, signer, B); // B's own chain starts normally
  refused(raw, /audit_chain_broken/, {
    "A links to B's last hmac": insert("INSERT INTO", values(idn(4), A, 3, (raw.prepare("SELECT hmac FROM audit_events WHERE pharmacy_id = ?").get(B) as Row)["hmac"] as string)),
  });
});

test("attack: one statement with several rows is all or nothing (a bad row in the middle or at the end)", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /audit_chain_broken/, {
    "good, then bad": insert("INSERT INTO", values(idn(1), A, 2, r1.hmac, H1), values(idn(2), A, 9, H1, H2)),
    "bad, then good": insert("INSERT INTO", values(idn(3), A, 5, r1.hmac, H1), values(idn(4), A, 6, H1, H2)),
  });
  // a correct two-row statement is accepted and each row links to the one before it
  raw.exec(insert("INSERT INTO", values(idn(5), A, 2, r1.hmac, H1), values(idn(6), A, 3, H1, H2)));
  assert.equal(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"], 3);
});

test("attack: overwrite or edit by id (REPLACE, upsert, UPDATE, seq swap, DELETE) is refused", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  const r2 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /append_only|audit_chain_broken/, {
    "replace an old row by id with a new tail row": insert("INSERT OR REPLACE INTO", values(r1.id, A, 3, r2.hmac)),
    "upsert on id": `${insert("INSERT INTO", values(r2.id, A, 3, r2.hmac))} ON CONFLICT(id) DO UPDATE SET action = 'hacked'`,
    "update the action": `UPDATE audit_events SET action = 'hacked' WHERE id = '${r1.id}'`,
    "update hmac": `UPDATE audit_events SET hmac = '${H2}' WHERE id = '${r2.id}'`,
    "swap two seq": `UPDATE audit_events SET seq = seq + 10`,
    "delete the last row": `DELETE FROM audit_events WHERE id = '${r2.id}'`,
    "delete the first row": `DELETE FROM audit_events WHERE id = '${r1.id}'`,
    "delete everything": `DELETE FROM audit_events`,
  });
});

test("attack: unsigned rows, or half signed ones, still end with audit_unsigned", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  refused(raw, /audit_unsigned/, {
    "no hmac": insert("INSERT INTO", values(idn(1), A, 2, r1.hmac, null)),
    "hmac without version": `INSERT INTO audit_events (id, pharmacy_id, seq, action, outcome, created_at, prev_hmac, hmac) VALUES ('${idn(2)}', '${A}', 2, 'x', 'success', 1, '${r1.hmac}', '${H1}')`,
    "version without hmac": `INSERT INTO audit_events (id, pharmacy_id, seq, action, outcome, created_at, prev_hmac, hmac_version) VALUES ('${idn(3)}', '${A}', 2, 'x', 'success', 1, '${r1.hmac}', 1)`,
  });
});

test("down then up again: rows stay, the guards come back, and the next honest row still continues the chain", async () => {
  const { raw, db } = await open();
  insertSignedAuditRow(raw, signer, A);
  await rollbackTo(db, migrations, 3);
  raw.exec(insert("INSERT INTO", values(idn(1), A, 9, H2, H1))); // below version 4 nothing stops a forged row
  assert.deepEqual(await migrate(db, migrations), migrations.slice(3).map((m) => m.version));
  assert.equal(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"], 2); // nothing was lost or changed
  assert.throws(() => raw.exec(insert("INSERT INTO", values(idn(2), A, 3, H1))), /audit_chain_broken/); // guard is back
  assert.throws(() => raw.exec(insert("INSERT INTO", values(idn(3), A, 10, null, null))), /audit_unsigned/);
  raw.exec(insert("INSERT INTO", values(idn(4), A, 10, H1, H2))); // continues the forged tail: the gap stays visible for 2.8.3
  assert.equal(raw.prepare("SELECT max(seq) m FROM audit_events").get()!["m"], 10);
  // a second round trip is harmless
  await rollbackTo(db, migrations, 3);
  assert.deepEqual(await migrate(db, migrations), migrations.slice(3).map((m) => m.version));
  assert.equal(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"], 3);
});

test("KNOWN LIMIT (checked by 2.8.3, not by 0004): the database cannot tell a wrong hmac VALUE when the links are right", async () => {
  const { raw } = await open();
  const r1 = insertSignedAuditRow(raw, signer, A);
  raw.exec(insert("INSERT INTO", values(idn(1), A, 2, r1.hmac, H2))); // right seq and prev_hmac, made-up hmac: accepted here
  assert.equal(raw.prepare("SELECT count(*) c FROM audit_events").get()!["c"], 2);
  // The key is outside the database, so only the verification of 2.8.3 can recompute the hmac and find this row.
});
