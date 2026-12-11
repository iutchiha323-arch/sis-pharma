// Task 2.8.3.4. Attack tests across the storage layer: the real storage writes the chain (tx.audit), the attacker then works
// on the raw database file (the append-only and 0004 triggers are dropped on his connection, foreign keys off) and
// storage.verifyAuditChain must find it. Test only: the checkpoint store is an in-memory fake, the keys are fixed.
// What is covered: changing ANY column, deleting rows (first, middle, range, last, all), forged rows (wrong key, made-up
// hmac, unknown key version, unsigned), replacing the tail, stripping signatures, reordering, opening with another key,
// and the limits that no check can close (marked KNOWN LIMIT: they are what the key's safe storage, task 2.9.1, must protect).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  openStorage, type AuditCheckpointStore, type AuditSigner, type AuditVerification, type SqlDriver, type Storage, type StorageOptions,
} from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { insertSignedAuditRow } from "./helpers/audit-rows.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const KEY1 = "0123456789abcdef".repeat(4);
const KEY2 = "fedcba9876543210".repeat(4);
const mk = (version: number, key: string): AuditSigner => ({ version, sign: createHmacSigner(key) });
const S1 = mk(1, KEY1);
const S2 = mk(2, KEY2);
const WRONG_SAME_VERSION = mk(1, KEY2); // another key under the version the rows carry
const H2 = "b2".repeat(32);
const GHOST = "ffffffff-0000-0000-0000-00000000000f"; // an id that exists nowhere (foreign keys are off for the attacker)
const NEW_ID = "dddddddd-0000-0000-0000-000000000001";

const driverOf = (db: DatabaseSync): SqlDriver => ({
  exec: async (sql) => { db.exec(sql); },
  all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
  run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
  close: async () => undefined,
});

/** In-memory fake of the platform store (SecureStore on Android). */
function memoryStore() {
  const values = new Map<string, string>();
  const store: AuditCheckpointStore = {
    get: async (id) => values.get(id) ?? null,
    set: async (id, v) => { values.set(id, v); },
  };
  return { store, values };
}

/** A real storage over an in-memory database, with a checkpoint store and `n` events of its own after the first-run setup. */
async function setup(n = 8, withStore = true) {
  const mem = memoryStore();
  const db = new DatabaseSync(":memory:");
  const failures: string[] = [];
  const options: StorageOptions = {
    now: () => 1_000, audit: S1, ...(withStore ? { auditCheckpoints: mem.store } : {}), onAuditFailure: (e) => failures.push(e.message),
  };
  const storage: Storage = await openStorage(driverOf(db), options);
  const { pharmacyId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "O", password_hash: HASH }, access: DEFAULT_ACCESS_CATALOG,
  });
  const sys = { pharmacyId, system: true as const };
  const events = async (count: number) => {
    for (let i = 0; i < count; i++) {
      await storage.transaction(sys, (tx) => tx.audit({ action: `test.n${i}`, entityType: "thing", entityId: `id-${i}`, metadata: { n: i } }));
    }
  };
  await events(n);
  /** What an attacker with the file does: no triggers, no foreign keys. */
  const tamper = (sql: string, ...params: (string | number | null)[]) => {
    db.exec("PRAGMA foreign_keys = OFF");
    for (const t of ["audit_events_no_update", "audit_events_no_delete", "audit_events_require_signature", "audit_events_require_chain"]) db.exec(`DROP TRIGGER IF EXISTS ${t}`);
    db.prepare(sql).run(...params);
  };
  const rows = () => db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as Record<string, string | number | null>[];
  const seqs = () => rows().map((r) => Number(r["seq"]));
  const last = () => rows().at(-1)!;
  const count = () => rows().length;
  const verify = (o: { batchSize?: number; maxIssues?: number } = {}): Promise<AuditVerification> => storage.verifyAuditChain(sys, { maxIssues: 1000, ...o });
  return { db, storage, pharmacyId, sys, events, tamper, rows, seqs, last, count, verify, failures, ...mem };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const codes = (r: AuditVerification): string[] => [...new Set(r.issues.map((i) => i.code))].sort();
const insertRow = (c: Ctx, row: Record<string, string | number | null>) => {
  const keys = Object.keys(row);
  c.tamper(`INSERT INTO audit_events (${keys.join(",")}) VALUES (${keys.map(() => "?").join(",")})`, ...keys.map((k) => row[k]!));
};

// ---------------------------------------------------------------------------------------------------------------------
// 1. Changing a column
// ---------------------------------------------------------------------------------------------------------------------

/** Every column that is signed, changed to another valid value (or to NULL). One change must give exactly one finding, at that row. */
const SIGNED_CHANGES: [string, string | number | null][] = [
  ["id", NEW_ID],
  ["user_id", GHOST], ["created_by", GHOST], ["origin_device_id", GHOST],
  ["action", "x.forged"], ["outcome", "denied"], ["created_at", 999_999],
  ["entity_type", "other"], ["entity_id", "id-forged"], ["metadata", '{"n":-1}'],
  ["entity_type", null], ["entity_id", null], ["metadata", null],
];

test("changing any signed column of a row in the middle is found at that row, once, for every batch size", async () => {
  for (const [column, value] of SIGNED_CHANGES) {
    const c = await setup(8);
    const victim = c.seqs()[4]!;
    c.tamper(`UPDATE audit_events SET ${column} = ? WHERE pharmacy_id = ? AND seq = ?`, value, c.pharmacyId, victim);
    for (const batchSize of [1, 3, 1000]) {
      const r = await c.verify({ batchSize });
      const label = `${column} -> ${value} (batch ${batchSize})`;
      assert.equal(r.ok, false, label);
      assert.deepEqual(r.firstIssue && { code: r.firstIssue.code, seq: r.firstIssue.seq }, { code: "hmac_invalid", seq: victim }, label);
      assert.equal(r.issuesTotal, 1, label);
    }
  }
});

test("changing a column of the FIRST row and of the LAST row is found there too", async () => {
  for (const which of ["first", "last"] as const) {
    const c = await setup(6);
    const victim = which === "first" ? c.seqs()[0]! : c.seqs().at(-1)!;
    c.tamper("UPDATE audit_events SET action = 'x.forged' WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, victim);
    const r = await c.verify();
    assert.equal(r.ok, false, which);
    assert.deepEqual([r.firstIssue?.code, r.firstIssue?.seq, r.issuesTotal], ["hmac_invalid", victim, 1], which);
  }
});

test("changing `hmac` itself: the row is invalid and the row after it no longer links to it", async () => {
  const c = await setup(8);
  const victim = c.seqs()[4]!;
  c.tamper("UPDATE audit_events SET hmac = ? WHERE pharmacy_id = ? AND seq = ?", H2, c.pharmacyId, victim);
  const r = await c.verify();
  assert.equal(r.ok, false);
  assert.deepEqual(r.issues.map((i) => [i.code, i.seq]), [["hmac_invalid", victim], ["prev_hmac_mismatch", victim + 1]]);
});

test("changing `prev_hmac` (to a random value, to NULL, to the hmac of an older row) is found at that row", async () => {
  const c0 = await setup(8);
  const older = c0.rows()[2]!["hmac"] as string;
  for (const value of [H2, null, older]) {
    const c = await setup(8);
    const victim = c.seqs()[4]!;
    c.tamper("UPDATE audit_events SET prev_hmac = ? WHERE pharmacy_id = ? AND seq = ?", value === older ? (c.rows()[2]!["hmac"] as string) : value, c.pharmacyId, victim);
    const r = await c.verify();
    assert.equal(r.ok, false, String(value));
    assert.deepEqual(codes(r), ["hmac_invalid", "prev_hmac_mismatch"], String(value)); // the link is wrong AND the signed text changed
    assert.ok(r.issues.every((i) => i.seq === victim), String(value));
  }
});

test("changing `seq`: forward (a gap), backwards (a duplicate position) and by swapping two rows", async () => {
  const forward = await setup(8);
  const v = forward.seqs()[4]!;
  forward.tamper("UPDATE audit_events SET seq = seq + 1000 WHERE pharmacy_id = ? AND seq = ?", forward.pharmacyId, v);
  const f = await forward.verify();
  assert.equal(f.ok, false);
  assert.equal(f.firstIssue?.code, "seq_gap");
  assert.equal(f.firstIssue?.seq, v + 1);

  const swap = await setup(8);
  const [a, b] = [swap.seqs()[3]!, swap.seqs()[4]!];
  swap.tamper("UPDATE audit_events SET seq = 100000 WHERE pharmacy_id = ? AND seq = ?", swap.pharmacyId, a); // three steps: seq is UNIQUE
  swap.tamper("UPDATE audit_events SET seq = ? WHERE pharmacy_id = ? AND seq = ?", a, swap.pharmacyId, b);
  swap.tamper("UPDATE audit_events SET seq = ? WHERE pharmacy_id = ? AND seq = 100000", b, swap.pharmacyId);
  const s = await swap.verify();
  assert.equal(s.ok, false);
  assert.ok(s.issues.some((i) => i.code === "hmac_invalid" && i.seq === a), "the row now at the first position was signed for another seq");
  assert.ok(s.issues.some((i) => i.code === "hmac_invalid" && i.seq === b));
  assert.ok(s.issues.some((i) => i.code === "prev_hmac_mismatch"));
});

test("changing `hmac_version`: an unknown version is reported; a known one still fails because the version is signed", async () => {
  const c = await setup(8);
  const victim = c.seqs()[4]!;
  c.tamper("UPDATE audit_events SET hmac_version = 2 WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, victim);
  const unknown = await c.verify();
  assert.equal(unknown.ok, false);
  assert.deepEqual(unknown.issues.map((i) => [i.code, i.seq]), [["unknown_key_version", victim]]);
  // a storage that knows version 2 (another key): the row is checked with THAT key and does not pass
  const both = await openStorage(driverOf(c.db), { audit: S1, auditVerifiers: [S2] });
  const known = await both.verifyAuditChain(c.sys, { maxIssues: 1000 });
  assert.equal(known.ok, false);
  assert.deepEqual(known.issues.map((i) => [i.code, i.seq]), [["hmac_invalid", victim]]);
});

test("changing `pharmacy_id`: moving a row to another pharmacy breaks BOTH chains", async () => {
  const c = await setup(8);
  const otherId = await c.storage.createPharmacy({ name: "Q", currency_code: "YER" });
  const victim = c.seqs()[4]!;
  c.tamper("UPDATE audit_events SET pharmacy_id = ? WHERE pharmacy_id = ? AND seq = ?", otherId, c.pharmacyId, victim);
  const mine = await c.verify();
  assert.equal(mine.ok, false);
  assert.equal(mine.firstIssue?.code, "seq_gap");
  const theirs = await c.storage.verifyAuditChain({ pharmacyId: otherId, system: true }, { maxIssues: 1000 });
  assert.equal(theirs.ok, false, "a borrowed row cannot start another pharmacy's chain");
  assert.ok(theirs.issues.some((i) => i.code === "hmac_invalid"), "pharmacy_id is part of the signed text");
});

test("a signature stripped from one row in the middle (hmac, prev_hmac and version set to NULL)", async () => {
  const c = await setup(8);
  const victim = c.seqs()[4]!;
  c.tamper("UPDATE audit_events SET hmac = NULL, prev_hmac = NULL, hmac_version = NULL WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, victim);
  const r = await c.verify();
  assert.equal(r.ok, false);
  assert.deepEqual(r.firstIssue && { code: r.firstIssue.code, seq: r.firstIssue.seq }, { code: "unsigned_after_signed", seq: victim });
  assert.ok(r.issues.some((i) => i.code === "prev_hmac_mismatch" && i.seq === victim + 1), "the next row points to a signature that is gone");
});

test("KNOWN LIMIT: `row_version` is not signed (the table is append-only, it never leaves 1); the chain does not notice it", async () => {
  const c = await setup(6);
  c.tamper("UPDATE audit_events SET row_version = 7 WHERE pharmacy_id = ?", c.pharmacyId);
  const r = await c.verify();
  assert.equal(r.ok, true);
  assert.equal(r.issuesTotal, 0); // nothing the application reads as audit content depends on it; see audit-canonical.ts
});

test("sweep: changing each row in turn is found exactly at that row, across batch sizes; putting it back makes the log ok again", async () => {
  const c = await setup(24);
  for (const row of c.rows()) {
    const seq = Number(row["seq"]);
    c.tamper("UPDATE audit_events SET action = ? WHERE pharmacy_id = ? AND seq = ?", "x.forged", c.pharmacyId, seq);
    for (const batchSize of [1, 5, 1000]) {
      const r = await c.verify({ batchSize });
      assert.deepEqual([r.ok, r.firstIssue?.code, r.firstIssue?.seq, r.issuesTotal], [false, "hmac_invalid", seq, 1], `seq ${seq} batch ${batchSize}`);
    }
    c.tamper("UPDATE audit_events SET action = ? WHERE pharmacy_id = ? AND seq = ?", row["action"]!, c.pharmacyId, seq);
  }
  const back = await c.verify({ batchSize: 4 });
  assert.deepEqual([back.ok, back.checkpoint, back.issuesTotal], [true, "match", 0]);
});

// ---------------------------------------------------------------------------------------------------------------------
// 2. Deleting rows
// ---------------------------------------------------------------------------------------------------------------------

test("a row deleted from the start, the middle or in a range is a gap and a broken link", async () => {
  for (const [name, from, to] of [["first", 0, 0], ["middle", 4, 4], ["range of three", 3, 5]] as const) {
    const c = await setup(8);
    const all = c.seqs();
    c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq BETWEEN ? AND ?", c.pharmacyId, all[from]!, all[to]!);
    for (const batchSize of [2, 1000]) {
      const r = await c.verify({ batchSize });
      assert.equal(r.ok, false, name);
      assert.deepEqual(r.firstIssue && { code: r.firstIssue.code, seq: r.firstIssue.seq }, { code: "seq_gap", seq: all[to + 1]! }, `${name} batch ${batchSize}`);
      assert.ok(r.issues.some((i) => i.code === "prev_hmac_mismatch" && i.seq === all[to + 1]), name);
      assert.equal(r.issuesTotal, 2, `${name}: the gap and the link, nothing else`);
    }
  }
});

test("sweep: deleting each row in turn is found; the last row is found by the checkpoint; putting each back makes the log ok", async () => {
  const c = await setup(14);
  const originals = c.rows();
  for (let i = 0; i < originals.length; i++) {
    const row = originals[i]!;
    const seq = Number(row["seq"]);
    c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, seq);
    const r = await c.verify({ batchSize: 4 });
    assert.equal(r.ok, false, `seq ${seq}`);
    if (i === originals.length - 1) assert.deepEqual([r.issuesTotal, r.checkpoint], [0, "tail_missing"], "the end: only the checkpoint sees it");
    else assert.deepEqual([r.firstIssue?.code, r.firstIssue?.seq], ["seq_gap", seq + 1], `seq ${seq}`);
    insertRow(c, row);
  }
  const back = await c.verify({ batchSize: 4 });
  assert.deepEqual([back.ok, back.checkpoint, back.checked], [true, "match", originals.length]);
});

test("the end of the log cut off: the chain is intact, the checkpoint says tail_missing (one row, several, everything)", async () => {
  for (const keep of [7, 3, 0]) {
    const c = await setup(8);
    const all = c.seqs();
    const top = all.at(-1)!;
    c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?", c.pharmacyId, keep === 0 ? 0 : all[keep - 1]!);
    const r = await c.verify();
    assert.equal(r.issuesTotal, 0, `keep ${keep}: the chain alone cannot see it`);
    assert.equal(r.checkpoint, "tail_missing", `keep ${keep}`);
    assert.equal(r.ok, false, `keep ${keep}`);
    assert.equal(r.lastSeq, keep === 0 ? 0 : all[keep - 1]!);
    assert.ok(top > r.lastSeq);
  }
});

test("through the storage API an event cannot be changed, removed or inserted by hand; each attempt is only recorded as a failure event", async () => {
  const c = await setup(4);
  const before = c.rows();
  const id = String(before[2]!["id"]);
  await assert.rejects(c.storage.transaction(c.sys, (tx) => tx.update("audit_events", id, { action: "x.forged" })));
  await assert.rejects(c.storage.transaction(c.sys, (tx) => tx.remove("audit_events", id)));
  await assert.rejects(c.storage.transaction(c.sys, (tx) => tx.insert("audit_events", { seq: 99, action: "x.forged", outcome: "success", created_at: 1 })));
  const after = c.rows();
  assert.equal(JSON.stringify(after.slice(0, before.length)), JSON.stringify(before), "no existing row changed");
  assert.deepEqual(after.slice(before.length).map((r) => [r["action"], r["outcome"]]), Array(3).fill(["operation.failed", "failure"]));
  assert.ok(!after.some((r) => r["action"] === "x.forged"));
  const r = await c.verify();
  assert.deepEqual([r.ok, r.checkpoint, r.issuesTotal], [true, "match", 0]);
});

// ---------------------------------------------------------------------------------------------------------------------
// 3. Forged rows
// ---------------------------------------------------------------------------------------------------------------------

test("a forged row appended: signed with a wrong key, with a made-up hmac, with an unknown version, or unsigned", async () => {
  const cases: [string, (c: Ctx) => void, string][] = [
    ["wrong key, same version", (c) => { insertSignedAuditRow(c.db, WRONG_SAME_VERSION, c.pharmacyId, { action: "x.forged" }); }, "hmac_invalid"],
    ["made-up hmac", (c) => {
      const l = c.last();
      insertRow(c, { id: NEW_ID, pharmacy_id: c.pharmacyId, seq: Number(l["seq"]) + 1, action: "x.forged", outcome: "success", created_at: 1, prev_hmac: l["hmac"]!, hmac: H2, hmac_version: 1 });
    }, "hmac_invalid"],
    ["unknown version", (c) => { insertSignedAuditRow(c.db, mk(9, KEY2), c.pharmacyId, { action: "x.forged" }); }, "unknown_key_version"],
    ["unsigned", (c) => { insertRow(c, { id: NEW_ID, pharmacy_id: c.pharmacyId, seq: Number(c.last()["seq"]) + 1, action: "x.forged", outcome: "success", created_at: 1 }); }, "unsigned_after_signed"],
  ];
  for (const [name, forge, code] of cases) {
    const c = await setup(6);
    const top = Number(c.last()["seq"]);
    c.tamper("SELECT 1"); // drops the guards on this connection
    forge(c);
    const r = await c.verify();
    assert.equal(r.ok, false, name);
    assert.deepEqual(r.firstIssue && { code: r.firstIssue.code, seq: r.firstIssue.seq }, { code, seq: top + 1 }, name);
    assert.equal(r.issuesTotal, 1, name);
  }
});

test("a row in the middle replaced by a forged one with the right links but the wrong key", async () => {
  const c = await setup(8);
  const all = c.rows();
  const victim = all[4]!;
  c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, victim["seq"]!);
  // the same position, the right prev_hmac, another content, and a made-up signature (the real key is not known to him)
  insertRow(c, { ...victim, action: "x.forged", hmac: H2 });
  const r = await c.verify();
  assert.equal(r.ok, false);
  assert.deepEqual(r.issues.map((i) => [i.code, i.seq]), [["hmac_invalid", victim["seq"]], ["prev_hmac_mismatch", Number(victim["seq"]) + 1]]);
});

// ---------------------------------------------------------------------------------------------------------------------
// 4. Replacing the tail, stripping the whole log
// ---------------------------------------------------------------------------------------------------------------------

test("the tail replaced by rows signed with the WRONG key (shorter, same length, longer): the chain finds them", async () => {
  for (const forgedCount of [1, 3, 5]) {
    const c = await setup(8);
    const all = c.seqs();
    const cutAfter = all[all.length - 4]!; // the last three rows go
    c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?", c.pharmacyId, cutAfter);
    for (let i = 0; i < forgedCount; i++) insertSignedAuditRow(c.db, WRONG_SAME_VERSION, c.pharmacyId, { action: `x.forged${i}` });
    const r = await c.verify();
    assert.equal(r.ok, false, `forged ${forgedCount}`);
    assert.deepEqual([r.firstIssue?.code, r.firstIssue?.seq], ["hmac_invalid", cutAfter + 1], `forged ${forgedCount}`);
    assert.equal(r.issuesTotal, forgedCount, "every forged row is reported");
  }
});

test("the tail replaced by rows signed with the RIGHT key (the key leaked, the store did not): the checkpoint finds it", async () => {
  for (const forgedCount of [1, 3, 6]) { // shorter than, equal to and longer than the original tail
    const c = await setup(8);
    const all = c.seqs();
    const cutAfter = all[all.length - 4]!; // the last three rows go
    c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?", c.pharmacyId, cutAfter);
    for (let i = 0; i < forgedCount; i++) insertSignedAuditRow(c.db, S1, c.pharmacyId, { action: `x.forged${i}` });
    const r = await c.verify();
    assert.equal(r.issuesTotal, 0, "every signature and link is right");
    assert.equal(r.checkpoint, forgedCount < 3 ? "tail_missing" : "mismatch", `forged ${forgedCount}`);
    assert.equal(r.ok, false, `forged ${forgedCount}`);
  }
});

test("every signature stripped from the whole log: it looks like an old unsigned log, but the checkpoint knows better", async () => {
  const c = await setup(8);
  c.tamper("UPDATE audit_events SET hmac = NULL, prev_hmac = NULL, hmac_version = NULL WHERE pharmacy_id = ?", c.pharmacyId);
  const r = await c.verify();
  assert.equal(r.issuesTotal, 0, "old unsigned rows are allowed before the first signed row, so the chain alone is satisfied");
  assert.equal(r.signed, 0);
  assert.equal(r.unsigned, r.checked);
  assert.equal(r.checkpoint, "mismatch");
  assert.equal(r.ok, false);
});

test("KNOWN LIMIT without a checkpoint store: a log stripped of all signatures, or cut at its end, passes; the result says the end is unprotected", async () => {
  const stripped = await setup(8, false);
  stripped.tamper("UPDATE audit_events SET hmac = NULL, prev_hmac = NULL, hmac_version = NULL WHERE pharmacy_id = ?", stripped.pharmacyId);
  const a = await stripped.verify();
  assert.deepEqual([a.ok, a.checkpoint], [true, "unavailable"]);

  const cut = await setup(8, false);
  cut.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?", cut.pharmacyId, cut.seqs()[2]!);
  const b = await cut.verify();
  assert.deepEqual([b.ok, b.checkpoint], [true, "unavailable"]);
});

test("KNOWN LIMIT: an attacker who holds the key AND can rewrite the checkpoint store can replace the end of the log; 2.9.1 must keep both out of reach", async () => {
  const c = await setup(8);
  const all = c.seqs();
  c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?", c.pharmacyId, all[3]!);
  insertSignedAuditRow(c.db, S1, c.pharmacyId, { action: "x.rewritten" });
  c.values.set(c.pharmacyId, `${c.last()["seq"]}:${c.last()["hmac"]}`);
  const r = await c.verify();
  assert.deepEqual([r.ok, r.checkpoint, r.issuesTotal], [true, "match", 0]);
  // ...and a store that was only EMPTIED (not rewritten) does not hide it: nothing is vouched for, and it says so
  const emptied = await setup(8);
  emptied.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq > ?", emptied.pharmacyId, emptied.seqs()[3]!);
  emptied.values.clear();
  const e = await emptied.verify();
  assert.equal(e.issuesTotal, 0);
  assert.ok(e.checkpoint === "created" || e.checkpoint === "none", "an emptied store starts over: the cut that came before it is lost");
});

// ---------------------------------------------------------------------------------------------------------------------
// 5. Another key
// ---------------------------------------------------------------------------------------------------------------------

test("opened with ANOTHER KEY under the same version: every row fails, nothing is blessed, nothing is changed", async () => {
  const c = await setup(8);
  const before = JSON.stringify(c.rows());
  const stored = c.values.get(c.pharmacyId);
  const other = await openStorage(driverOf(c.db), { audit: WRONG_SAME_VERSION, auditCheckpoints: memoryStore().store });
  const r = await other.verifyAuditChain(c.sys, { maxIssues: 1000 });
  assert.equal(r.ok, false);
  assert.equal(r.issuesTotal, r.signed);
  assert.deepEqual(codes(r), ["hmac_invalid"]);
  assert.equal(r.firstIssue?.seq, c.seqs()[0]);
  assert.equal(JSON.stringify(c.rows()), before, "verifying writes nothing");
  assert.equal(c.values.get(c.pharmacyId), stored, "the real checkpoint is untouched");
});

test("opened with another key under ANOTHER version, or with the right key under the wrong version: every row is unknown_key_version", async () => {
  const c = await setup(8);
  for (const wrong of [S2, mk(2, KEY1)]) {
    const other = await openStorage(driverOf(c.db), { audit: wrong });
    const r = await other.verifyAuditChain(c.sys, { maxIssues: 1000 });
    assert.equal(r.ok, false, `version ${wrong.version}`);
    assert.deepEqual(codes(r), ["unknown_key_version"]);
    assert.equal(r.issuesTotal, r.signed);
  }
});

test("a storage with the wrong key WRITES an event: it is a forged row for the real key", async () => {
  const c = await setup(6);
  const other = await openStorage(driverOf(c.db), { now: () => 1_000, audit: WRONG_SAME_VERSION });
  await other.transaction(c.sys, (tx) => tx.audit({ action: "x.written_with_wrong_key" })); // the database accepts it: it cannot know the key
  const top = Number(c.last()["seq"]);
  const r = await c.verify();
  assert.equal(r.ok, false);
  assert.deepEqual([r.firstIssue?.code, r.firstIssue?.seq, r.issuesTotal], ["hmac_invalid", top, 1]);
  // the right key keeps writing after it: the chain links to the stored hmac, so the one bad row stays the one finding
  await c.events(2);
  const later = await c.verify();
  assert.equal(later.ok, false);
  assert.deepEqual([later.firstIssue?.seq, later.issuesTotal], [top, 1]);
});

test("key rotation is not a hole: rows of version 1 still need key 1, and a version-2 row signed with key 1 is refused", async () => {
  const c = await setup(6);
  insertSignedAuditRow(c.db, S2, c.pharmacyId, { action: "test.v2" }); // honest rotation: version 2 continues the chain
  const rotated = await openStorage(driverOf(c.db), { audit: S2, auditVerifiers: [S1] });
  assert.equal((await rotated.verifyAuditChain(c.sys)).ok, true);
  insertSignedAuditRow(c.db, mk(2, KEY1), c.pharmacyId, { action: "x.v2_with_key1" }); // dishonest: claims version 2, used key 1
  const r = await rotated.verifyAuditChain(c.sys, { maxIssues: 1000 });
  assert.equal(r.ok, false);
  assert.deepEqual(r.issues.map((i) => i.code), ["hmac_invalid"]);
});

// ---------------------------------------------------------------------------------------------------------------------
// 6. What the check itself must not do
// ---------------------------------------------------------------------------------------------------------------------

test("a broken log is never blessed: the checkpoint does not move over findings, and checking twice gives the same answer", async () => {
  const c = await setup(8);
  const evidence = c.values.get(c.pharmacyId);
  c.tamper("UPDATE audit_events SET action = 'x.forged' WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, c.seqs()[3]!);
  const first = await c.verify();
  const second = await c.verify({ batchSize: 2 });
  assert.deepEqual(second, first);
  assert.equal(c.values.get(c.pharmacyId), evidence);
});

test("no result of any attack contains a field value, a message or a key", async () => {
  const c = await setup(8);
  c.tamper("UPDATE audit_events SET action = 'LEAK-ACTION', metadata = '{\"n\":\"LEAK-META\"}' WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, c.seqs()[4]!);
  c.tamper("DELETE FROM audit_events WHERE pharmacy_id = ? AND seq = ?", c.pharmacyId, c.seqs()[2]!);
  insertSignedAuditRow(c.db, WRONG_SAME_VERSION, c.pharmacyId, { action: "LEAK-FORGED" });
  const r = await c.verify();
  assert.equal(r.ok, false);
  const text = JSON.stringify(r) + c.failures.join("|");
  for (const leak of ["LEAK-ACTION", "LEAK-META", "LEAK-FORGED", "id-3", KEY1, KEY2, H2]) assert.ok(!text.includes(leak), `leaked ${leak}`);
});
