import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {
  openStorage, canonicalAuditText, normalizeAuditEvent, type SqlDriver, type AuditSigner, type AuditRowFields,
} from "../src/index.ts";
// Test only: the real signer of @sis/core. Nothing in src/ imports core.
import { createHmacSigner } from "../../core/src/hmac.ts";
import { allowUnsignedAuditRows, insertLegacyAuditRow, insertRawAuditRow } from "./helpers/audit-rows.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const KEY = "0123456789abcdef".repeat(4);
const HEX64 = /^[0-9a-f]{64}$/;
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

function makeSigner(version = 1, key = KEY): AuditSigner {
  const sign = createHmacSigner(key);
  return { version, sign };
}

async function open(audit: AuditSigner | null = makeSigner()) {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage = await openStorage(driver, audit === null ? {} : { audit });
  const rows = (pharmacyId?: string) =>
    (pharmacyId === undefined
      ? db.prepare("SELECT * FROM audit_events ORDER BY pharmacy_id, seq").all()
      : db.prepare("SELECT * FROM audit_events WHERE pharmacy_id = ? ORDER BY seq").all(pharmacyId)) as Record<string, string | number | null>[];
  return { db, storage, rows };
}

async function withPharmacy(audit: AuditSigner | null = makeSigner()) {
  const o = await open(audit);
  const pharmacyId = await o.storage.createPharmacy({ name: "P", currency_code: "YER" });
  return { ...o, pharmacyId, scope: { pharmacyId, system: true as const } };
}

/** Independent check: rebuilds the canonical text from the stored columns and recomputes every HMAC and every link. */
function assertChain(rows: Record<string, string | number | null>[], firstSeq = 1, key = KEY): void {
  const sign = createHmacSigner(key);
  let prev: string | null = null;
  let seq = firstSeq - 1;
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

test("the first event: seq 1, no previous hmac, signed with the signer's version", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy(makeSigner(3));
  const receipt = await storage.transaction(scope, (tx) => tx.audit({ action: "sale.create", entityType: "sale", entityId: "s-1", metadata: { total: 100 } }));
  const all = rows(pharmacyId);
  assert.equal(all.length, 1);
  const r = all[0]!;
  assert.equal(receipt.seq, 1);
  assert.equal(receipt.id, r["id"]);
  assert.equal(receipt.hmac, r["hmac"]);
  assert.match(String(r["hmac"]), HEX64);
  assert.equal(r["prev_hmac"], null);
  assert.equal(r["hmac_version"], 3);
  assert.equal(r["outcome"], "success");
  assert.equal(r["row_version"], 1);
  assert.equal(r["metadata"], '{"total":100}');
  assertChain(all);
});

test("events form a chain: each prev_hmac is the previous hmac, and every hmac recomputes", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  for (let i = 0; i < 4; i++) await storage.transaction(scope, (tx) => tx.audit({ action: "test.step", metadata: { i } }));
  const all = rows(pharmacyId);
  assert.equal(all.length, 4);
  assert.equal(all[1]!["prev_hmac"], all[0]!["hmac"]);
  assert.equal(all[3]!["prev_hmac"], all[2]!["hmac"]);
  assertChain(all);
});

test("the event is part of the caller's transaction: a rollback removes it and the seq is reused", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.first" }));
  await assert.rejects(
    storage.transaction(scope, async (tx) => {
      await tx.audit({ action: "test.lost" });
      await tx.audit({ action: "test.lost_too" });
      throw new Error("boom");
    }),
    (e: unknown) => (e as Error).cause instanceof Error && ((e as Error).cause as Error).message === "boom", // wrapped as StorageError, original kept as cause
  );
  assert.equal(rows(pharmacyId).length, 2);
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.second" }));
  const all = rows(pharmacyId);
  assert.deepEqual(all.map((r) => r["action"]), ["test.first", "operation.failed", "test.second"]);
  assertChain(all);
});

test("the event and the operation commit or fail together", async () => {
  const { storage, scope, rows, pharmacyId, db } = await withPharmacy();
  const count = () => Number((db.prepare("SELECT count(*) AS c FROM settings").get() as { c: number }).c);
  await storage.transaction(scope, async (tx) => {
    await tx.insert("settings", { key: "a", value: "1" });
    await tx.audit({ action: "settings.update", entityType: "setting" });
  });
  assert.equal(count(), 1);
  assert.equal(rows(pharmacyId).length, 1);
  // a later step of the operation fails (duplicate key): the event written before it disappears too
  await assert.rejects(
    storage.transaction(scope, async (tx) => {
      await tx.audit({ action: "settings.update", entityType: "setting" });
      await tx.insert("settings", { key: "a", value: "2" });
    }),
    code("unique"),
  );
  assert.equal(count(), 1);
  assert.deepEqual(rows(pharmacyId).map((r) => r["action"]), ["settings.update", "operation.failed"]);
});

test("calls without await in one transaction still get distinct, chained seq numbers", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  const receipts = await storage.transaction(scope, (tx) =>
    Promise.all([1, 2, 3, 4, 5].map((i) => tx.audit({ action: "test.parallel", metadata: { i } }))));
  assert.deepEqual(receipts.map((r) => r.seq), [1, 2, 3, 4, 5]);
  assertChain(rows(pharmacyId));
});

test("each pharmacy has its own chain", async () => {
  const { storage, rows, pharmacyId } = await withPharmacy();
  const other = await storage.createPharmacy({ name: "Q", currency_code: "YER" });
  await storage.transaction({ pharmacyId, system: true }, (tx) => tx.audit({ action: "test.a" }));
  await storage.transaction({ pharmacyId: other, system: true }, (tx) => tx.audit({ action: "test.b" }));
  await storage.transaction({ pharmacyId, system: true }, (tx) => tx.audit({ action: "test.c" }));
  assert.equal(rows(pharmacyId).length, 2);
  assert.equal(rows(other).length, 1);
  assert.equal(rows(other)[0]!["seq"], 1);
  assert.equal(rows(other)[0]!["prev_hmac"], null);
  assertChain(rows(pharmacyId));
  assertChain(rows(other));
});

test("user, creator and time come from the scope and the clock; a user with no permissions can still be audited", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage = await openStorage(driver, { audit: makeSigner(), now: () => 1_700_000_000_000 });
  // no access catalog installed: this owner holds no permission at all
  const { pharmacyId, userId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "ahmed", display_name: "أحمد", password_hash: HASH },
  });
  await storage.transaction({ pharmacyId, userId }, (tx) => tx.audit({ action: "report.view", entityType: "report", entityId: "daily" }));
  // seq 1 is the owner.setup event written by the setup itself (2.8.2.5.2); seq 2 is the event above
  const both = db.prepare("SELECT * FROM audit_events ORDER BY seq").all() as Record<string, string | number | null>[];
  assert.equal(both.length, 2);
  assert.equal(both[0]!["action"], "owner.setup");
  const r = both[1]!;
  assert.equal(r["user_id"], userId);
  assert.equal(r["created_by"], userId);
  assert.equal(r["created_at"], 1_700_000_000_000);
  assert.equal(r["origin_device_id"], null);
  assert.equal(r["entity_type"], "report");
  assert.equal(r["entity_id"], "daily");
  assertChain(both);
  // a system scope without a user records null
  await storage.transaction({ pharmacyId, system: true }, (tx) => tx.audit({ action: "system.start" }));
  const last = db.prepare("SELECT user_id, created_by FROM audit_events WHERE seq = 3").get()!;
  assert.equal(last["user_id"], null);
  assert.equal(last["created_by"], null);
});

test("unsigned legacy rows: the first new row is the first signed row (prev_hmac null) and continues the seq", async () => {
  const { storage, scope, rows, pharmacyId, db } = await withPharmacy();
  allowUnsignedAuditRows(db); // legacy rows only exist from before 0004
  const legacy = (n: number) => insertLegacyAuditRow(db, pharmacyId, { seq: n });
  legacy(1);
  legacy(2);
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.new" }));
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.new2" }));
  const all = rows(pharmacyId);
  assert.equal(all[2]!["seq"], 3);
  assert.equal(all[2]!["prev_hmac"], null);
  assert.equal(all[3]!["prev_hmac"], all[2]!["hmac"]);
  assertChain(all.slice(2), 3);
});

test("an unsigned row AFTER a signed one is tampering: audit refuses to extend the chain", async () => {
  const { storage, scope, rows, pharmacyId, db } = await withPharmacy();
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.signed" }));
  allowUnsignedAuditRows(db); // since 0004 the database refuses this row; the application-level check must still catch it
  insertRawAuditRow(db, pharmacyId, { id: "00000000-0000-0000-0000-0000000000ff", seq: 2, action: "forged.row" });
  await assert.rejects(storage.transaction(scope, (tx) => tx.audit({ action: "test.next" })), code("rule"));
  assert.equal(rows(pharmacyId).length, 2);
});

test("without a signer, audit refuses and writes nothing; the rest of the storage still works", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy(null);
  await assert.rejects(storage.transaction(scope, (tx) => tx.audit({ action: "test.x" })), code("invalid"));
  assert.equal(rows(pharmacyId).length, 0);
  await storage.transaction(scope, (tx) => tx.insert("settings", { key: "k", value: "v" }));
});

test("a bad signer is refused when the storage opens", async () => {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); }, all: async () => [], run: async () => ({ changes: 0 }), close: async () => db.close(),
  };
  await assert.rejects(openStorage(driver, { audit: { version: 0, sign: () => "" } }), code("invalid"));
  await assert.rejects(openStorage(driver, { audit: { version: 1 } as unknown as AuditSigner }), code("invalid"));
});

test("a signer that returns a bad value writes nothing", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy({ version: 1, sign: () => "not-hex" });
  await assert.rejects(storage.transaction(scope, (tx) => tx.audit({ action: "test.x" })), code("invalid"));
  assert.equal(rows(pharmacyId).length, 0);
});

test("a signer that throws: nothing is written and the error never carries the key", async () => {
  const secret = "ff".repeat(32);
  const { storage, scope, rows, pharmacyId } = await withPharmacy({ version: 1, sign: () => { throw new Error(`key ${secret} exploded`); } });
  await assert.rejects(storage.transaction(scope, (tx) => tx.audit({ action: "test.x" })), (e: unknown) => {
    const err = e as Error & { cause?: unknown };
    return code("invalid")(e) && !err.message.includes(secret) && err.cause === undefined;
  });
  assert.equal(rows(pharmacyId).length, 0);
});

test("the stored row never contains the key", async () => {
  const { storage, scope, db } = await withPharmacy();
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.x", metadata: { note: "hello" } }));
  const dump = JSON.stringify(db.prepare("SELECT * FROM audit_events").all());
  assert.equal(dump.includes(KEY), false);
});

test("metadata is stored exactly as the text that is signed (Arabic and emoji included); null stays NULL", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  const metadata = { name: "باراسيتامول ٥٠٠ مجم", note: "ok 💊", n: 5, nested: { a: [1, 2, null] } };
  await storage.transaction(scope, async (tx) => {
    await tx.audit({ action: "product.update", metadata });
    await tx.audit({ action: "product.view", metadata: null });
    await tx.audit({ action: "product.list" });
  });
  const all = rows(pharmacyId);
  assert.equal(all[0]!["metadata"], JSON.stringify(metadata));
  assert.equal(all[1]!["metadata"], null);
  assert.equal(all[2]!["metadata"], null);
  assertChain(all);
});

test("failure and denied outcomes are accepted (used by 2.8.2.4)", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  await storage.transaction(scope, async (tx) => {
    await tx.audit({ action: "login.attempt", outcome: "failure" });
    await tx.audit({ action: "sale.create", outcome: "denied" });
  });
  assert.deepEqual(rows(pharmacyId).map((r) => r["outcome"]), ["failure", "denied"]);
});

test("a malformed event is refused and writes nothing", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  const circular: Record<string, unknown> = {};
  circular["self"] = circular;
  const bads: unknown[] = [
    { action: "" }, { action: "Sale.Create" }, { action: "sale create" }, { action: "x".repeat(65) }, { action: 5 }, {},
    { action: "a.b", entityType: "Sale" }, { action: "a.b", entityType: "sale", entityId: "has space" },
    { action: "a.b", entityId: "s1" }, // entityId without entityType
    { action: "a.b", entityType: "sale", entityId: "" }, { action: "a.b", entityType: "sale", entityId: "x".repeat(65) },
    { action: "a.b", outcome: "ok" }, { action: "a.b", metadata: [1] }, { action: "a.b", metadata: "text" },
    { action: "a.b", metadata: circular }, { action: "a.b", metadata: { big: 1n } },
    { action: "a.b", metadata: { big: "x".repeat(17000) } }, { action: "a.b", metadata: new Date() },
    null, "sale.create",
  ];
  for (const [i, event] of bads.entries()) {
    await assert.rejects(storage.transaction(scope, (tx) => tx.audit(event as never)), code("invalid"), `bad event #${i}`);
  }
  assert.ok(rows(pharmacyId).every((r) => r["outcome"] === "failure")); // only the refusal records
});

test("normalizeAuditEvent: defaults and exact output", () => {
  assert.deepEqual(normalizeAuditEvent({ action: "a" }), { action: "a", entityType: null, entityId: null, outcome: "success", metadata: null });
  assert.deepEqual(
    normalizeAuditEvent({ action: "sale.void", entityType: "sale", entityId: "s-1", outcome: "denied", metadata: { a: 1 } }),
    { action: "sale.void", entityType: "sale", entityId: "s-1", outcome: "denied", metadata: '{"a":1}' },
  );
});

test("audit rows cannot be written through insert, even by the system; update and delete stay refused", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  const row = { seq: 1, action: "forged.row", outcome: "success" };
  await assert.rejects(storage.transaction(scope, (tx) => tx.insert("audit_events", row)), code("invalid"));
  await storage.transaction(scope, (tx) => tx.audit({ action: "test.real" }));
  const real = () => rows(pharmacyId).filter((r) => r["outcome"] === "success");
  const id = String(real()[0]!["id"]);
  await assert.rejects(storage.transaction(scope, (tx) => tx.update("audit_events", id, { action: "x.y" })), code("rule"));
  await assert.rejects(storage.transaction(scope, (tx) => tx.remove("audit_events", id)), code("invalid"));
  assert.equal(real().length, 1);
});

test("read-only units of work have no audit", async () => {
  const { storage, scope } = await withPharmacy();
  await storage.read(scope, async (r) => { assert.equal((r as unknown as { audit?: unknown }).audit, undefined); });
});

test("audit cannot be used after the transaction has finished", async () => {
  const { storage, scope, rows, pharmacyId } = await withPharmacy();
  let leaked: ((e: { action: string }) => Promise<unknown>) | undefined;
  await storage.transaction(scope, async (tx) => { leaked = (e) => tx.audit(e); });
  await assert.rejects(leaked!({ action: "late.event" }), code("closed"));
  assert.equal(rows(pharmacyId).length, 0);
});
