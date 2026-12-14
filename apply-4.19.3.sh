#!/usr/bin/env bash
# Task 4.19.3: closing a shift in STORAGE (one transaction, audit event, register freed, second close refused).
# New: packages/core/src/shift-close-store.ts, packages/db/test/shift-close.test.ts.
# Edited by small safe steps: packages/core/src/index.ts (one export line), docs/ARCHITECTURE.md (notes).
# The schema, the access policy and every screen are NOT changed. Safe to run twice.
# It never exits your terminal: run it with `bash`, as the paste block does. Every long step has a timeout and writes to a log file in /tmp.
set -uo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT" || { echo "ERROR: cannot enter the repo folder."; exit 1; }
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/shift-close.ts "Finish and commit 4.19.1 first."
need packages/db/test/cash-movement-own.test.ts "Finish and commit 4.19.2 first."
need packages/core/src/cash-movement.ts "Are you in the repo root?"
need packages/core/src/index.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is needed for the small edits."; exit 1; }
if git rev-parse --git-dir >/dev/null 2>&1; then
  git ls-files --error-unmatch packages/db/test/cash-movement-own.test.ts >/dev/null 2>&1 || {
    echo "ERROR: 4.19.2 is not saved yet (one task, one commit). Save it first with:"
    echo '  git add -A && git commit -m "4.19.2: the cashier reads the movements of her own shifts"'
    echo "then run this again."
    exit 1
  }
fi

echo "== 1/6 writing files"
mkdir -p packages/core/src packages/db/test
cat > packages/core/src/shift-close-store.ts <<'SIS_4_19_3_FILE_0_EOF'
// Task 4.19.3. Closing a shift in storage: ONE transaction that reads the shift and its movements, works out expected / counted / difference with
// the pure rules of 4.19.1, stores the close, frees the register and writes the audit event. A second close of the same shift is refused.
//
// Rules kept here (docs/SPEC.md, the `shifts` table and `ux_shift_open` of 0001_initial.sql, shift-close.ts / 4.19.1, the access policy of 4.19.2):
//  - Needs `shifts.close`, checked inside the same transaction as the write (cashier, pharmacist, manager and owner have it by default).
//  - A person closes HER OWN shift only. Without a shift id: her open shift (`no_open_shift` if none). With one: that shift must be hers
//    (`shift_not_found` if the storage layer does not show it to her, `not_own_shift` if it is another person's) and still open
//    (`shift_already_closed`). Whether a manager may close another person's shift is NOT decided here (left for later).
//  - The movements are read INSIDE the transaction (a cashier reads her own shift, 4.19.2), so the expected cash is the truth at the moment of the close.
//  - A difference (surplus or shortage) does NOT stop the close: it is stored and audited, never corrected silently.
//  - Stored: status `closed`, `closing_amount` = what was counted, `closed_at`. The `shifts` table has no column for expected or difference, so
//    they go to the audit event as numbers (text of a whole number, the difference may start with "-"). No note and no reason text is stored.
//  - The register is freed by the same update: `ux_shift_open` only covers rows whose status is `open`.
//  - Repeated send / two devices together: the update is pinned to the row version that was read, so only one close can win; the other gets
//    `shift_already_closed` (or `conflict` if the row changed for another reason). Nothing is written by a refused close except the failure
//    event the storage layer records.
//  - The checks that need no database (counted amount, shift id) run BEFORE the transaction, so a bad value writes nothing at all.
//  - The audit event never holds a typed text. The shift row is never deleted (the database refuses it).
import { CashShiftError, type CashMovementType } from "./cash-shift.ts";
import { SHIFT_CLOSE_PERMISSION, ShiftCloseError, cleanCountedAmount, planShiftClose, type CashDifferenceKind } from "./shift-close.ts";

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
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface ShiftCloseStore {
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export type ShiftClosingErrorCode =
  | "counted_invalid" | "counted_too_large" | "shift_invalid" | "no_open_shift" | "shift_not_found" | "not_own_shift"
  | "shift_already_closed" | "history_invalid" | "time_invalid" | "conflict" | "forbidden" | "failed";

export class ShiftClosingError extends Error {
  readonly code: ShiftClosingErrorCode;
  constructor(code: ShiftClosingErrorCode) {
    super(`shift closing error: ${code}`); // never include typed values
    this.name = "ShiftClosingError";
    this.code = code;
  }
}
const fail = (code: ShiftClosingErrorCode): ShiftClosingError => new ShiftClosingError(code);

const READ_PAGE = 1000;

export interface CloseShiftInput {
  /** What the person counted in the drawer: a whole number, zero allowed. */
  countedAmount: number;
  /** Optional: the shift the screen showed. Without it, the person's own open shift. */
  shiftId?: string | undefined;
}
export interface CloseShiftResult {
  shiftId: string;
  cashRegisterId: string;
  closedAt: number;
  opening: number;
  /** Signed totals by movement type, for the summary after the close. */
  totals: Readonly<Record<CashMovementType, number>>;
  movementCount: number;
  expected: number;
  counted: number;
  /** counted - expected: positive is a surplus, negative a shortage. */
  difference: number;
  kind: CashDifferenceKind;
}
export interface CloseShiftOptions {
  /** The clock in milliseconds (a test gives its own). Default: `Date.now`. */
  now?: () => number;
}

const text = (value: string | number | null | undefined): string => String(value);
const code = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

/** The pure rules of 4.19.1 (and of the cash sums), as our codes. A damaged stored history is `history_invalid`. */
function fromRules(error: unknown): ShiftClosingError | undefined {
  if (error instanceof ShiftCloseError) {
    switch (error.code) {
      case "counted_invalid": return fail("counted_invalid");
      case "counted_too_large": return fail("counted_too_large");
      case "shift_not_open": return fail("shift_already_closed");
      case "time_invalid": return fail("time_invalid");
      default: return fail("history_invalid");
    }
  }
  if (error instanceof CashShiftError) return fail("history_invalid");
  return undefined;
}

/** Every movement of one shift, oldest first, read page by page. */
async function movementsOf(reader: Reader, shiftId: string): Promise<{ type: string; amount: number }[]> {
  const all: { type: string; amount: number }[] = [];
  for (;;) {
    const page = await reader.list("cash_movements", {
      where: { shift_id: shiftId }, orderBy: [{ column: "created_at" }, { column: "id" }], limit: READ_PAGE, offset: all.length,
    });
    for (const row of page) all.push({ type: text(row["type"]), amount: Number(row["amount"]) });
    if (page.length < READ_PAGE) return all;
  }
}

/**
 * Closes the person's shift with the counted cash. Refused (and nothing written) when: the counted amount or the shift id is not valid;
 * the person has no right to close; there is no such shift or it is not hers; it is already closed; or the stored history is damaged.
 */
export async function closeShift(
  store: ShiftCloseStore, scope: Scope, input: CloseShiftInput, options: CloseShiftOptions = {},
): Promise<CloseShiftResult> {
  let counted: number;
  try {
    counted = cleanCountedAmount(input.countedAmount);
  } catch (error) {
    throw fromRules(error) ?? fail("failed");
  }
  const wanted = input.shiftId;
  if (wanted !== undefined && (typeof wanted !== "string" || wanted === "")) throw fail("shift_invalid");
  const now = options.now ?? Date.now;

  let reason: ShiftClosingError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(SHIFT_CLOSE_PERMISSION);
        let shift: Row | undefined;
        if (wanted !== undefined) {
          shift = await tx.get("shifts", wanted);
          if (shift === undefined) throw fail("shift_not_found");
          if (text(shift["user_id"]) !== scope.userId) throw fail("not_own_shift");
          if (shift["status"] !== "open") throw fail("shift_already_closed");
        } else {
          shift = (await tx.list("shifts", { where: { user_id: scope.userId, status: "open" }, limit: 1 }))[0];
          if (shift === undefined) throw fail("no_open_shift");
        }
        const shiftId = text(shift["id"]);
        const openedAt = Number(shift["created_at"]);
        // A clock moved backwards must not make the close earlier than the opening (the storage layer tolerates it the same way for updated_at).
        const closedAt = Math.max(openedAt, now());
        const plan = planShiftClose({
          status: shift["status"], opening: Number(shift["opening_amount"]), movements: await movementsOf(tx, shiftId),
          counted, openedAt, closedAt,
        });
        try {
          await tx.update("shifts", shiftId, { status: "closed", closing_amount: plan.counted, closed_at: closedAt }, Number(shift["row_version"]));
        } catch (error) {
          if (code(error) === "conflict") throw fail("shift_already_closed"); // another device closed it between our read and our write
          throw error;
        }
        await tx.audit({
          action: "shift.close", entityType: "shift", entityId: shiftId,
          metadata: {
            counted: String(plan.counted), expected: String(plan.expected), difference: String(plan.difference), kind: plan.kind,
            opening: String(plan.opening), movements: String(plan.movementCount),
          },
        });
        return {
          shiftId, cashRegisterId: text(shift["cash_register_id"]), closedAt, opening: plan.opening, totals: plan.totals,
          movementCount: plan.movementCount, expected: plan.expected, counted: plan.counted, difference: plan.difference, kind: plan.kind,
        };
      } catch (error) {
        const known = error instanceof ShiftClosingError ? error : fromRules(error);
        if (known) reason = known;
        throw error;
      }
    }, { action: "shift.close", entityType: "shift" });
  } catch (error) {
    if (reason) throw reason;
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
}
SIS_4_19_3_FILE_0_EOF

cat > packages/db/test/shift-close.test.ts <<'SIS_4_19_3_FILE_1_EOF'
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
SIS_4_19_3_FILE_1_EOF

cat > /tmp/sis-4193-notes.md <<'SIS_4_19_3_NOTES_EOF'

- 4.19.3 adds `packages/core/src/shift-close-store.ts` (exported from `@sis/core`): `closeShift`, `ShiftClosingError`, `ShiftCloseStore`, `CloseShiftInput`, `CloseShiftResult`. The schema is NOT changed (no migration), the access policy is NOT changed, no screen is touched.
- `closeShift(store, scope, { countedAmount, shiftId? }, { now? })` runs in ONE transaction and needs `shifts.close` (checked inside it). Without `shiftId` it closes the person's OWN open shift (`no_open_shift` if none); with one, that shift must be hers (`shift_not_found` if the storage layer does not show it to her, `not_own_shift` if it is another person's) and still open (`shift_already_closed`). A manager closing ANOTHER person's shift is still NOT allowed (decision left for later).
- Inside the transaction: read the shift, read EVERY movement of it page by page (a cashier reads her own shift, 4.19.2), call the pure `planShiftClose` of 4.19.1 (expected = opening + signed movements, difference = counted - expected, kind balanced / surplus / shortage), then ONE update of the `shifts` row: `status = closed`, `closing_amount` = what was counted, `closed_at`. The update is pinned to the row version that was read (`expectedVersion`), so two devices closing together: one wins, the other gets `shift_already_closed`.
- A difference does NOT stop the close. Expected and difference have no column in `shifts`, so they go to the audit event `shift.close` as text of whole numbers (`counted`, `expected`, `difference` which may start with `-`, `opening`, `movements`) plus `kind`. No typed text is stored or audited. A refused close inside the transaction is recorded by the storage layer as a failure event under the same action (metadata `code`), so a test that counts successful closes looks for the `counted` key.
- The register is freed by the same update: `ux_shift_open` only covers rows with status `open` (a test opens the same register again after the close). The close writes NO cash movement.
- `closed_at` is `max(opening time, clock)`: a clock moved backwards never puts the close before the opening (same tolerance the storage layer has for `updated_at`). `now` can be given by a test.
- Refused with nothing written, BEFORE the transaction (not even a failure event): `counted_invalid` (negative, fraction, text, NaN), `counted_too_large`, `shift_invalid` (empty or non-text id). Refused inside it: `forbidden`, `no_open_shift`, `shift_not_found`, `not_own_shift`, `shift_already_closed`, `history_invalid` (a stored movement with an unknown type or a wrong sign, never summed), `time_invalid`, `conflict`, `failed`. Codes are fixed; nothing typed is ever in an error.
- Tests: `packages/db/test/shift-close.test.ts` (real storage, permissions and audit chain: balanced, shortage and surplus stored and audited, zero counted, no movements, deposit and withdrawal counted, negative expected cash, register free again, second close refused with and without the id, two closes at the same time, every bad counted amount writes nothing, largest amount, bad id, storekeeper refused, cashier/pharmacist/manager/owner may close, another person's shift refused, damaged history, close time and a clock moved backwards, no deposit after the close, closed shift still readable by its cashier, shift never deleted and movements never changed, audit chain valid after refusals and numbers only in the event).
- Not done here (on purpose): the close dialog, the counted amount field, the difference and the summary after the close (4.19.4), a manager closing another person's shift, a limit on the difference that needs a note or a manager, a printed close report (5.x).
SIS_4_19_3_NOTES_EOF

echo "== 2/6 small edits (export, architecture notes)"
python3 - <<'SIS_4_19_3_PY_EOF'
import io
def read(p):
    with io.open(p, encoding="utf-8") as f:
        return f.read()
def write(p, s):
    with io.open(p, "w", encoding="utf-8", newline="\n") as f:
        f.write(s)

idx = "packages/core/src/index.ts"
s = read(idx)
line = 'export * from "./shift-close-store.ts";'
if line not in s:
    write(idx, s.rstrip("\n") + "\n" + line + "\n")
    print("index.ts: export added")
else:
    print("index.ts: export already there")

doc = "docs/ARCHITECTURE.md"
d = read(doc)
if "4.19.3 adds `packages/core/src/shift-close-store.ts`" in d:
    print("ARCHITECTURE.md: notes already there")
else:
    notes = read("/tmp/sis-4193-notes.md")
    write(doc, d.rstrip("\n") + "\n" + notes)
    print("ARCHITECTURE.md: notes added")
SIS_4_19_3_PY_EOF
PY_RC=$?
[ "$PY_RC" -eq 0 ] || { echo "A small edit failed (see above). Fix that first, then run this script again."; exit 1; }

NEW_LOG=/tmp/sis-4193-new.log; DB_LOG=/tmp/sis-4193-db.log; TSC_CORE=/tmp/sis-4193-tsc-core.log; TSC_DB=/tmp/sis-4193-tsc-db.log; CORE_LOG=/tmp/sis-4193-core.log
OK_NEW="NO"; OK_DB="NO"; OK_TC="NO"; OK_TD="NO"; OK_CORE="NO"

if [ -d node_modules ]; then
  echo "== 3/6 new tests (closing a shift in storage)"
  ( cd packages/db && timeout 200 node --experimental-strip-types --test test/shift-close.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Failing tests:"; grep -E "^not ok|error:|expected:|actual:" "$NEW_LOG" | head -n 30 || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/6 all @sis/db tests"
  ( timeout 290 pnpm --filter @sis/db test > "$DB_LOG" 2>&1 ) && OK_DB="YES" || { echo "db tests FAILED. Failing tests:"; grep -E "^not ok|^# fail" "$DB_LOG" | head -n 20 || true; echo "(details: $DB_LOG)"; }
  [ "$OK_DB" = "YES" ] && { echo "db tests OK"; grep -E "^# (tests|pass|fail)" "$DB_LOG" || true; }

  echo "== 5/6 typecheck @sis/core and @sis/db"
  ( timeout 250 pnpm --filter @sis/core typecheck > "$TSC_CORE" 2>&1 ) && OK_TC="YES" || { echo "typecheck core FAILED. First lines:"; head -n 20 "$TSC_CORE" || true; echo "(details: $TSC_CORE)"; }
  [ "$OK_TC" = "YES" ] && echo "typecheck core OK"
  ( timeout 250 pnpm --filter @sis/db typecheck > "$TSC_DB" 2>&1 ) && OK_TD="YES" || { echo "typecheck db FAILED. First lines:"; head -n 20 "$TSC_DB" || true; echo "(details: $TSC_DB)"; }
  [ "$OK_TD" = "YES" ] && echo "typecheck db OK"

  echo "== 6/6 all @sis/core tests"
  ( timeout 280 pnpm --filter @sis/core test > "$CORE_LOG" 2>&1 ) && OK_CORE="YES" || { echo "core tests FAILED. Last lines:"; tail -n 25 "$CORE_LOG" || true; echo "(details: $CORE_LOG)"; }
  [ "$OK_CORE" = "YES" ] && { echo "core tests OK"; grep -E "Tests |Test Files" "$CORE_LOG" || true; }
else
  OK_NEW="SKIPPED"; OK_DB="SKIPPED"; OK_TC="SKIPPED"; OK_TD="SKIPPED"; OK_CORE="SKIPPED"
  echo "SKIPPED: node_modules not found. Run 'pnpm install', then run this script again."
fi

echo
echo "RESULT 4.19.3: new tests=$OK_NEW | all db tests=$OK_DB | typecheck core=$OK_TC | typecheck db=$OK_TD | core tests=$OK_CORE"
if [ "$OK_NEW" = "YES" ] && [ "$OK_DB" = "YES" ] && [ "$OK_TC" = "YES" ] && [ "$OK_TD" = "YES" ] && [ "$OK_CORE" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.19.3: close a shift in storage (one transaction, audit event, register freed, second close refused)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
exit 0
