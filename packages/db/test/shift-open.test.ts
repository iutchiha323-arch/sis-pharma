// Task 4.18.2. Opening a shift, on real storage (in memory), real permission checks and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createUser } from "../../core/src/user-management.ts";
import { DEFAULT_REGISTER_NAME, ShiftOpenError, getCurrentShift, listCashRegisters, openShift } from "../../core/src/shift-open.ts";
import { CASH_MONEY_MAX } from "../../core/src/cash-shift.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
type Who = { pharmacyId: string; userId: string };

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
  const { pharmacyId, userId } = await store.setupFirstOwner({
    pharmacy: { name: "P", currency_code: "YER" }, owner: { username: "owner", display_name: "Owner", password_hash: HASH },
    access: DEFAULT_ACCESS_CATALOG,
  });
  const owner: Who = { pharmacyId, userId };
  const userWith = async (role: string, username: string): Promise<Who> => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId: id } = await createUser(deps, owner, { username, displayName: username, password: "correct-horse-9", role });
    return { pharmacyId, userId: id };
  };
  const register = (who: Who, name: string, status = "active") =>
    store.transaction(who, (tx) => tx.insert("cash_registers", { name, status }), { action: "test.register", entityType: "cash_register" });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  /** Shifts and registers only: a refused attempt is itself recorded by the storage layer as a failure event. */
  const counts = () => ({ shifts: n("shifts"), registers: n("cash_registers"), movements: n("cash_movements") });
  const auditRows = (...actions: string[]) =>
    db.prepare(`SELECT action, entity_type, entity_id, metadata FROM audit_events WHERE action IN (${actions.map(() => "?").join(",")}) ORDER BY seq`).all(...actions) as
      { action: string; entity_type: string; entity_id: string; metadata: string | null }[];
  return { db, store, owner, userWith, register, counts, auditRows };
}
const codeOf = async (work: () => Promise<unknown>): Promise<string> => {
  try { await work(); } catch (e) { assert.ok(e instanceof ShiftOpenError, "must be a ShiftOpenError"); assert.equal(e.message, `shift open error: ${e.code}`); return e.code; }
  return "no error";
};

test("a cashier opens a shift: the default register is created, one shift row, two signed audit events, no cash movement", async () => {
  const { store, db, userWith, counts, auditRows } = await setup();
  const cashier = await userWith("cashier", "cash1");
  const r = await openShift(store, cashier, { openingAmount: 50_000 });
  assert.equal(r.registerCreated, true);
  assert.equal(r.openingAmount, 50_000);
  assert.deepEqual(counts(), { shifts: 1, registers: 1, movements: 0 });
  const shift = db.prepare("SELECT * FROM shifts WHERE id = ?").get(r.shiftId) as Record<string, unknown>;
  assert.equal(shift["status"], "open");
  assert.equal(shift["user_id"], cashier.userId);
  assert.equal(shift["cash_register_id"], r.cashRegisterId);
  assert.equal(shift["opening_amount"], 50_000);
  assert.equal(shift["closed_at"], null);
  assert.equal(shift["closing_amount"], null);
  assert.equal((db.prepare("SELECT name FROM cash_registers WHERE id = ?").get(r.cashRegisterId) as { name: string }).name, DEFAULT_REGISTER_NAME);
  const audit = auditRows("shift.open", "cash_register.create");
  assert.deepEqual(audit.map((a) => a.action), ["cash_register.create", "shift.open"]);
  assert.equal(audit[1]?.entity_id, r.shiftId);
  assert.deepEqual(JSON.parse(audit[1]?.metadata ?? "null"), { openingAmount: "50000" });
  for (const a of audit) assert.doesNotMatch(a.metadata ?? "", /الصندوق/, "no register name in an audit event");
});

test("an opening amount of zero is allowed", async () => {
  const { store, userWith } = await setup();
  const cashier = await userWith("cashier", "cash1");
  const r = await openShift(store, cashier, { openingAmount: 0 });
  assert.equal(r.openingAmount, 0);
});

test("every bad amount is refused and nothing is written", async () => {
  const { store, userWith, counts } = await setup();
  const cashier = await userWith("cashier", "cash1");
  for (const bad of [-1, 1.5, NaN, Infinity, "100", null, undefined]) {
    assert.equal(await codeOf(() => openShift(store, cashier, { openingAmount: bad as number })), "amount_invalid");
  }
  assert.equal(await codeOf(() => openShift(store, cashier, { openingAmount: CASH_MONEY_MAX + 1 })), "amount_too_large");
  assert.deepEqual(counts(), { shifts: 0, registers: 0, movements: 0 });
});

test("the same person cannot hold two open shifts, even on another register", async () => {
  const { store, owner, userWith, register, counts } = await setup();
  const cashier = await userWith("cashier", "cash1");
  const second = await register(owner, "Register 2");
  await openShift(store, cashier, { openingAmount: 100 });
  assert.equal(await codeOf(() => openShift(store, cashier, { openingAmount: 100 })), "user_has_open_shift");
  assert.equal(await codeOf(() => openShift(store, cashier, { cashRegisterId: second, openingAmount: 100 })), "user_has_open_shift");
  assert.equal(counts().shifts, 1);
});

test("a register with an open shift is busy for another person (the cashier cannot even see that shift)", async () => {
  const { store, userWith, counts } = await setup();
  const c1 = await userWith("cashier", "cash1");
  const c2 = await userWith("cashier", "cash2");
  const first = await openShift(store, c1, { openingAmount: 100 });
  assert.equal(await codeOf(() => openShift(store, c2, { openingAmount: 100 })), "register_busy");
  assert.equal(await codeOf(() => openShift(store, c2, { cashRegisterId: first.cashRegisterId, openingAmount: 100 })), "register_busy");
  assert.deepEqual(counts(), { shifts: 1, registers: 1, movements: 0 });
});

test("another person opens on another register; the default register is created once", async () => {
  const { store, owner, userWith, register, counts, auditRows } = await setup();
  const c1 = await userWith("cashier", "cash1");
  const c2 = await userWith("cashier", "cash2");
  const a = await openShift(store, c1, { openingAmount: 100 });
  const other = await register(owner, "Register 2");
  const b = await openShift(store, c2, { cashRegisterId: other, openingAmount: 200 });
  assert.notEqual(a.cashRegisterId, b.cashRegisterId);
  assert.equal(b.registerCreated, false);
  assert.deepEqual(counts(), { shifts: 2, registers: 2, movements: 0 });
  assert.equal(auditRows("cash_register.create").length, 1);
});

test("an unknown, invalid or inactive register is refused", async () => {
  const { store, owner, userWith, register, counts } = await setup();
  const cashier = await userWith("cashier", "cash1");
  const off = await register(owner, "Old", "inactive");
  assert.equal(await codeOf(() => openShift(store, cashier, { cashRegisterId: "00000000-0000-0000-0000-000000000000", openingAmount: 1 })), "register_not_found");
  assert.equal(await codeOf(() => openShift(store, cashier, { cashRegisterId: off, openingAmount: 1 })), "register_inactive");
  assert.equal(await codeOf(() => openShift(store, cashier, { cashRegisterId: "", openingAmount: 1 })), "register_invalid");
  assert.equal(await codeOf(() => openShift(store, cashier, { cashRegisterId: 5 as unknown as string, openingAmount: 1 })), "register_invalid");
  assert.equal(counts().shifts, 0);
});

test("without a register id an inactive register is skipped and the first active one is used", async () => {
  const { store, owner, userWith, register } = await setup();
  const cashier = await userWith("cashier", "cash1");
  await register(owner, "Old", "inactive");
  const good = await register(owner, "Good");
  const r = await openShift(store, cashier, { openingAmount: 5 });
  assert.equal(r.cashRegisterId, good);
  assert.equal(r.registerCreated, false);
});

test("a person without shifts.open is refused and nothing is written", async () => {
  const { store, userWith, counts } = await setup();
  const keeper = await userWith("storekeeper", "keep1");
  assert.equal(await codeOf(() => openShift(store, keeper, { openingAmount: 100 })), "forbidden");
  assert.deepEqual(counts(), { shifts: 0, registers: 0, movements: 0 });
});

test("the cashier may add a register at the first shift but cannot change one", async () => {
  const { store, userWith } = await setup();
  const cashier = await userWith("cashier", "cash1");
  const r = await openShift(store, cashier, { openingAmount: 1 });
  await assert.rejects(
    store.transaction(cashier, (tx) => tx.update("cash_registers", r.cashRegisterId, { name: "Renamed" }), { action: "test.rename", entityType: "cash_register" }),
    (e: unknown) => (e as { code?: string }).code === "forbidden",
  );
});

test("the owner and the manager can open a shift too", async () => {
  const { store, owner, userWith, register } = await setup();
  const manager = await userWith("manager", "mgr1");
  assert.equal((await openShift(store, owner, { openingAmount: 10 })).registerCreated, true);
  const second = await register(owner, "Register 2");
  assert.equal((await openShift(store, manager, { cashRegisterId: second, openingAmount: 10 })).registerCreated, false);
});

test("getCurrentShift: none before, own open shift after, never another person's, none after the close", async () => {
  const { store, owner, db, userWith } = await setup();
  const c1 = await userWith("cashier", "cash1");
  const c2 = await userWith("cashier", "cash2");
  assert.equal(await getCurrentShift(store, c1), null);
  const r = await openShift(store, c1, { openingAmount: 700 });
  const current = await getCurrentShift(store, c1);
  assert.equal(current?.id, r.shiftId);
  assert.equal(current?.openingAmount, 700);
  assert.equal(current?.registerName, DEFAULT_REGISTER_NAME);
  assert.ok((current?.openedAt ?? 0) > 0);
  assert.equal(await getCurrentShift(store, c2), null);
  const keeper = await userWith("storekeeper", "keep1");
  await assert.rejects(getCurrentShift(store, keeper), (e: unknown) => e instanceof ShiftOpenError && e.code === "forbidden");
  await store.transaction(owner, (tx) => tx.update("shifts", r.shiftId, { status: "closed", closed_at: Date.now(), closing_amount: 700 }), { action: "test.close", entityType: "shift" });
  assert.equal(await getCurrentShift(store, c1), null);
  assert.equal((db.prepare("SELECT count(*) AS c FROM shifts WHERE status = 'open'").get() as { c: number }).c, 0);
  const again = await openShift(store, c1, { openingAmount: 0 });
  assert.equal(again.cashRegisterId, r.cashRegisterId, "the register is free again after the close");
});

test("listCashRegisters: the cashier reads them, a storekeeper cannot", async () => {
  const { store, owner, userWith, register } = await setup();
  const cashier = await userWith("cashier", "cash1");
  const keeper = await userWith("storekeeper", "keep1");
  await register(owner, "B");
  await register(owner, "A", "inactive");
  const list = await listCashRegisters(store, cashier);
  assert.deepEqual(list.map((x) => [x.name, x.active]).sort(), [["A", false], ["B", true]]);
  await assert.rejects(listCashRegisters(store, keeper), (e: unknown) => e instanceof ShiftOpenError && e.code === "forbidden");
});

test("the audit chain stays valid after opening shifts and after refusals", async () => {
  const { store, owner, userWith } = await setup();
  const c1 = await userWith("cashier", "cash1");
  const c2 = await userWith("cashier", "cash2");
  await openShift(store, c1, { openingAmount: 100 });
  await codeOf(() => openShift(store, c2, { openingAmount: 100 })); // refused: busy
  await codeOf(() => openShift(store, c1, { openingAmount: 100 })); // refused: already open
  const verdict = await store.verifyAuditChain(owner, { maxIssues: 100 });
  assert.equal(verdict.issues.length, 0);
});
