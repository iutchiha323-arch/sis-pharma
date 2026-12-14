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
