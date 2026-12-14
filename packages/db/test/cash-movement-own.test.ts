// Task 4.19.2. Who reads the movements of a shift: a person who can close a shift (cashier, pharmacist) reads only the movements of HER OWN
// shifts; `cash.movements` and `finance.view` still read every shift. Real storage (in memory), real permission checks, real audit chain.
// This settles the KNOWN GAP of 4.18.3 (a cashier could not see the expected cash of her own shift when closing it).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createUser } from "../../core/src/user-management.ts";
import { openShift } from "../../core/src/shift-open.ts";
import { CashMovementError, getCashDrawer, listCashMovements, recordCashMovement } from "../../core/src/cash-movement.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
type Who = { pharmacyId: string; userId: string };
let clock = 1_700_000_000_000;
let counter = 0;
const rid = (): string => `00000000-0000-4000-8000-${String(++counter + 5000).padStart(12, "0")}`;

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
  /** A sale row, as 4.21 will write it, under the person's own right `sales.create`. */
  const sale = (who: Who, shiftId: string, amount: number) =>
    store.transaction(who, (tx) => tx.insert("cash_movements", { shift_id: shiftId, type: "sale", amount, reason: null }), { action: "test.sale", entityType: "cash_movement" });
  const closeShift = (who: Who, shiftId: string) =>
    store.transaction(who, (tx) => tx.update("shifts", shiftId, { status: "closed", closed_at: clock + 1, closing_amount: 0 }), { action: "test.close", entityType: "shift" });
  return { db, store, owner, userWith, register, sale, closeShift };
}
const codeOf = async (work: () => Promise<unknown>): Promise<string> => {
  try { await work(); } catch (e) { assert.ok(e instanceof CashMovementError); return e.code; }
  return "no error";
};

/** A manager shift with a deposit and a sale, and a cashier shift with one sale, each on its own register. */
async function twoShifts() {
  const s = await setup();
  const manager = await s.userWith("manager", "mgr1");
  const cashier = await s.userWith("cashier", "cash1");
  const mShift = await openShift(s.store, manager, { openingAmount: 1_000 });
  const cShift = await openShift(s.store, cashier, { cashRegisterId: await s.register("Register 2"), openingAmount: 200 });
  await recordCashMovement(s.store, manager, { requestId: rid(), kind: "deposit", amount: 500, reason: "تغذية الصندوق" });
  await s.sale(manager, mShift.shiftId, 700);
  await s.sale(cashier, cShift.shiftId, 300);
  return { ...s, manager, cashier, mShift, cShift };
}

test("a cashier reads the movements and the expected cash of her OWN open shift", async () => {
  const { store, cashier, cShift } = await twoShifts();
  const drawer = await getCashDrawer(store, cashier);
  assert.equal(drawer?.shiftId, cShift.shiftId);
  assert.equal(drawer?.summary.balance, 500); // 200 opening + 300 sale
  assert.equal(drawer?.summary.movementCount, 1);
  const list = (await listCashMovements(store, cashier)).items;
  assert.deepEqual(list.map((m) => [m.type, m.amount]), [["sale", 300]]);
});

test("a cashier does NOT see the movements of another person's shift, by id or by a raw read", async () => {
  const { store, cashier, mShift, manager } = await twoShifts();
  assert.equal((await listCashMovements(store, cashier, { shiftId: mShift.shiftId })).items.length, 0);
  const seen = await store.read(cashier, (r) => r.list("cash_movements"));
  assert.equal(seen.length, 1, "only the movement of her own shift");
  const others = await store.read(manager, (r) => r.list("cash_movements", { where: { shift_id: mShift.shiftId } }));
  assert.equal(others.length, 2);
  const otherId = String(others[0]?.["id"]);
  assert.equal(await store.read(cashier, (r) => r.get("cash_movements", otherId)), undefined, "a single movement of another shift is not returned either");
  assert.equal((await store.read(manager, (r) => r.get("cash_movements", otherId)))?.["id"], otherId);
});

test("two cashiers each see only their own shift", async () => {
  const { store, cashier, register, userWith, sale } = await twoShifts();
  const second = await userWith("cashier", "cash2");
  const sShift = await openShift(store, second, { cashRegisterId: await register("Register 3"), openingAmount: 50 });
  await sale(second, sShift.shiftId, 90);
  const one = await store.read(cashier, (r) => r.list("cash_movements"));
  const two = await store.read(second, (r) => r.list("cash_movements"));
  assert.deepEqual(one.map((m) => m["amount"]), [300]);
  assert.deepEqual(two.map((m) => m["amount"]), [90]);
  assert.equal((await getCashDrawer(store, second))?.summary.balance, 140);
});

test("a cashier still reads her own shift after it is closed, and still nothing of others", async () => {
  const { store, cashier, cShift, mShift, closeShift } = await twoShifts();
  await closeShift(cashier, cShift.shiftId);
  assert.equal(await getCashDrawer(store, cashier), null, "no open shift any more");
  assert.deepEqual((await listCashMovements(store, cashier, { shiftId: cShift.shiftId })).items.map((m) => m.amount), [300]);
  assert.equal((await listCashMovements(store, cashier, { shiftId: mShift.shiftId })).items.length, 0);
});

test("a pharmacist (shifts.close) is limited to her own shift like the cashier", async () => {
  const { store, register, sale, userWith, mShift } = await twoShifts();
  const pharmacist = await userWith("pharmacist", "ph1");
  const pShift = await openShift(store, pharmacist, { cashRegisterId: await register("Register 4"), openingAmount: 10 });
  await sale(pharmacist, pShift.shiftId, 25);
  assert.deepEqual((await store.read(pharmacist, (r) => r.list("cash_movements"))).map((m) => m["amount"]), [25]);
  assert.equal((await listCashMovements(store, pharmacist, { shiftId: mShift.shiftId })).items.length, 0);
});

test("owner, manager and accountant still read every shift", async () => {
  const { store, owner, manager, userWith } = await twoShifts();
  const accountant = await userWith("accountant", "acct1");
  for (const who of [owner, manager, accountant]) {
    assert.equal((await store.read(who, (r) => r.list("cash_movements"))).length, 3);
  }
});

test("a person with no shift or cash right (storekeeper) is still refused", async () => {
  const { store, userWith, mShift } = await twoShifts();
  const keeper = await userWith("storekeeper", "keep1");
  assert.equal(await codeOf(() => listCashMovements(store, keeper, { shiftId: mShift.shiftId })), "forbidden");
  assert.equal(await codeOf(() => getCashDrawer(store, keeper)), "forbidden");
});

test("the cashier still cannot record a deposit or a withdrawal", async () => {
  const { store, cashier, db } = await twoShifts();
  const before = Number((db.prepare("SELECT count(*) AS c FROM cash_movements").get() as { c: number }).c);
  for (const kind of ["deposit", "withdrawal"] as const) {
    assert.equal(await codeOf(() => recordCashMovement(store, cashier, { requestId: rid(), kind, amount: 10, reason: "x" })), "forbidden");
  }
  assert.equal(Number((db.prepare("SELECT count(*) AS c FROM cash_movements").get() as { c: number }).c), before);
});

test("the cashier cannot read the shifts table beyond her own either (unchanged)", async () => {
  const { store, cashier, cShift } = await twoShifts();
  const rows = await store.read(cashier, (r) => r.list("shifts"));
  assert.deepEqual(rows.map((r) => r["id"]), [cShift.shiftId]);
});

test("the audit chain stays valid after these reads and refusals", async () => {
  const { store, owner, cashier, userWith, mShift } = await twoShifts();
  const keeper = await userWith("storekeeper", "keep2");
  await codeOf(() => listCashMovements(store, keeper, { shiftId: mShift.shiftId }));
  await codeOf(() => recordCashMovement(store, cashier, { requestId: rid(), kind: "deposit", amount: 1, reason: "x" }));
  const verdict = await store.verifyAuditChain(owner, { maxIssues: 100 });
  assert.equal(verdict.issues.length, 0);
});
