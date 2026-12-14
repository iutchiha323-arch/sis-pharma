#!/usr/bin/env bash
# Task 4.18.2: opening a shift (cash drawer) in storage: openShift, getCurrentShift, listCashRegisters in @sis/core, one line of the access policy
# (a cashier may INSERT the default cash register), and real-storage tests. The schema is NOT changed. No screen yet (4.18.4).
# Safe to run twice. It never exits your terminal: run it with `bash`, as the paste block does.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/cash-shift.ts "Finish and commit 4.18.1 first."
need packages/core/src/index.ts "Are you in the repo root?"
need packages/db/src/access-policy.ts "Are you in the repo root?"
need packages/db/test/stock-adjust.test.ts "Are you in the repo root?"
need docs/ARCHITECTURE.md "Are you in the repo root?"
command -v python3 >/dev/null 2>&1 || { echo "ERROR: python3 is needed for the small edits."; exit 1; }

echo "== 1/6 writing files"
cat > packages/core/src/shift-open.ts <<'SIS_4_18_2_FILE_0_EOF'
// Task 4.18.2. Opening the cash drawer: one shift with its opening amount, on one cash register, inside ONE transaction with its audit event.
// Also the reads the drawer screen (4.18.4) needs: the registers and the shift the person has open now.
//
// Rules kept here (docs/SPEC.md, the `shifts` table and `ux_shift_open` of 0001_initial.sql, the pure rules of cash-shift.ts / 4.18.1):
//  - Opening needs `shifts.open`, checked inside the same transaction as the write. The opening amount is a whole number, zero allowed.
//  - A person has at most ONE open shift at a time (`user_has_open_shift`), and a register has at most one open shift (`register_busy`):
//    the database index `ux_shift_open` is the last guard against two devices opening the same register together.
//  - Without a register id the first ACTIVE register (oldest first) is used; if the pharmacy has none, the default register is created
//    in the same transaction (its own audit event). A cashier has no `settings.manage`, so the access policy lets `shifts.open` INSERT a
//    register (never change or delete one).
//  - The opening amount IS the first money of the drawer: the balance is opening + movements (cash-shift.ts), so no movement row is written.
//  - The audit event holds the amount as a number and never a register name. A shift is never deleted (the database refuses it); closing is 4.19.
import { cleanOpeningAmount, CashShiftError, SHIFT_OPEN_PERMISSION } from "./cash-shift.ts";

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
export interface ShiftStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

/** The name of the register that is created when the pharmacy has none. */
export const DEFAULT_REGISTER_NAME = "الصندوق الرئيسي";

export type ShiftOpenErrorCode =
  | "amount_invalid" | "amount_too_large" | "register_invalid" | "register_not_found" | "register_inactive" | "register_busy"
  | "user_has_open_shift" | "forbidden" | "failed";

export class ShiftOpenError extends Error {
  readonly code: ShiftOpenErrorCode;
  constructor(code: ShiftOpenErrorCode) {
    super(`shift open error: ${code}`); // never include typed values
    this.name = "ShiftOpenError";
    this.code = code;
  }
}
const fail = (code: ShiftOpenErrorCode): ShiftOpenError => new ShiftOpenError(code);

export interface OpenShiftInput {
  /** `null` or left out: the first active register, created on the spot if there is none. */
  cashRegisterId?: string | null | undefined;
  /** Whole number in the smallest unit of the currency, zero allowed. */
  openingAmount: number;
}
export interface OpenShiftResult { shiftId: string; cashRegisterId: string; openingAmount: number; registerCreated: boolean }

export interface CashRegisterInfo { id: string; name: string; active: boolean }
export interface CurrentShift { id: string; cashRegisterId: string; registerName: string; openingAmount: number; openedAt: number }

const text = (value: string | number | null | undefined): string => String(value);
const code = (error: unknown): unknown => (error as { code?: unknown } | null)?.code;

function cleanRegisterId(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value === "") throw fail("register_invalid");
  return value;
}

/** Opens a shift for the person. Refused (and nothing written) as the header says. */
export async function openShift(store: ShiftStore, scope: Scope, input: OpenShiftInput): Promise<OpenShiftResult> {
  let amount: number;
  try {
    amount = cleanOpeningAmount(input.openingAmount);
  } catch (error) {
    throw fail(error instanceof CashShiftError && error.code === "amount_too_large" ? "amount_too_large" : "amount_invalid");
  }
  const wanted = cleanRegisterId(input.cashRegisterId);
  let reason: ShiftOpenError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(SHIFT_OPEN_PERMISSION);
        const mine = await tx.list("shifts", { where: { user_id: scope.userId, status: "open" }, limit: 1 });
        if (mine.length > 0) throw fail("user_has_open_shift");

        let registerId: string;
        let registerCreated = false;
        if (wanted !== null) {
          const register = await tx.get("cash_registers", wanted);
          if (register === undefined) throw fail("register_not_found");
          if (register["status"] !== "active") throw fail("register_inactive");
          registerId = wanted;
        } else {
          const first = await tx.list("cash_registers", { where: { status: "active" }, orderBy: [{ column: "created_at" }], limit: 1 });
          const found = first[0];
          if (found !== undefined) {
            registerId = text(found["id"]);
          } else {
            registerId = await tx.insert("cash_registers", { name: DEFAULT_REGISTER_NAME, status: "active" });
            registerCreated = true;
            await tx.audit({ action: "cash_register.create", entityType: "cash_register", entityId: registerId, metadata: { source: "first_shift" } });
          }
        }

        let shiftId: string;
        try {
          shiftId = await tx.insert("shifts", { cash_register_id: registerId, user_id: scope.userId, opening_amount: amount, status: "open" });
        } catch (error) {
          if (code(error) === "unique") throw fail("register_busy"); // another device opened this register first (ux_shift_open)
          throw error;
        }
        await tx.audit({ action: "shift.open", entityType: "shift", entityId: shiftId, metadata: { openingAmount: String(amount) } });
        return { shiftId, cashRegisterId: registerId, openingAmount: amount, registerCreated };
      } catch (error) {
        if (error instanceof ShiftOpenError) reason = error;
        throw error;
      }
    }, { action: "shift.open", entityType: "shift" });
  } catch (error) {
    if (reason) throw reason;
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
}

/** The registers the person may see, by name. Needs one of the shift or cash permissions (checked by the storage layer). */
export async function listCashRegisters(store: ShiftStore, scope: Scope): Promise<CashRegisterInfo[]> {
  try {
    const rows = await store.read(scope, (reader) => reader.list("cash_registers", { orderBy: [{ column: "created_at" }, { column: "name" }], limit: 200 }));
    return rows.map((row) => ({ id: text(row["id"]), name: text(row["name"]), active: row["status"] === "active" }));
  } catch (error) {
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
}

/** The shift the person has open now, or `null`. Only the person's OWN shift: another person's open shift is never returned here. */
export async function getCurrentShift(store: ShiftStore, scope: Scope): Promise<CurrentShift | null> {
  try {
    return await store.read(scope, async (reader) => {
      const open = (await reader.list("shifts", { where: { user_id: scope.userId, status: "open" }, limit: 1 }))[0];
      if (open === undefined) return null;
      const register = await reader.get("cash_registers", text(open["cash_register_id"]));
      return {
        id: text(open["id"]), cashRegisterId: text(open["cash_register_id"]), registerName: register === undefined ? "" : text(register["name"]),
        openingAmount: Number(open["opening_amount"]), openedAt: Number(open["created_at"]),
      };
    });
  } catch (error) {
    throw fail(code(error) === "forbidden" ? "forbidden" : "failed");
  }
}
SIS_4_18_2_FILE_0_EOF
cat > packages/db/test/shift-open.test.ts <<'SIS_4_18_2_FILE_1_EOF'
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
SIS_4_18_2_FILE_1_EOF
cat > /tmp/sis-4182-notes.md <<'SIS_4_18_2_FILE_2_EOF'
- 4.18.2 adds `packages/core/src/shift-open.ts` (exported from `@sis/core`): `openShift`, `getCurrentShift`, `listCashRegisters`, `ShiftOpenError`, `DEFAULT_REGISTER_NAME`. The schema is NOT changed (no migration); ONE line of the access policy changed (below).
- `openShift(store, scope, { cashRegisterId?, openingAmount })` runs in ONE transaction and needs `shifts.open`. It refuses (nothing written): a bad amount (`amount_invalid`, `amount_too_large`, the rules of 4.18.1), a person who already has an open shift (`user_has_open_shift`, on any register), an unknown, empty or non-text register id (`register_not_found`, `register_invalid`), an inactive register (`register_inactive`), and a register that already has an open shift (`register_busy`). A person without the permission gets `forbidden`.
- Register choice: with an id, that register; without one, the FIRST ACTIVE register (oldest first); if the pharmacy has none, the default register `DEFAULT_REGISTER_NAME` ("الصندوق الرئيسي") is created in the same transaction, with its own audit event `cash_register.create` (metadata: `source: first_shift`, never the name). The result says whether it was created (`registerCreated`).
- `register_busy` for a cashier: a cashier reads only HER OWN shifts (access policy `own`), so she cannot see who holds the register. The busy answer therefore comes from the database index `ux_shift_open` (the error `unique` on the shift insert is turned into `register_busy`). That index is also the guard when two devices open the same register together. Nothing else is written when it fires (the whole transaction rolls back, and the storage layer records the refusal as a failure event).
- The opening amount is the first money of the drawer: balance = opening + movements (4.18.1). NO `cash_movements` row is written when a shift opens (a test counts them). The audit event `shift.open` holds only `openingAmount` as a number, no register name.
- ACCESS POLICY CHANGE (`packages/db/src/access-policy.ts`): `cash_registers` write was `settings.manage` only, so a cashier could not create the default register at her first shift. It is now `insert: settings.manage or shifts.open`, `update` and `remove`: `settings.manage` only (a test: the cashier cannot rename a register). Known and accepted, as for `customers` (see 4.9): a cashier can add a register through a raw transaction. She cannot change or delete one.
- Reads: `getCurrentShift` returns the person's own open shift (id, register id and name, opening amount, time) or `null`; it never returns another person's shift. `listCashRegisters` returns id, name and `active` for the shift screen (4.18.4); a person without any shift or cash permission gets `forbidden`.
- Tests: `packages/db/test/shift-open.test.ts` (real storage, permissions and audit chain: default register created once, zero opening, every bad amount, one open shift per person, busy register, another register, unknown or inactive register, first active register is used, storekeeper refused, cashier cannot rename a register, owner and manager open, current shift before, after and after the close, register list, audit chain valid after refusals).
- Not done here (on purpose): deposit and withdrawal (4.18.3), the screen and its words (4.18.4), closing the shift (4.19, which will also free the register: a test closes a shift by a plain update only to check that the register is free again), choosing a register by name in the UI, a setting to forbid more than one open shift per person.
SIS_4_18_2_FILE_2_EOF
echo "  wrote packages/core/src/shift-open.ts and packages/db/test/shift-open.test.ts"

echo "== 2/6 small edits (export, access policy, architecture notes)"
if ! grep -q 'from "./shift-open.ts"' packages/core/src/index.ts; then
  [ -n "$(tail -c1 packages/core/src/index.ts)" ] && echo >> packages/core/src/index.ts
  echo 'export * from "./shift-open.ts";' >> packages/core/src/index.ts
  echo "  added the export to packages/core/src/index.ts"
else
  echo "  export already in packages/core/src/index.ts"
fi

python3 - <<'SIS_4_18_2_PY_EOF'
import sys
p = "packages/db/src/access-policy.ts"
s = open(p, encoding="utf-8").read()
old = '  ["cash_registers", { read: ["shifts.open", "shifts.close", "cash.movements", "finance.view"], write: ["settings.manage"] }],'
new = '''  // A cashier has no `settings.manage`, so `shifts.open` may INSERT the default register at the first shift (4.18.2); only settings change or remove one.
  ["cash_registers", {
    read: ["shifts.open", "shifts.close", "cash.movements", "finance.view"],
    write: { insert: ["settings.manage", "shifts.open"], update: ["settings.manage"], remove: ["settings.manage"] },
  }],'''
if "(4.18.2)" in s:
    print("  access policy already changed")
elif old in s:
    open(p, "w", encoding="utf-8").write(s.replace(old, new))
    print("  changed the cash_registers line of the access policy")
else:
    print("ERROR: the cash_registers line of the access policy is not as expected. Nothing changed there."); sys.exit(1)

d = "docs/ARCHITECTURE.md"
t = open(d, encoding="utf-8").read()
head_old = "## Stage 4.18 - opening the cash drawer and its movements (4.18.1 CODE COMPLETE; 4.18.2 TO 4.18.4 NOT STARTED)"
head_new = "## Stage 4.18 - opening the cash drawer and its movements (4.18.1 AND 4.18.2 CODE COMPLETE; 4.18.3 AND 4.18.4 NOT STARTED)"
if "- 4.18.2 adds " in t:
    print("  architecture notes already have 4.18.2")
elif head_old in t:
    t = t.replace(head_old, head_new)
    if not t.endswith("\n"):
        t += "\n"
    t += open("/tmp/sis-4182-notes.md", encoding="utf-8").read()
    open(d, "w", encoding="utf-8").write(t)
    print("  added the 4.18.2 notes to docs/ARCHITECTURE.md")
else:
    print("ERROR: the 4.18 section of docs/ARCHITECTURE.md is not as expected (is 4.18.1 committed?). Nothing changed there."); sys.exit(1)
SIS_4_18_2_PY_EOF

NEW_LOG=/tmp/sis-4182-new.log; DB_LOG=/tmp/sis-4182-db.log; CORE_LOG=/tmp/sis-4182-core.log; TSC_CORE=/tmp/sis-4182-tsc-core.log; TSC_DB=/tmp/sis-4182-tsc-db.log
OK_NEW="NO"; OK_DB="NO"; OK_CORE="NO"; OK_TC="NO"; OK_TD="NO"

if [ -d node_modules ]; then
  echo "== 3/6 new tests (shift-open)"
  ( cd packages/db && timeout 200 node --experimental-strip-types --test test/shift-open.test.ts > "$NEW_LOG" 2>&1 ) && OK_NEW="YES" || { echo "new tests FAILED. Last lines:"; tail -n 30 "$NEW_LOG" || true; echo "(details: $NEW_LOG)"; }
  [ "$OK_NEW" = "YES" ] && { echo "new tests OK"; grep -E "^# (tests|pass|fail)" "$NEW_LOG" || true; }

  echo "== 4/6 all @sis/db tests (the access policy changed)"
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
echo "RESULT 4.18.2: new tests=$OK_NEW | all db tests=$OK_DB | all core tests=$OK_CORE | typecheck core=$OK_TC | typecheck db=$OK_TD"
if [ "$OK_NEW" = "YES" ] && [ "$OK_DB" = "YES" ] && [ "$OK_CORE" = "YES" ] && [ "$OK_TC" = "YES" ] && [ "$OK_TD" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.18.2: open a shift (one per person and register), default register, cashier may add it"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files in /tmp) into the chat."
fi
