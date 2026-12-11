import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  openStorage, verifyAuditChain, canonicalAuditText, StorageError,
  AUDIT_CHAIN_ISSUE_CODES,
  type SqlDriver, type AuditSigner, type AuditChainRow, type AuditChainIssue,
} from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";

const KEY = "0123456789abcdef".repeat(4);
const OTHER_KEY = "fedcba9876543210".repeat(4);
const P = "pharmacy-1";
const mk = (version = 1, key = KEY): AuditSigner => ({ version, sign: createHmacSigner(key) });
const S1 = mk();

const uid = (n: number) => `00000000-0000-7000-8000-${String(n).padStart(12, "0")}`;

/** Builds a correctly signed chain in memory (the test's own, independent builder). */
function chain(count: number, signer: AuditSigner = S1, pharmacyId = P, firstSeq = 1, firstPrev: string | null = null): AuditChainRow[] {
  const rows: AuditChainRow[] = [];
  let prev = firstPrev;
  for (let i = 0; i < count; i++) {
    const seq = firstSeq + i;
    const base = {
      id: uid(seq), pharmacyId, seq, userId: i % 2 === 0 ? null : "user-1", action: i % 3 === 0 ? "sale.create" : "login.failed",
      entityType: i % 2 === 0 ? "sale" : null, entityId: i % 2 === 0 ? `s${seq}` : null, outcome: "success" as const,
      metadata: i % 2 === 0 ? `{"n":${seq}}` : null, createdAt: 1000 + seq, createdBy: null, originDeviceId: i % 4 === 0 ? "dev-1" : null,
      prevHmac: prev,
    };
    const hmac = signer.sign(canonicalAuditText({ ...base, hmacVersion: signer.version }));
    rows.push({ ...base, hmac, hmacVersion: signer.version });
    prev = hmac;
  }
  return rows;
}
const check = (rows: readonly AuditChainRow[], signers: AuditSigner | readonly AuditSigner[] = S1, extra = {}) =>
  verifyAuditChain(rows, signers, { pharmacyId: P, ...extra });
const codes = (issues: AuditChainIssue[]) => issues.map((i) => `${i.code}@${i.seq}`);
const withRow = (rows: AuditChainRow[], index: number, change: Partial<AuditChainRow>) =>
  rows.map((r, i) => (i === index ? { ...r, ...change } : r));

test("an empty list is fine and starts a new chain", () => {
  const r = check([]);
  assert.deepEqual({ ok: r.ok, checked: r.checked, signed: r.signed, unsigned: r.unsigned, issuesTotal: r.issuesTotal }, { ok: true, checked: 0, signed: 0, unsigned: 0, issuesTotal: 0 });
  assert.deepEqual(r.next, { nextSeq: 1, prevHmac: null, sawSigned: false });
});

test("a correct chain passes and reports where the next batch continues", () => {
  const rows = chain(6);
  const r = check(rows);
  assert.equal(r.ok, true);
  assert.equal(r.checked, 6);
  assert.equal(r.signed, 6);
  assert.deepEqual(r.issues, []);
  assert.deepEqual(r.next, { nextSeq: 7, prevHmac: rows[5]!.hmac, sawSigned: true });
});

test("changing any signed field of one row gives exactly one finding: hmac_invalid at that row", () => {
  const rows = chain(5);
  const changes: Partial<AuditChainRow>[] = [
    { id: uid(99) }, { userId: "user-9" }, { action: "sale.void" }, { entityType: "purchase" }, { entityId: "other" },
    { outcome: "denied" }, { metadata: '{"n":999}' }, { createdAt: 1 }, { createdBy: "user-2" }, { originDeviceId: "dev-9" },
  ];
  for (const change of changes) {
    const r = check(withRow(rows, 2, change));
    assert.deepEqual(codes(r.issues), ["hmac_invalid@3"], JSON.stringify(Object.keys(change)));
  }
  // metadata set to NULL and the empty string are not the same as the original either
  assert.deepEqual(codes(check(withRow(rows, 2, { metadata: null })).issues), ["hmac_invalid@3"]);
  assert.deepEqual(codes(check(withRow(rows, 2, { metadata: "" })).issues), ["hmac_invalid@3"]);
});

test("changing seq of a row in the middle is caught as a position problem and a bad signature", () => {
  const rows = chain(5);
  const r = check(withRow(rows, 2, { seq: 9 }));
  assert.ok(codes(r.issues).includes("seq_gap@9"));
  assert.ok(codes(r.issues).includes("hmac_invalid@9"));
  assert.equal(r.ok, false);
});

test("a row deleted from the middle: gap and broken link at the next row, nothing else", () => {
  const rows = chain(6);
  const r = check([...rows.slice(0, 2), ...rows.slice(3)]);
  assert.deepEqual(codes(r.issues).sort(), ["prev_hmac_mismatch@4", "seq_gap@4"]);
  assert.equal(r.checked, 5);
});

test("the first row deleted is caught", () => {
  const rows = chain(4);
  assert.deepEqual(codes(check(rows.slice(1)).issues).sort(), ["prev_hmac_mismatch@2", "seq_gap@2"]);
});

test("rows in the wrong order or duplicated are caught", () => {
  const rows = chain(5);
  const swapped = [rows[0]!, rows[2]!, rows[1]!, rows[3]!, rows[4]!];
  assert.equal(check(swapped).ok, false);
  assert.ok(codes(check(swapped).issues).includes("seq_out_of_order@2"));
  const doubled = [rows[0]!, rows[1]!, rows[1]!, rows[2]!];
  assert.ok(codes(check(doubled).issues).includes("seq_out_of_order@2"));
  const reversed = [...rows].reverse();
  assert.equal(check(reversed).ok, false);
});

test("a forged row is caught: wrong key, made-up hmac, malformed hmac", () => {
  const rows = chain(4);
  const forged = chain(1, mk(1, OTHER_KEY), P, 3, rows[1]!.hmac)[0]!;
  assert.deepEqual(codes(check([rows[0]!, rows[1]!, forged, rows[3]!]).issues), ["hmac_invalid@3", "prev_hmac_mismatch@4"]);
  assert.deepEqual(codes(check(withRow(rows, 1, { hmac: "ab".repeat(32) })).issues), ["hmac_invalid@2", "prev_hmac_mismatch@3"]);
  for (const hmac of ["AB".repeat(32), "ab".repeat(31), "", "zz".repeat(32)]) {
    assert.ok(codes(check(withRow(rows, 1, { hmac })).issues).includes("hmac_malformed@2"), hmac);
  }
});

test("the first signed row must not claim a previous hmac, and later rows must", () => {
  const rows = chain(3);
  assert.ok(codes(check(withRow(rows, 0, { prevHmac: "ab".repeat(32) })).issues).includes("prev_hmac_mismatch@1"));
  assert.ok(codes(check(withRow(rows, 1, { prevHmac: null })).issues).includes("prev_hmac_mismatch@2"));
});

test("old unsigned rows are allowed before the first signed row, and counted", () => {
  const legacy: AuditChainRow[] = [1, 2].map((seq) => ({
    id: uid(seq), pharmacyId: P, seq, userId: null, action: "old.event", entityType: null, entityId: null, outcome: "success" as const,
    metadata: null, createdAt: 5, createdBy: null, originDeviceId: null, prevHmac: null, hmac: null, hmacVersion: null,
  }));
  const rows = [...legacy, ...chain(3, S1, P, 3, null)];
  const r = check(rows);
  assert.equal(r.ok, true);
  assert.equal(r.unsigned, 2);
  assert.equal(r.signed, 3);
});

test("a signature removed from a row in the middle is caught", () => {
  const rows = chain(4);
  const r = check(withRow(rows, 1, { hmac: null, hmacVersion: null }));
  assert.ok(codes(r.issues).includes("unsigned_after_signed@2"));
  assert.equal(r.ok, false);
});

test("a signed row that lost only its version, or an unsigned row that gained one, is malformed", () => {
  const rows = chain(3);
  assert.ok(codes(check(withRow(rows, 1, { hmacVersion: null })).issues).includes("row_malformed@2"));
  const legacy = [{ ...chain(1)[0]!, hmac: null, prevHmac: null }];
  assert.ok(codes(check(legacy).issues).includes("row_malformed@1"));
});

test("deleting the LAST rows is NOT detected here (known limit, covered by 2.8.3.3)", () => {
  const rows = chain(6);
  const r = check(rows.slice(0, 4));
  assert.equal(r.ok, true);
  assert.deepEqual(r.next.nextSeq, 5);
});

test("key versions: a row of an unknown version cannot be checked, and rotation works with both signers", () => {
  const v2 = mk(2, OTHER_KEY);
  const rows = [...chain(2, S1), ...chain(2, v2, P, 3, chain(2, S1)[1]!.hmac)];
  assert.deepEqual(codes(check(rows, S1).issues), ["unknown_key_version@3", "unknown_key_version@4"]);
  assert.equal(check(rows, [S1, v2]).ok, true);
  assert.throws(() => check(rows, [S1, mk(1, OTHER_KEY)]), (e: unknown) => e instanceof StorageError && e.code === "invalid");
});

test("a row of another pharmacy is caught", () => {
  const rows = chain(3);
  assert.deepEqual(codes(check(withRow(rows, 1, { pharmacyId: "pharmacy-2" })).issues), ["wrong_pharmacy@2", "hmac_invalid@2"]);
});

test("impossible field values are findings, never exceptions", () => {
  const rows = chain(3);
  const odd = [
    { outcome: "bogus" as never }, { action: undefined as never }, { createdAt: 0 }, { metadata: 5 as never }, { userId: "\uD800" },
    { seq: "2" as never }, { id: 7 as never },
  ];
  for (const change of odd) {
    const r = check(withRow(rows, 1, change));
    assert.equal(r.ok, false, JSON.stringify(change));
  }
  assert.doesNotThrow(() => check([null as never, undefined as never, 5 as never]));
});

test("checking in batches gives the same result as checking all at once, also for a damaged chain", () => {
  const rows = chain(9);
  const damaged = [...withRow(rows, 3, { action: "sale.void" }).slice(0, 5), ...rows.slice(6)];
  for (const data of [rows, damaged]) {
    const whole = check(data);
    const a = check(data.slice(0, 4));
    const b = check(data.slice(4), S1, { start: a.next });
    assert.deepEqual([...a.issues, ...b.issues], whole.issues);
    assert.deepEqual(b.next, whole.next);
    assert.equal(a.checked + b.checked, whole.checked);
  }
});

test("the report keeps at most maxIssues findings but counts all of them", () => {
  const rows = chain(10).map((r) => ({ ...r, action: "x.y" }));
  const r = check(rows, S1, { maxIssues: 3 });
  assert.equal(r.issues.length, 3);
  assert.equal(r.issuesTotal, 10);
  assert.equal(r.ok, false);
});

test("wrong arguments throw StorageError(invalid) and name no value", () => {
  const rows = chain(1);
  const cases: (() => unknown)[] = [
    () => verifyAuditChain(rows, [], { pharmacyId: P }),
    () => verifyAuditChain(rows, { version: 0, sign: () => "" } as AuditSigner, { pharmacyId: P }),
    () => verifyAuditChain(rows, S1, { pharmacyId: "" }),
    () => verifyAuditChain(rows, S1, { pharmacyId: P, maxIssues: 0 }),
    () => verifyAuditChain(rows, S1, { pharmacyId: P, start: { nextSeq: 0, prevHmac: null, sawSigned: false } }),
    () => verifyAuditChain(rows, S1, { pharmacyId: P, start: { nextSeq: 1, prevHmac: "x", sawSigned: false } }),
    () => verifyAuditChain("rows" as never, S1, { pharmacyId: P }),
    () => verifyAuditChain(rows, [S1, S1], { pharmacyId: P }),
  ];
  for (const run of cases) assert.throws(run, (e: unknown) => e instanceof StorageError && e.code === "invalid");
});

test("a signer that throws or answers badly is an error without the key in it", () => {
  const rows = chain(1);
  const boom: AuditSigner = { version: 1, sign: () => { throw new Error(`secret ${KEY}`); } };
  assert.throws(() => check(rows, boom), (e: unknown) => e instanceof StorageError && e.code === "invalid" && !e.message.includes(KEY) && e.cause === undefined);
  const wrong: AuditSigner = { version: 1, sign: () => "nothex" };
  assert.throws(() => check(rows, wrong), (e: unknown) => e instanceof StorageError && e.code === "invalid");
});

test("findings and the report never contain field values or keys", () => {
  const rows = chain(4).map((r, i) => (i === 1 ? { ...r, action: "secret.action", metadata: '{"password":"hunter2"}' } : r));
  const text = JSON.stringify(check(rows));
  for (const leak of ["secret.action", "hunter2", KEY, "user-1"]) assert.ok(!text.includes(leak), leak);
  assert.ok(AUDIT_CHAIN_ISSUE_CODES.length >= 9);
});

test("the input is not changed (frozen rows work)", () => {
  const rows = chain(3).map((r) => Object.freeze({ ...r }));
  Object.freeze(rows);
  assert.equal(check(rows).ok, true);
});

// ---- with the real storage layer: rows written by tx.audit() and tampered with in the database file ----

function driverOf(db: DatabaseSync): SqlDriver {
  return {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => undefined,
  };
}

function readRows(db: DatabaseSync, pharmacyId: string): AuditChainRow[] {
  return (db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId) as Record<string, string | number | null>[]).map((r) => ({
    id: r["id"] as string, pharmacyId: r["pharmacy_id"] as string, seq: r["seq"] as number, userId: r["user_id"] as string | null,
    action: r["action"] as string, entityType: r["entity_type"] as string | null, entityId: r["entity_id"] as string | null,
    outcome: r["outcome"] as "success", metadata: r["metadata"] as string | null, createdAt: r["created_at"] as number,
    createdBy: r["created_by"] as string | null, originDeviceId: r["origin_device_id"] as string | null,
    prevHmac: r["prev_hmac"] as string | null, hmac: r["hmac"] as string | null, hmacVersion: r["hmac_version"] as number | null,
  }));
}

test("real database: rows from tx.audit() verify; tampering with the file is found afterwards", async () => {
  const db = new DatabaseSync(":memory:");
  const storage = await openStorage(driverOf(db), { audit: S1 });
  const pharmacyId = await storage.createPharmacy({ name: "P", currency_code: "YER" });
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  const scope = { pharmacyId, system: true as const };
  for (let i = 0; i < 5; i++) await storage.transaction(scope, (tx) => tx.audit({ action: "sale.create", entityType: "sale", entityId: `s${i}`, metadata: { n: i } }));
  await storage.transaction({ pharmacyId: other, system: true }, (tx) => tx.audit({ action: "sale.create" })); // another chain does not disturb this one
  const clean = verifyAuditChain(readRows(db, pharmacyId), S1, { pharmacyId });
  assert.equal(clean.ok, true);
  assert.equal(clean.signed, clean.checked);
  assert.ok(clean.checked >= 5);

  // An attacker with the file and its encryption key removes the append-only triggers, then edits and deletes.
  const triggers = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'trigger' AND tbl_name = 'audit_events'").all() as { name: string }[];
  for (const t of triggers) db.exec(`DROP TRIGGER "${t.name}"`);
  const target = readRows(db, pharmacyId)[2]!;
  db.prepare("UPDATE audit_events SET metadata = ? WHERE id = ?").run('{"n":777}', target.id);
  assert.deepEqual(codes(verifyAuditChain(readRows(db, pharmacyId), S1, { pharmacyId }).issues), [`hmac_invalid@${target.seq}`]);
  db.prepare("DELETE FROM audit_events WHERE id = ?").run(readRows(db, pharmacyId)[3]!.id);
  const after = verifyAuditChain(readRows(db, pharmacyId), S1, { pharmacyId });
  assert.equal(after.ok, false);
  assert.ok(codes(after.issues).some((c) => c.startsWith("seq_gap@")));
  // The same rows checked with the wrong key are all invalid, not "ok".
  const wrongKey = verifyAuditChain(readRows(db, other), mk(1, OTHER_KEY), { pharmacyId: other });
  assert.equal(wrongKey.ok, false);
});
