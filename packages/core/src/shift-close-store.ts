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
