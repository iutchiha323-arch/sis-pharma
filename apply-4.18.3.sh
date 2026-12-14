#!/usr/bin/env bash
# Task 4.18.3: deposit and withdrawal in the cash drawer (recordCashMovement, getCashDrawer, listCashMovements in @sis/core) with real-storage tests.
# The schema and the access policy are NOT changed. No screen yet (4.18.4). Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/cash-shift.ts "Finish and commit 4.18.1 first."
need packages/core/src/shift-open.ts "Finish and commit 4.18.2 first."
need packages/core/src/index.ts "Are you in the repo root?"
need packages/db/test/shift-open.test.ts "Finish and commit 4.18.2 first."
need docs/ARCHITECTURE.md "Are you in the repo root?"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is needed for the small edits."; exit 1; }
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/core/src/shift-open.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.18.2 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.18.2: open a shift (one per person and register), default register, cashier may add it"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/6 writing files"
cat > packages/core/src/cash-movement.ts <<'SIS_4_18_3_FILE_0_EOF'
// Task 4.18.3. Deposit and withdrawal in the cash drawer: ONE manual movement on the person's open shift, written inside ONE transaction
// with its audit event, plus the reads the drawer screen (4.18.4) needs: the drawer summary and the list of movements.
//
// Rules kept here (docs/SPEC.md, the `cash_movements` table of 0001_initial.sql, the pure rules of cash-shift.ts / 4.18.1, the shift of 4.18.2):
//  - Needs `cash.movements` (owner and manager by default; the cashier does NOT have it), checked inside the same transaction as the write.
//  - The movement goes on the person's OWN open shift (`no_open_shift` if there is none). Opening and closing are not done here.
//  - The balance is read INSIDE the transaction (opening amount + every movement of the shift) and the pure rules decide: a reason is
//    required, a withdrawal larger than the balance is refused (`insufficient_cash`). The sign is stored (deposit +, withdrawal -).
//  - Repeated send: the screen makes ONE request id per tap on "save", a UUID. It becomes the id of the movement row (the table has no
//    column for a request id and no migration is added), so the same request sent twice (a double tap, a retry after a lost answer) hits the
//    primary key and is refused (`duplicate_request`); it is never applied twice.
//  - History is never rewritten: the database refuses update and delete of a movement (`append_only`); a mistake is fixed by a new, opposite one.
//  - The audit event holds the amount as a number and never the reason text.
import {
  CASH_MOVEMENT_PERMISSION, CashShiftError, cleanCashAmount, cleanCashReason, planManualCashMovement, summarizeCash,
  type CashMovementType, type CashSummary,
} from "./cash-shift.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
type Condition = string | number | null | { op: "in"; value: readonly string[] };
interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: ListOptions): Promise<Row[]>;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface CashMovementStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export type CashMovementErrorCode =
  | "request_invalid" | "kind_invalid" | "amount_invalid" | "amount_too_large" | "reason_required" | "insufficient_cash"
  | "no_open_shift" | "duplicate_request" | "history_invalid" | "filter_invalid" | "forbidden" | "failed";

export class CashMovementError extends Error {
  readonly code: CashMovementErrorCode;
  constructor(code: CashMovementErrorCode) {
    super(`cash movement error: ${code}`); // never include typed values
    this.name = "CashMovementError";
    this.code = code;
  }
}
const fail = (code: CashMovementErrorCode): CashMovementError => new CashMovementError(code);

export const CASH_MOVEMENTS_PAGE_DEFAULT = 50;
export const CASH_MOVEMENTS_PAGE_MAX = 200;
const READ_PAGE = 1000;
const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

export interface CashMovementInput {
  /** One UUID per tap on "save" (36 characters). The same id twice is refused. */
  requestId: string;
  kind: "deposit" | "withdrawal";
  /** Positive whole number in the smallest unit of the currency. */
  amount: number;
  reason: string;
}
export interface CashMovementResult { movementId: string; shiftId: string; type: "deposit" | "withdrawal"; amount: number; balanceAfter: number }

export interface CashMovementRecord {
  id: string;
  shiftId: string;
  type: CashMovementType;
  /** Signed, as stored. */
  amount: number;
  reason: string | null;
  createdAt: number;
  createdBy: string | null;
}
export interface CashDrawer {
  shiftId: string;
  cashRegisterId: string;
  openingAmount: number;
  openedAt: number;
  summary: CashSummary;
}

const text = (value: string | number | null | undefined): string => String(value);
const code = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

function cleanRequestId(value: unknown): string {
  if (typeof value !== "string" || !REQUEST_ID.test(value)) throw fail("request_invalid");
  return value;
}
/** The codes of the pure rules, as ours. A damaged stored history (unknown type, wrong sign) is `history_invalid`. */
function fromRules(error: unknown): CashMovementError | undefined {
  if (!(error instanceof CashShiftError)) return undefined;
  switch (error.code) {
    case "kind_invalid": return fail("kind_invalid");
    case "amount_invalid": return fail("amount_invalid");
    case "amount_too_large": return fail("amount_too_large");
    case "reason_required": return fail("reason_required");
    case "insufficient_cash": return fail("insufficient_cash");
    default: return fail("history_invalid");
  }
}
function toRecord(row: Row): CashMovementRecord {
  return {
    id: text(row["id"]), shiftId: text(row["shift_id"]), type: text(row["type"]) as CashMovementType, amount: Number(row["amount"]),
    reason: row["reason"] === null || row["reason"] === undefined ? null : text(row["reason"]),
    createdAt: Number(row["created_at"]), createdBy: row["created_by"] === null || row["created_by"] === undefined ? null : text(row["created_by"]),
  };
}

/** Every movement of one shift, oldest first, read page by page. */
async function movementsOf(reader: Reader, shiftId: string): Promise<{ type: string; amount: number }[]> {
  const all: { type: string; amount: number }[] = [];
  for (;;) {
    const page = await reader.list("cash_movements", {
      where: { shift_id: shiftId }, orderBy: [{ column: "created_at" }], limit: READ_PAGE, offset: all.length,
    });
    for (const row of page) all.push({ type: text(row["type"]), amount: Number(row["amount"]) });
    if (page.length < READ_PAGE) return all;
  }
}
async function openShiftOf(reader: Reader, scope: Scope): Promise<Row | undefined> {
  return (await reader.list("shifts", { where: { user_id: scope.userId, status: "open" }, limit: 1 }))[0];
}

/**
 * Puts a deposit or a withdrawal on the person's open shift. Refused (and nothing written) when: the request id, the kind, the amount or
 * the reason is not valid; there is no open shift; the request was already applied; or a withdrawal is larger than the drawer holds.
 */
export async function recordCashMovement(store: CashMovementStore, scope: Scope, input: CashMovementInput): Promise<CashMovementResult> {
  const requestId = cleanRequestId(input.requestId);
  if (input.kind !== "deposit" && input.kind !== "withdrawal") throw fail("kind_invalid");
  try {
    cleanCashAmount(input.amount);
    cleanCashReason(input.reason);
  } catch (error) {
    throw fromRules(error) ?? fail("failed");
  }
  let reason: CashMovementError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(CASH_MOVEMENT_PERMISSION);
        const shift = await openShiftOf(tx, scope);
        if (shift === undefined) throw fail("no_open_shift");
        const shiftId = text(shift["id"]);
        const before = summarizeCash(Number(shift["opening_amount"]), await movementsOf(tx, shiftId));
        const plan = planManualCashMovement({ kind: input.kind, amount: input.amount, reason: input.reason, balance: before.balance });
        let movementId: string;
        try {
          movementId = await tx.insert("cash_movements", { id: requestId, shift_id: shiftId, type: plan.type, amount: plan.amount, reason: plan.reason });
        } catch (error) {
          if (code(error) === "unique") throw fail("duplicate_request");
          throw error;
        }
        await tx.audit({
          action: plan.type === "deposit" ? "cash.deposit" : "cash.withdrawal", entityType: "cash_movement", entityId: movementId,
          metadata: { amount: String(Math.abs(plan.amount)) },
        });
        return { movementId, shiftId, type: plan.type, amount: plan.amount, balanceAfter: before.balance + plan.amount };
      } catch (error) {
        const known = error instanceof CashMovementError ? error : fromRules(error);
        if (known) reason = known;
        throw error;
      }
    }, { action: input.kind === "deposit" ? "cash.deposit" : "cash.withdrawal", entityType: "cash_movement" });
  } catch (error) {
    if (reason) throw reason;
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
}

/**
 * The drawer of the person's open shift: opening amount, totals by type and the balance. `null` when the person has no open shift.
 * Reading movements needs `cash.movements` or `finance.view` (checked by the storage layer): a cashier gets `forbidden` for now (see 4.19).
 */
export async function getCashDrawer(store: CashMovementStore, scope: Scope): Promise<CashDrawer | null> {
  // The storage layer wraps what is thrown inside a read, so the rules are applied AFTER it (a damaged history keeps its own code).
  let found: { shift: Row; moves: { type: string; amount: number }[] } | null;
  try {
    found = await store.read(scope, async (reader) => {
      const shift = await openShiftOf(reader, scope);
      return shift === undefined ? null : { shift, moves: await movementsOf(reader, text(shift["id"])) };
    });
  } catch (error) {
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
  if (found === null) return null;
  const opening = Number(found.shift["opening_amount"]);
  try {
    return {
      shiftId: text(found.shift["id"]), cashRegisterId: text(found.shift["cash_register_id"]), openingAmount: opening,
      openedAt: Number(found.shift["created_at"]), summary: summarizeCash(opening, found.moves),
    };
  } catch (error) {
    throw fromRules(error) ?? fail("failed");
  }
}

/**
 * Movements of one shift, newest first. Without `shiftId`, the person's own open shift (none: an empty list). With one, that shift
 * (what the person may read is decided by the storage layer). `limit` is 1 to CASH_MOVEMENTS_PAGE_MAX, default CASH_MOVEMENTS_PAGE_DEFAULT.
 */
export async function listCashMovements(
  store: CashMovementStore, scope: Scope, options: { shiftId?: string; limit?: number; offset?: number } = {},
): Promise<{ items: CashMovementRecord[] }> {
  const limit = options.limit ?? CASH_MOVEMENTS_PAGE_DEFAULT;
  const offset = options.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > CASH_MOVEMENTS_PAGE_MAX || !Number.isSafeInteger(offset) || offset < 0) throw fail("filter_invalid");
  if (options.shiftId !== undefined && (typeof options.shiftId !== "string" || options.shiftId === "")) throw fail("filter_invalid");
  try {
    return await store.read(scope, async (reader) => {
      let shiftId = options.shiftId;
      if (shiftId === undefined) {
        const own = await openShiftOf(reader, scope);
        if (own === undefined) return { items: [] };
        shiftId = text(own["id"]);
      }
      const rows = await reader.list("cash_movements", {
        where: { shift_id: shiftId }, orderBy: [{ column: "created_at", desc: true }], limit, offset,
      });
      return { items: rows.map(toRecord) };
    });
  } catch (error) {
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
}
SIS_4_18_3_FILE_0_EOF
cat > packages/db/test/cash-movement.test.ts <<'SIS_4_18_3_FILE_1_EOF'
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

test("getCashDrawer: none without a shift, totals and balance with one, refused for a cashier", async () => {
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
  assert.equal(await codeOf(() => getCashDrawer(store, cashier)), "forbidden");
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
SIS_4_18_3_FILE_1_EOF
cat > /tmp/sis-4183-notes.md <<'SIS_4_18_3_FILE_2_EOF'
- 4.18.3 adds `packages/core/src/cash-movement.ts` (exported from `@sis/core`): `recordCashMovement`, `getCashDrawer`, `listCashMovements`, `CashMovementError`. The schema is NOT changed and the access policy is NOT changed.
- `recordCashMovement(store, scope, { requestId, kind, amount, reason })` (kind: `deposit` or `withdrawal`) runs in ONE transaction and needs `cash.movements` (owner and manager by default; the cashier and the accountant do not have it). It puts the movement on the person's OWN open shift (`no_open_shift` if none), reads the balance INSIDE the transaction (opening amount + every movement of the shift), applies the pure rules of 4.18.1 (reason required, a withdrawal above the balance is `insufficient_cash`), stores the SIGNED amount (deposit +, withdrawal -), writes the audit event `cash.deposit` or `cash.withdrawal` (metadata: the amount as a number, never the reason) and returns the balance after.
- Repeated send: the screen makes ONE request id per tap on "save": a UUID of 36 characters (the screen of 4.18.4 must make it, for example with `crypto.randomUUID`). It becomes the `id` of the movement row (the table has no request column, no migration was added), so the same request twice is refused (`duplicate_request`) by the primary key, even with other content and even when two calls run together. A bad id is `request_invalid`.
- Other codes: `kind_invalid`, `amount_invalid`, `amount_too_large`, `reason_required`, `history_invalid` (a stored movement with an unknown type or a wrong sign: it is reported and never summed), `filter_invalid`, `forbidden`, `failed`. The checks that need no database (id, kind, amount, reason) run BEFORE the transaction, so a bad value writes nothing, not even a failure event.
- Reads: `getCashDrawer` gives the person's open shift (id, register, opening amount, time) with `summarizeCash` (totals by type and the balance), or `null`. `listCashMovements` lists the movements of one shift newest first, paged (default 50, at most 200; own open shift by default, or `shiftId`). Both need `cash.movements` or `finance.view` (checked by the storage layer).
- KNOWN GAP FOR 4.19 AND 4.21: the cashier role has `shifts.open` and `shifts.close` but NO right to read `cash_movements` (the access policy: `cash.movements` or `finance.view`), so `getCashDrawer` is refused to a cashier, and she cannot see the expected cash of her own shift when she closes it. 4.19 must decide the rule (for example read only the movements of her own shift) and change the policy with a test. 4.21 (sale) will write `sale` movements under `sales.create`, which the policy already allows.
- A person can only put a movement on her OWN open shift (not on another person's), and only while it is open. Closing a shift is 4.19.
- Tests: `packages/db/test/cash-movement.test.ts` (real storage, permissions and audit chain: deposit and withdrawal with signs and balance, the whole balance and one more, balance counts sale and refund rows written by other tasks, every bad value, no open shift and after the close, cashier and storekeeper refused, same request twice and at the same time, each person's own shift, append only, drawer summary, list order and paging and filters, damaged history, audit chain valid after refusals).
- Not done here (on purpose): the screen and its words (4.18.4), closing and counting the drawer (4.19), a cash movement tied to a payment (`payment_id` stays empty here; sales and expenses will fill it), a correction movement by hand (the type exists, there is no operation for it yet), a limit on a withdrawal that needs a manager.
SIS_4_18_3_FILE_2_EOF
echo "  wrote packages/core/src/cash-movement.ts and packages/db/test/cash-movement.test.ts"

echo "== 2/6 small edits (export, architecture notes)"
if ! grep -q 'from "./cash-movement.ts"' packages/core/src/index.ts; then
  [ -n "$(tail -c1 packages/core/src/index.ts)" ] && echo >> packages/core/src/index.ts
  echo 'export * from "./cash-movement.ts";' >> packages/core/src/index.ts
  echo "  added the export to packages/core/src/index.ts"
else
  echo "  export already in packages/core/src/index.ts"
fi

python3 - <<'SIS_4_18_3_PY_EOF'
import sys
d = "docs/ARCHITECTURE.md"
t = open(d, encoding="utf-8").read()
head_old = "## Stage 4.18 - opening the cash drawer and its movements (4.18.1 AND 4.18.2 CODE COMPLETE; 4.18.3 AND 4.18.4 NOT STARTED)"
head_new = "## Stage 4.18 - opening the cash drawer and its movements (4.18.1 TO 4.18.3 CODE COMPLETE; 4.18.4 NOT STARTED)"
if "- 4.18.3 adds " in t:
    print("  architecture notes already have 4.18.3")
elif head_old in t:
    t = t.replace(head_old, head_new)
    if not t.endswith("\n"):
        t += "\n"
    t += open("/tmp/sis-4183-notes.md", encoding="utf-8").read()
    open(d, "w", encoding="utf-8").write(t)
    print("  added the 4.18.3 notes to docs/ARCHITECTURE.md")
else:
    print("ERROR: the 4.18 section of docs/ARCHITECTURE.md is not as expected (is 4.18.2 committed?). Nothing changed there."); sys.exit(1)
SIS_4_18_3_PY_EOF

NEW_LOG=/tmp/sis-4183-new.log; DB_LOG=/tmp/sis-4183-db.log; CORE_LOG=/tmp/sis-4183-core.log; TSC_CORE=/tmp/sis-4183-tsc-core.log; TSC_DB=/tmp/sis-4183-tsc-db.log
OK_NEW="NO"; OK_DB="NO"; OK_CORE="NO"; OK_TC="NO"; OK_TD="NO"

if [ -d node_modules ]; then
  echo "== 3/6 new tests (cash-movement)"
  ( cd packages/db && timeout 200 node --experimental-strip-types --test test/cash-movement.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Last lines:"; tail -n 30 "$NEW_LOG" || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/6 all @sis/db tests"
  ( timeout 280 pnpm --filter @sis/db test > "$DB_LOG" 2>&1 ) && OK_DB="YES" || { echo "db tests FAILED. Last lines:"; tail -n 30 "$DB_LOG" || true; echo "(details: $DB_LOG)"; }
  [ "$OK_DB" = "YES" ] && { echo "db tests OK"; grep -E "^# (tests|pass|fail)" "$DB_LOG" || true; }

  echo "== 5/6 all @sis/core tests"
  ( timeout 250 pnpm --filter @sis/core test > "$CORE_LOG" 2>&1 ) && OK_CORE="YES" || { echo "core tests FAILED. Last lines:"; tail -n 25 "$CORE_LOG" || true; echo "(details: $CORE_LOG)"; }
  [ "$OK_CORE" = "YES" ] && { echo "core tests OK"; tail -n 5 "$CORE_LOG" || true; }

  echo "== 6/6 typecheck @sis/core and @sis/db"
  ( timeout 250 pnpm --filter @sis/core typecheck > "$TSC_CORE" 2>&1 ) && OK_TC="YES" || { echo "typecheck core FAILED. First lines:"; head -n 20 "$TSC_CORE" || true; echo "(details: $TSC_CORE)"; }
  ( timeout 250 pnpm --filter @sis/db typecheck > "$TSC_DB" 2>&1 ) && OK_TD="YES" || { echo "typecheck db FAILED. First lines:"; head -n 20 "$TSC_DB" || true; echo "(details: $TSC_DB)"; }
  [ "$OK_TC" = "YES" ] && [ "$OK_TD" = "YES" ] && echo "typecheck OK"
else
  OK_NEW="SKIPPED"; OK_DB="SKIPPED"; OK_CORE="SKIPPED"; OK_TC="SKIPPED"; OK_TD="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.18.3: new tests=$OK_NEW | all db tests=$OK_DB | all core tests=$OK_CORE | typecheck core=$OK_TC | typecheck db=$OK_TD"
if [ "$OK_NEW" = "YES" ] && [ "$OK_DB" = "YES" ] && [ "$OK_CORE" = "YES" ] && [ "$OK_TC" = "YES" ] && [ "$OK_TD" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.18.3: cash deposit and withdrawal on the open shift (balance check, one request one movement)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
