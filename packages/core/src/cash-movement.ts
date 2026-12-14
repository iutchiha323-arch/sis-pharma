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
