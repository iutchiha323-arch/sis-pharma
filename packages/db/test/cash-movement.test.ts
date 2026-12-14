// Task 4.18.3. Deposit and withdrawal in the cash drawer, on real storage (in memory), real permission checks and the real audit chain.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { CASH_MONEY_MAX } from "../../core/src/cash-shift.ts";
import { CashMovementError, getCashDrawer, listCashMovements, recordCashMovement, type CashMovementInput } from "../../core/src/cash-movement.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
type Who = { pharmacyId: string; userId: string };

let clock = 1_700_000_000_000;
let counter = 0;
/** A valid request id (UUID shape), different every time. */
const rid = (): string => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

async function setup() {
  const db = new DatabaseSync(":memory:");
  const driver: SqlDriver = {
    exec: async (sql) => { db.exec(sql); },
    all: async (sql, p = []) => db.prepare(sql).all(...p).map((r) => ({ ...r })),
    run: async (sql, p) => ({ changes: Number(db.prepare(sql).run(...p).changes) }),
    close: async () => db.close(),
  };
  // A clock that always moves forward, so "newest first" is exact.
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
  /** Raw drawer rows that other tasks will write (sales 4.21, refunds 4.25): inserted here only to prove the balance counts them. */
  const raw = (who: Who, shiftId: string, type: string, amount: number) =>
    store.transaction(who, (tx) => tx.insert("cash_movements", { shift_id: shiftId, type, amount, reason: null }), { action: "test.raw", entityType: "cash_movement" });
  const n = (t: string) => Number((db.prepare(`SELECT count(*) AS c FROM ${t}`).get() as { c: number }).c);
  const movements = () => n("cash_movements");
  const auditRows = (...actions: string[]) =>
    db.prepare(`SELECT action, entity_type, entity_id, metadata FROM audit_events WHERE action IN (${actions.map(() => "?").join(",")}) ORDER BY seq`).all(...actions) as
      { action: string; entity_type: string; entity_id: string; metadata: string | null }[];
  return { db, store, owner, userWith, register, raw, movements, auditRows };
}
const codeOf = async (work: () => Promise<unknown>): Promise<string> => {
  try { await work(); } catch (e) { assert.ok(e instanceof CashMovementError, "must be a CashMovementError"); assert.equal(e.message, `cash movement error: ${e.code}`); return e.code; }
  return "no error";
};
const input = (over: Partial<CashMovementInput> = {}): CashMovementInput => ({ requestId: rid(), kind: "deposit", amount: 500, reason: "تغذية الصندوق", ...over });

/** A manager with an open shift of 1000 on the default register. */
async function withShift() {
  const s = await setup();
  const manager = await s.userWith("manager", "mgr1");
  const shift = await openShift(s.store, manager, { openingAmount: 1_000 });
  return { ...s, manager, shift };
}

test("a deposit is stored positive, a withdrawal negative, the balance follows, each with one signed audit event", async () => {
  const { store, db, manager, shift, auditRows } = await withShift();
  const dep = await recordCashMovement(store, manager, input({ kind: "deposit", amount: 500, reason: "  تغذية   الصندوق " }));
  assert.equal(dep.balanceAfter, 1_500);
  assert.equal(dep.amount, 500);
  assert.equal(dep.shiftId, shift.shiftId);
  const wd = await recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 300, reason: "سحب للبنك" }));
  assert.equal(wd.balanceAfter, 1_200);
  assert.equal(wd.amount, -300);
  const rows = db.prepare("SELECT id, type, amount, reason, shift_id, payment_id FROM cash_movements ORDER BY created_at").all() as Record<string, unknown>[];
  assert.deepEqual(rows.map((r) => [r["type"], r["amount"], r["reason"], r["shift_id"], r["payment_id"]]), [
    ["deposit", 500, "تغذية الصندوق", shift.shiftId, null], ["withdrawal", -300, "سحب للبنك", shift.shiftId, null],
  ]);
  assert.equal(rows[0]?.["id"], dep.movementId);
  const audit = auditRows("cash.deposit", "cash.withdrawal");
  assert.deepEqual(audit.map((a) => a.action), ["cash.deposit", "cash.withdrawal"]);
  assert.deepEqual(JSON.parse(audit[0]?.metadata ?? "null"), { amount: "500" });
  assert.deepEqual(JSON.parse(audit[1]?.metadata ?? "null"), { amount: "300" });
  for (const a of audit) assert.doesNotMatch(a.metadata ?? "", /الصندوق|البنك/, "no reason text in an audit event");
});

test("a withdrawal of the whole balance is allowed, one more is refused and nothing is written", async () => {
  const { store, manager, movements } = await withShift();
  assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 1_001 }))), "insufficient_cash");
  assert.equal(movements(), 0);
  const all = await recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 1_000 }));
  assert.equal(all.balanceAfter, 0);
  assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 1 }))), "insufficient_cash");
  assert.equal(movements(), 1);
  assert.equal((await recordCashMovement(store, manager, input({ kind: "deposit", amount: 1 }))).balanceAfter, 1);
});

test("the balance counts every movement of the shift, not only the manual ones", async () => {
  const { store, manager, shift, raw } = await withShift();
  await raw(manager, shift.shiftId, "sale", 2_000);
  await raw(manager, shift.shiftId, "refund", -500);
  await raw(manager, shift.shiftId, "expense", -100);
  assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 2_401 }))), "insufficient_cash");
  const ok = await recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 2_400 }));
  assert.equal(ok.balanceAfter, 0);
});

test("every bad value is refused and nothing is written", async () => {
  const { store, manager, movements } = await withShift();
  for (const bad of ["", "x", "00000000-0000-4000-8000-00000000000", 5, null, undefined]) {
    assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ requestId: bad as string }))), "request_invalid");
  }
  for (const bad of ["sale", "refund", "", null, undefined, 1]) {
    assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ kind: bad as "deposit" }))), "kind_invalid");
  }
  for (const bad of [0, -5, 1.5, NaN, "5", null, undefined]) {
    assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ amount: bad as number }))), "amount_invalid");
  }
  assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ amount: CASH_MONEY_MAX + 1 }))), "amount_too_large");
  for (const bad of ["", "   ", "a\u0000b", "ا".repeat(201), 5, null, undefined]) {
    assert.equal(await codeOf(() => recordCashMovement(store, manager, input({ reason: bad as string }))), "reason_required");
  }
  assert.equal(movements(), 0);
});

test("without an open shift nothing can be recorded, and after the close neither", async () => {
  const { store, owner, manager, shift, userWith, movements } = await withShift();
  assert.equal(await codeOf(() => recordCashMovement(store, owner, input())), "no_open_shift");
  await recordCashMovement(store, manager, input());
  await store.transaction(owner, (tx) => tx.update("shifts", shift.shiftId, { status: "closed", closed_at: clock + 1, closing_amount: 1_500 }), { action: "test.close", entityType: "shift" });
  assert.equal(await codeOf(() => recordCashMovement(store, manager, input())), "no_open_shift");
  assert.equal(movements(), 1);
  void userWith;
});

test("a cashier has shifts.open but not cash.movements: refused, nothing written", async () => {
  const { store, userWith, register, movements } = await withShift();
  const cashier = await userWith("cashier", "cash1");
  await openShift(store, cashier, { cashRegisterId: await register("Register 2"), openingAmount: 100 });
  assert.equal(await codeOf(() => recordCashMovement(store, cashier, input())), "forbidden");
  const keeper = await userWith("storekeeper", "keep1");
  assert.equal(await codeOf(() => recordCashMovement(store, keeper, input())), "forbidden");
  assert.equal(movements(), 0);
});

test("the same request sent twice is applied once, even with other content, even at the same time", async () => {
  const { store, manager, movements } = await withShift();
  const first = input({ amount: 100 });
  await recordCashMovement(store, manager, first);
  assert.equal(await codeOf(() => recordCashMovement(store, manager, first)), "duplicate_request");
  assert.equal(await codeOf(() => recordCashMovement(store, manager, { ...first, kind: "withdrawal", amount: 5, reason: "other" })), "duplicate_request");
  assert.equal(movements(), 1);
  const twin = input({ amount: 50 });
  const results = await Promise.allSettled([recordCashMovement(store, manager, twin), recordCashMovement(store, manager, twin)]);
  assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(movements(), 2);
  assert.equal((await getCashDrawer(store, manager))?.summary.balance, 1_150);
});

test("each person's movement goes on that person's own shift", async () => {
  const { store, owner, manager, shift, register, db } = await withShift();
  const second = await register("Register 2");
  const mine = await openShift(store, owner, { cashRegisterId: second, openingAmount: 10 });
  await recordCashMovement(store, owner, input({ amount: 7 }));
  await recordCashMovement(store, manager, input({ amount: 9 }));
  const rows = (db.prepare("SELECT shift_id, amount FROM cash_movements ORDER BY amount").all() as { shift_id: string; amount: number }[]).map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ shift_id: mine.shiftId, amount: 7 }, { shift_id: shift.shiftId, amount: 9 }]);
});

test("a movement can never be changed or deleted (append only)", async () => {
  const { store, manager, db } = await withShift();
  await recordCashMovement(store, manager, input());
  assert.throws(() => db.exec("UPDATE cash_movements SET amount = 1"), /append_only/);
  assert.throws(() => db.exec("DELETE FROM cash_movements"), /append_only/);
});

test("getCashDrawer: none without a shift, totals and balance with one, a cashier reads her own (4.19.2)", async () => {
  const { store, owner, manager, shift, raw, userWith, register } = await withShift();
  assert.equal(await getCashDrawer(store, owner), null);
  await recordCashMovement(store, manager, input({ kind: "deposit", amount: 500 }));
  await recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 200 }));
  await raw(manager, shift.shiftId, "sale", 1_000);
  const drawer = await getCashDrawer(store, manager);
  assert.equal(drawer?.shiftId, shift.shiftId);
  assert.equal(drawer?.openingAmount, 1_000);
  assert.equal(drawer?.summary.balance, 2_300);
  assert.equal(drawer?.summary.movementCount, 3);
  assert.deepEqual(drawer?.summary.totals, { sale: 1_000, refund: 0, purchase: 0, expense: 0, deposit: 500, withdrawal: -200, correction: 0 });
  const cashier = await userWith("cashier", "cash1");
  await openShift(store, cashier, { cashRegisterId: await register("Register 2"), openingAmount: 5 });
  const own = await getCashDrawer(store, cashier); // 4.19.2 settled the gap: she reads the movements of her OWN shift
  assert.equal(own?.openingAmount, 5);
  assert.equal(own?.summary.balance, 5);
  assert.equal(own?.summary.movementCount, 0);
});

test("listCashMovements: newest first, paged, own shift by default, another shift by id, filter refused when bad", async () => {
  const { store, manager, shift, userWith } = await withShift();
  const amounts = [10, 20, 30, 40, 50];
  for (const amount of amounts) await recordCashMovement(store, manager, input({ amount }));
  const all = (await listCashMovements(store, manager)).items;
  assert.deepEqual(all.map((m) => m.amount), [50, 40, 30, 20, 10]);
  assert.deepEqual(all[0] && [all[0].type, all[0].reason, all[0].shiftId], ["deposit", "تغذية الصندوق", shift.shiftId]);
  assert.ok((all[0]?.createdAt ?? 0) > (all[4]?.createdAt ?? 0));
  assert.equal(all[0]?.createdBy, manager.userId);
  assert.deepEqual((await listCashMovements(store, manager, { limit: 2, offset: 2 })).items.map((m) => m.amount), [30, 20]);
  const accountant = await userWith("accountant", "acct1");
  assert.equal((await listCashMovements(store, accountant)).items.length, 0, "the accountant has no open shift of her own");
  assert.equal((await listCashMovements(store, accountant, { shiftId: shift.shiftId })).items.length, 5, "but finance.view reads any shift");
  for (const bad of [{ limit: 0 }, { limit: 201 }, { limit: 1.5 }, { offset: -1 }, { shiftId: "" }]) {
    assert.equal(await codeOf(() => listCashMovements(store, manager, bad)), "filter_invalid");
  }
  const keeper = await userWith("storekeeper", "keep1");
  assert.equal(await codeOf(() => listCashMovements(store, keeper, { shiftId: shift.shiftId })), "forbidden");
});

test("a damaged history (a wrong sign written behind the rules) is reported, never summed", async () => {
  const { store, manager, shift, raw } = await withShift();
  await raw(manager, shift.shiftId, "sale", -50);
  assert.equal(await codeOf(() => recordCashMovement(store, manager, input())), "history_invalid");
  assert.equal(await codeOf(() => getCashDrawer(store, manager)), "history_invalid");
});

test("the audit chain stays valid after movements and refusals", async () => {
  const { store, owner, manager } = await withShift();
  await recordCashMovement(store, manager, input());
  await codeOf(() => recordCashMovement(store, manager, input({ kind: "withdrawal", amount: 99_999 })));
  await codeOf(() => recordCashMovement(store, owner, input()));
  const verdict = await store.verifyAuditChain(owner, { maxIssues: 100 });
  assert.equal(verdict.issues.length, 0);
});
