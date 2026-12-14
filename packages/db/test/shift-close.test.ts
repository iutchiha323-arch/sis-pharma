// Task 4.19.3. Closing a shift in storage, on real storage (in memory), real permission checks and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createUser } from "../../core/src/user-management.ts";
import { getCurrentShift, openShift } from "../../core/src/shift-open.ts";
import { CASH_MONEY_MAX } from "../../core/src/cash-shift.ts";
import { CashMovementError, getCashDrawer, listCashMovements, recordCashMovement } from "../../core/src/cash-movement.ts";
import { ShiftClosingError, closeShift } from "../../core/src/shift-close-store.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
type Who = { pharmacyId: string; userId: string };
let clock = 1_700_000_000_000;
let counter = 0;
const rid = (): string => `00000000-0000-4000-8000-${String(++counter + 9000).padStart(12, "0")}`;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  const store = await openStorage(driver, { now: () => ++clock, audit: { version: 1, sign: createHmacSigner("7c".repeat(32)) } });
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
  const register = (name: string) =>
    store.transaction(owner, (tx) => tx.insert("cash_registers", { name, status: "active" }), { action: "test.register", entityType: "cash_register" });
  /** A raw movement, as 4.21 will write it (sale, refund) under the person's own right. */
  const raw = (who: Who, shiftId: string, type: string, amount: number) =>
    store.transaction(who, (tx) => tx.insert("cash_movements", { shift_id: shiftId, type, amount, reason: null }), { action: "test.raw", entityType: "cash_movement" });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const shiftRow = (id: string) => db.prepare("SELECT * FROM shifts WHERE id = ?").get(id) as Record<string, unknown>;
  const auditRows = (...actions: string[]) =>
    db.prepare(`SELECT action, entity_type, entity_id, metadata FROM audit_events WHERE action IN (${actions.map(() => "?").join(",")}) ORDER BY seq`).all(...actions) as
      { action: string; entity_type: string; entity_id: string; metadata: string | null }[];
  /** The close events that were written (a refusal is recorded by the storage layer too, under the same action, with a `code` and no numbers). */
  const closeEvents = () => auditRows("shift.close").filter((a) => (a.metadata ?? "").includes('"counted"'));
  const refusalEvents = () => auditRows("shift.close").filter((a) => (a.metadata ?? "").includes('"code"'));
  return { db, store, owner, userWith, register, raw, n, shiftRow, auditRows, closeEvents, refusalEvents };
}
const codeOf = async (work: () => Promise<unknown>): Promise<string> => {
  try { await work(); } catch (e) { assert.ok(e instanceof ShiftClosingError, "must be a ShiftClosingError"); assert.equal(e.message, `shift closing error: ${e.code}`); return e.code; }
  return "no error";
};

/** A cashier with an open shift (opening 10_000) and a sale of 5_000 and a refund of 1_000: expected cash 14_000. */
async function cashierShift() {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  const shift = await openShift(s.store, cashier, { openingAmount: 10_000 });
  await s.raw(cashier, shift.shiftId, "sale", 5_000);
  await s.raw(cashier, shift.shiftId, "refund", -1_000);
  return { ...s, cashier, shift };
}

test("a cashier closes her own shift: counted, expected and difference are stored, the register is free, one audit event", async () => {
  const { store, cashier, shift, shiftRow, closeEvents, n } = await cashierShift();
  const movementsBefore = n("cash_movements");
  const r = await closeShift(store, cashier, { countedAmount: 14_000 }, { now: () => clock + 10 });
  assert.equal(r.shiftId, shift.shiftId);
  assert.equal(r.expected, 14_000);
  assert.equal(r.counted, 14_000);
  assert.equal(r.difference, 0);
  assert.equal(r.kind, "balanced");
  assert.equal(r.opening, 10_000);
  assert.equal(r.movementCount, 2);
  assert.equal(r.totals.sale, 5_000);
  assert.equal(r.totals.refund, -1_000);
  const row = shiftRow(shift.shiftId);
  assert.equal(row["status"], "closed");
  assert.equal(row["closing_amount"], 14_000);
  assert.equal(row["closed_at"], r.closedAt);
  assert.equal(row["opening_amount"], 10_000, "the opening amount is untouched");
  assert.equal(row["row_version"], 2);
  assert.equal(n("cash_movements"), movementsBefore, "closing writes no cash movement");
  const audit = closeEvents();
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.entity_type, "shift");
  assert.equal(audit[0]?.entity_id, shift.shiftId);
  assert.deepEqual(JSON.parse(audit[0]?.metadata ?? "null"), {
    counted: "14000", expected: "14000", difference: "0", kind: "balanced", opening: "10000", movements: "2",
  });
  assert.equal(await getCurrentShift(store, cashier), null, "she has no open shift any more");
});

test("a shortage and a surplus are stored and audited, never corrected", async () => {
  const short = await cashierShift();
  const a = await closeShift(short.store, short.cashier, { countedAmount: 13_500 });
  assert.equal(a.kind, "shortage");
  assert.equal(a.difference, -500);
  assert.equal(short.shiftRow(short.shift.shiftId)["closing_amount"], 13_500, "what was counted is stored as it is");
  assert.deepEqual(JSON.parse(short.closeEvents()[0]?.metadata ?? "null"), {
    counted: "13500", expected: "14000", difference: "-500", kind: "shortage", opening: "10000", movements: "2",
  });
  const over = await cashierShift();
  const b = await closeShift(over.store, over.cashier, { countedAmount: 14_250 });
  assert.equal(b.kind, "surplus");
  assert.equal(b.difference, 250);
  assert.equal(JSON.parse(over.closeEvents()[0]?.metadata ?? "null").difference, "250");
});

test("an empty drawer counted as zero is allowed", async () => {
  const { store, cashier, shiftRow, shift } = await cashierShift();
  const r = await closeShift(store, cashier, { countedAmount: 0 });
  assert.equal(r.difference, -14_000);
  assert.equal(shiftRow(shift.shiftId)["closing_amount"], 0);
});

test("a shift with no movement closes against its opening amount", async () => {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  const shift = await openShift(s.store, cashier, { openingAmount: 700 });
  const r = await closeShift(s.store, cashier, { countedAmount: 700 });
  assert.equal(r.expected, 700);
  assert.equal(r.movementCount, 0);
  assert.equal(r.kind, "balanced");
  assert.equal(s.shiftRow(shift.shiftId)["status"], "closed");
});

test("expected cash counts the deposit and the withdrawal of the manager and what the cashier writes", async () => {
  const s = await setup();
  const manager = await s.userWith("manager", "mgr1");
  const shift = await openShift(s.store, manager, { openingAmount: 1_000 });
  await recordCashMovement(s.store, manager, { requestId: rid(), kind: "deposit", amount: 500, reason: "تغذية" });
  await recordCashMovement(s.store, manager, { requestId: rid(), kind: "withdrawal", amount: 200, reason: "سحب" });
  await s.raw(manager, shift.shiftId, "sale", 300);
  const r = await closeShift(s.store, manager, { countedAmount: 1_600 });
  assert.equal(r.expected, 1_600);
  assert.equal(r.kind, "balanced");
  assert.equal(r.totals.deposit, 500);
  assert.equal(r.totals.withdrawal, -200);
});

test("expected cash may be below zero (refunds above the cash): it is reported as it is", async () => {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  const shift = await openShift(s.store, cashier, { openingAmount: 100 });
  await s.raw(cashier, shift.shiftId, "refund", -400);
  const r = await closeShift(s.store, cashier, { countedAmount: 0 });
  assert.equal(r.expected, -300);
  assert.equal(r.difference, 300);
  assert.equal(r.kind, "surplus");
});

test("the register is free after the close: another person opens it, and the same person opens a new shift", async () => {
  const { store, cashier, shift, userWith, register } = await cashierShift();
  const other = await userWith("cashier", "cash2");
  await assert.rejects(() => openShift(store, other, { cashRegisterId: shift.cashRegisterId, openingAmount: 1 }), { code: "register_busy" });
  await closeShift(store, cashier, { countedAmount: 14_000 });
  const next = await openShift(store, other, { cashRegisterId: shift.cashRegisterId, openingAmount: 14_000 });
  assert.equal(next.cashRegisterId, shift.cashRegisterId);
  const again = await openShift(store, cashier, { cashRegisterId: await register("Register 2"), openingAmount: 0 });
  assert.ok(again.shiftId);
});

test("a second close is refused and changes nothing (without and with the shift id)", async () => {
  const { store, cashier, shift, shiftRow, closeEvents, n } = await cashierShift();
  await closeShift(store, cashier, { countedAmount: 14_000 });
  const before = shiftRow(shift.shiftId);
  assert.equal(await codeOf(() => closeShift(store, cashier, { countedAmount: 1 })), "no_open_shift");
  assert.equal(await codeOf(() => closeShift(store, cashier, { countedAmount: 1, shiftId: shift.shiftId })), "shift_already_closed");
  assert.deepEqual(shiftRow(shift.shiftId), before, "the closed row is untouched");
  assert.equal(closeEvents().length, 1, "one close event only");
  assert.equal(n("cash_movements"), 2);
});

test("two closes of the same shift at the same time: exactly one wins", async () => {
  const { store, cashier, shift, shiftRow, closeEvents } = await cashierShift();
  const results = await Promise.allSettled([
    closeShift(store, cashier, { countedAmount: 14_000, shiftId: shift.shiftId }),
    closeShift(store, cashier, { countedAmount: 9_999, shiftId: shift.shiftId }),
  ]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
  assert.ok(lost?.reason instanceof ShiftClosingError);
  assert.equal((lost.reason as ShiftClosingError).code, "shift_already_closed");
  assert.equal(closeEvents().length, 1);
  assert.equal(shiftRow(shift.shiftId)["status"], "closed");
});

test("no open shift: refused", async () => {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  assert.equal(await codeOf(() => closeShift(s.store, cashier, { countedAmount: 0 })), "no_open_shift");
  assert.equal(s.n("shifts"), 0);
});

test("every bad counted amount is refused BEFORE the transaction: nothing is written, not even a failure event", async () => {
  const { store, cashier, shift, shiftRow, db } = await cashierShift();
  const events = () => Number((db.prepare("SELECT count(*) AS c FROM audit_events").get() as { c: number }).c);
  const before = events();
  const bad: [unknown, string][] = [
    [-1, "counted_invalid"], [0.5, "counted_invalid"], [Number.NaN, "counted_invalid"], [Number.POSITIVE_INFINITY, "counted_invalid"],
    ["100", "counted_invalid"], [null, "counted_invalid"], [undefined, "counted_invalid"], [Number.MAX_SAFE_INTEGER + 2, "counted_invalid"],
    [CASH_MONEY_MAX + 1, "counted_too_large"],
  ];
  for (const [value, expected] of bad) {
    assert.equal(await codeOf(() => closeShift(store, cashier, { countedAmount: value as number })), expected, String(value));
  }
  assert.equal(events(), before);
  assert.equal(shiftRow(shift.shiftId)["status"], "open");
});

test("the largest counted amount is accepted", async () => {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  await openShift(s.store, cashier, { openingAmount: 0 });
  const r = await closeShift(s.store, cashier, { countedAmount: CASH_MONEY_MAX });
  assert.equal(r.counted, CASH_MONEY_MAX);
  assert.equal(r.kind, "surplus");
});

test("a bad shift id is refused before the transaction", async () => {
  const { store, cashier } = await cashierShift();
  assert.equal(await codeOf(() => closeShift(store, cashier, { countedAmount: 0, shiftId: "" })), "shift_invalid");
  assert.equal(await codeOf(() => closeShift(store, cashier, { countedAmount: 0, shiftId: 5 as unknown as string })), "shift_invalid");
});

test("permissions: a storekeeper (no right to close) is refused and the shift stays open; cashier, pharmacist, manager and owner may close", async () => {
  const { store, userWith, shift, shiftRow, closeEvents, register } = await cashierShift();
  const keeper = await userWith("storekeeper", "keep1");
  assert.equal(await codeOf(() => closeShift(store, keeper, { countedAmount: 0 })), "forbidden");
  assert.equal(await codeOf(() => closeShift(store, keeper, { countedAmount: 0, shiftId: shift.shiftId })), "forbidden");
  assert.equal(shiftRow(shift.shiftId)["status"], "open");
  assert.equal(closeEvents().length, 0);
  for (const role of ["pharmacist", "manager"]) {
    const who = await userWith(role, `${role}1`);
    const own = await openShift(store, who, { cashRegisterId: await register(`Register ${role}`), openingAmount: 5 });
    const r = await closeShift(store, who, { countedAmount: 5 });
    assert.equal(r.shiftId, own.shiftId, role);
  }
});
test("the owner closes her own shift", async () => {
  const s = await setup();
  const shift = await openShift(s.store, s.owner, { openingAmount: 40 });
  const r = await closeShift(s.store, s.owner, { countedAmount: 40 });
  assert.equal(r.shiftId, shift.shiftId);
});

test("another person's shift cannot be closed: not_own_shift for a manager who sees it, shift_not_found for a cashier who does not", async () => {
  const { store, userWith, shift, shiftRow, closeEvents } = await cashierShift();
  const manager = await userWith("manager", "mgr1");
  assert.equal(await codeOf(() => closeShift(store, manager, { countedAmount: 14_000, shiftId: shift.shiftId })), "not_own_shift");
  const cashier2 = await userWith("cashier", "cash2");
  assert.equal(await codeOf(() => closeShift(store, cashier2, { countedAmount: 14_000, shiftId: shift.shiftId })), "shift_not_found");
  assert.equal(await codeOf(() => closeShift(store, cashier2, { countedAmount: 0, shiftId: "00000000-0000-4000-8000-00000000dead" })), "shift_not_found");
  assert.equal(shiftRow(shift.shiftId)["status"], "open");
  assert.equal(closeEvents().length, 0);
  // the manager without her own open shift cannot close "the" shift of somebody else by leaving the id out
  assert.equal(await codeOf(() => closeShift(store, manager, { countedAmount: 14_000 })), "no_open_shift");
});

test("a damaged history (a sale with a negative sign) is refused: the shift stays open", async () => {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  const shift = await openShift(s.store, cashier, { openingAmount: 100 });
  await s.raw(cashier, shift.shiftId, "sale", -50);
  assert.equal(await codeOf(() => closeShift(s.store, cashier, { countedAmount: 100 })), "history_invalid");
  assert.equal(s.shiftRow(shift.shiftId)["status"], "open");
  assert.equal(s.closeEvents().length, 0);
});

test("the close time: after the opening, and a clock moved backwards cannot put it before the opening", async () => {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  const shift = await openShift(s.store, cashier, { openingAmount: 100 });
  const openedAt = Number(s.shiftRow(shift.shiftId)["created_at"]);
  const r = await closeShift(s.store, cashier, { countedAmount: 100 }, { now: () => openedAt - 5_000 });
  assert.equal(r.closedAt, openedAt);
  assert.equal(s.shiftRow(shift.shiftId)["closed_at"], openedAt);
  const s2 = await setup();
  const c2 = await s2.userWith("cashier", "cash1");
  await openShift(s2.store, c2, { openingAmount: 1 });
  const later = clock + 100_000;
  const r2 = await closeShift(s2.store, c2, { countedAmount: 1 }, { now: () => later });
  assert.equal(r2.closedAt, later);
});

test("after the close: no more deposit or withdrawal on it, her movements are still readable, her shift list is empty", async () => {
  const s = await setup();
  const manager = await s.userWith("manager", "mgr1");
  const shift = await openShift(s.store, manager, { openingAmount: 1_000 });
  await recordCashMovement(s.store, manager, { requestId: rid(), kind: "deposit", amount: 500, reason: "تغذية" });
  await closeShift(s.store, manager, { countedAmount: 1_500 });
  try {
    await recordCashMovement(s.store, manager, { requestId: rid(), kind: "deposit", amount: 1, reason: "x" });
    assert.fail("must be refused");
  } catch (e) {
    assert.ok(e instanceof CashMovementError);
    assert.equal(e.code, "no_open_shift");
  }
  assert.equal(await getCashDrawer(s.store, manager), null);
  const list = await listCashMovements(s.store, manager, { shiftId: shift.shiftId });
  assert.equal(list.items.length, 1, "the closed shift keeps its history");
});

test("a cashier still reads the movements of her CLOSED shift (4.19.2) and not another person's", async () => {
  const { store, cashier, shift, userWith } = await cashierShift();
  await closeShift(store, cashier, { countedAmount: 14_000 });
  assert.equal((await listCashMovements(store, cashier, { shiftId: shift.shiftId })).items.length, 2);
  const other = await userWith("cashier", "cash2");
  assert.equal((await listCashMovements(store, other, { shiftId: shift.shiftId })).items.length, 0);
});

test("the database refuses to delete a shift or to change a movement, even after the close", async () => {
  const { store, cashier, shift, db } = await cashierShift();
  await closeShift(store, cashier, { countedAmount: 14_000 });
  assert.throws(() => db.prepare("DELETE FROM shifts WHERE id = ?").run(shift.shiftId));
  assert.throws(() => db.prepare("UPDATE cash_movements SET amount = 1 WHERE shift_id = ?").run(shift.shiftId));
  assert.throws(() => db.prepare("DELETE FROM cash_movements WHERE shift_id = ?").run(shift.shiftId));
});

test("the audit chain stays valid after closes and refusals, and no audit event holds a typed text", async () => {
  const { store, owner, cashier, shift, userWith, closeEvents, refusalEvents } = await cashierShift();
  const keeper = await userWith("storekeeper", "keep1");
  await codeOf(() => closeShift(store, keeper, { countedAmount: 1 }));
  await codeOf(() => closeShift(store, cashier, { countedAmount: -1 }));
  await closeShift(store, cashier, { countedAmount: 14_000, shiftId: shift.shiftId });
  await codeOf(() => closeShift(store, cashier, { countedAmount: 14_000, shiftId: shift.shiftId }));
  const verdict = await store.verifyAuditChain(owner, { maxIssues: 100 });
  assert.equal(verdict.issues.length, 0);
  assert.equal(closeEvents().length, 1);
  assert.ok(refusalEvents().length >= 2, "the refusals inside the transaction are recorded as failures");
  for (const a of closeEvents()) assert.match(a.metadata ?? "", /^\{("[a-z]+":"-?\d+"|"kind":"[a-z]+"|,)+\}$/u, "numbers and the kind only");
});
