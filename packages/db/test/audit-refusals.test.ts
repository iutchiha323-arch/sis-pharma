import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver, type StorageOptions } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
const sign = createHmacSigner("0123456789abcdef".repeat(4));
const code = (c: string) => (e: unknown) => (e as { code?: string }).code === c;

async function open(options: StorageOptions = { audit: { version: 1, sign } }) {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const storage = await openStorage(driver, options);
  // this owner has no access catalog, so holds no permission
  const { pharmacyId, userId } = await storage.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "ahmed", display_name: "A", password_hash: HASH },
  });
  // Since 2.8.2.5.2 the setup itself writes an `owner.setup` event (seq 1). These tests are about refusals, so it is left out of the list.
  const rows = () => db.prepare("SELECT * FROM audit_events WHERE action <> 'owner.setup' ORDER BY seq").all() as Record<string, string | number | null>[];
  return { storage, rows, userId, pharmacyId, user: { pharmacyId, userId }, system: { pharmacyId, system: true as const } };
}

test("a refused write is recorded as denied, without values", async () => {
  const { storage, rows, user, userId } = await open();
  await assert.rejects(storage.transaction(user, (tx) => tx.insert("settings", { key: "k", value: "SECRET" })), code("forbidden"));
  const [r] = rows();
  assert.equal(rows().length, 1);
  assert.equal(r!["action"], "access.denied");
  assert.equal(r!["outcome"], "denied");
  assert.equal(r!["user_id"], userId);
  const meta = JSON.parse(String(r!["metadata"]));
  assert.deepEqual([meta.code, meta.table, meta.step, typeof meta.permission], ["forbidden", "settings", "insert", "string"]);
  assert.equal(JSON.stringify(r).includes("SECRET"), false);
});

test("a failure keeps the rollback, uses the operation name and continues the chain", async () => {
  const { storage, rows, system } = await open();
  await storage.transaction(system, (tx) => tx.audit({ action: "test.first" }));
  await assert.rejects(storage.transaction(system, async (tx) => {
    await tx.insert("settings", { key: "a", value: "1" });
    await tx.audit({ action: "test.lost" });
    await tx.insert("settings", { key: "a", value: "2" });
  }, { action: "settings.update", entityType: "setting", entityId: "a" }), code("unique"));
  const all = rows();
  assert.deepEqual(all.map((r) => [r["seq"], r["action"], r["outcome"]]), [[2, "test.first", "success"], [3, "settings.update", "failure"]]);
  assert.equal(all[1]!["entity_id"], "a");
  assert.equal(all[1]!["prev_hmac"], all[0]!["hmac"]);
  assert.equal(await storage.read(system, async (r) => (await r.list("settings")).length), 0);
});

test("a refusal caught inside the callback is still recorded", async () => {
  const { storage, rows, user } = await open();
  await assert.rejects(storage.transaction(user, async (tx) => {
    await tx.insert("settings", { key: "k", value: "v" }).catch(() => undefined);
  }), code("forbidden"));
  assert.deepEqual(rows().map((r) => r["outcome"]), ["denied"]);
});

test("require() and refused reads are recorded; other read errors and successes are not", async () => {
  const { storage, rows, user, system } = await open();
  await assert.rejects(storage.transaction(user, async (tx) => tx.require("sales.void")), code("forbidden"));
  await assert.rejects(storage.read(user, (r) => r.list("audit_events")), code("forbidden"));
  await assert.rejects(storage.read(system, (r) => r.list("nope")), code("invalid"));
  await storage.transaction(system, async () => undefined);
  assert.deepEqual(rows().map((r) => r["outcome"]), ["denied", "denied"]);
});

test("an unknown user is recorded without a user id; an anonymous call is not recorded", async () => {
  const { storage, rows, pharmacyId } = await open();
  await assert.rejects(storage.transaction({ pharmacyId, userId: "ghost" }, async () => undefined), code("forbidden"));
  await assert.rejects(storage.transaction({ pharmacyId }, async () => undefined), code("forbidden"));
  assert.equal(rows().length, 1);
  assert.equal(rows()[0]!["user_id"], null);
});

test("if recording fails the original error survives and the hook is told", async () => {
  const seen: string[] = [];
  let keyLost = false; // the key works for the setup (which now signs its own event) and is lost afterwards
  const { storage, rows, user, system } = await open({
    audit: { version: 1, sign: (text) => { if (keyLost) throw new Error("no key"); return sign(text); } },
    onAuditFailure: (e) => { seen.push(e.code); throw new Error("hook"); },
  });
  keyLost = true;
  await assert.rejects(storage.transaction(user, (tx) => tx.insert("settings", { key: "k", value: "v" })), code("forbidden"));
  assert.deepEqual(seen, ["invalid"]);
  assert.equal(rows().length, 0);
  keyLost = false;
  await storage.transaction(system, (tx) => tx.insert("settings", { key: "k", value: "v" })); // not left inside a transaction
});

test("without a signer nothing is recorded; a bad operation name is refused up front", async () => {
  const plain = await open({});
  await assert.rejects(plain.storage.transaction(plain.user, async (tx) => tx.require("sales.void")), code("forbidden"));
  assert.equal(plain.rows().length, 0);
  const { storage, rows, system } = await open();
  let ran = false;
  await assert.rejects(storage.transaction(system, async () => { ran = true; }, { action: "Bad Name" }), code("invalid"));
  assert.equal(ran, false);
  assert.equal(rows().length, 0);
});
