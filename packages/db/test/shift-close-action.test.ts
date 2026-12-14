// Task 4.19.4.5.2. The close call for the screen, on real storage (in memory), real permission checks and the real audit chain.
// Cases: allowed, forbidden, already closed (plus the other codes, both languages, never throws, no typed value in the message).
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { openStorage, type SqlDriver } from "../src/index.ts";
import { createHmacSigner } from "../../core/src/hmac.ts";
import { DEFAULT_ACCESS_CATALOG } from "../../core/src/permissions.ts";
import { createUser } from "../../core/src/user-management.ts";
import { getCurrentShift, openShift } from "../../core/src/shift-open.ts";
import { closeShiftWithMessage, type ShiftCloseMessageOf } from "../../core/src/shift-close-action.ts";
import { shiftCloseErrorMessage, shiftCloseErrorWords } from "../../ui/src/shift-close-errors.ts";

const HASH = "$argon2id$v=19$m=19456,t=2,p=1$AQEBAQEBAQEBAQEBAQEBAQ$AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI";
type Who = { pharmacyId: string; userId: string };
let clock = 1_700_000_000_000;

const arabic: ShiftCloseMessageOf = (code) => shiftCloseErrorMessage(code, "ar");
const english: ShiftCloseMessageOf = (code) => shiftCloseErrorMessage(code, "en");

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
  const raw = (who: Who, shiftId: string, type: string, amount: number) =>
    store.transaction(who, (tx) => tx.insert("cash_movements", { shift_id: shiftId, type, amount, reason: null }), { action: "test.raw", entityType: "cash_movement" });
  const shiftRow = (id: string) => db.prepare("SELECT * FROM shifts WHERE id = ?").get(id) as Record<string, unknown>;
  const closeEvents = () =>
    (db.prepare("SELECT metadata FROM audit_events WHERE action = ? ORDER BY seq").all("shift.close") as { metadata: string | null }[])
      .filter((a) => (a.metadata ?? "").includes('"counted"'));
  return { store, owner, userWith, raw, shiftRow, closeEvents };
}

/** A cashier with an open shift (opening 10_000, a sale of 5_000 and a refund of 1_000): expected cash 14_000. */
async function cashierShift() {
  const s = await setup();
  const cashier = await s.userWith("cashier", "cash1");
  const shift = await openShift(s.store, cashier, { openingAmount: 10_000 });
  await s.raw(cashier, shift.shiftId, "sale", 5_000);
  await s.raw(cashier, shift.shiftId, "refund", -1_000);
  return { ...s, cashier, shift };
}

test("allowed: the cashier closes her shift and gets ok with the figures, the shift is closed in the database", async () => {
  const { store, cashier, shift, shiftRow, closeEvents } = await cashierShift();
  const out = await closeShiftWithMessage(store, cashier, { countedAmount: 13_500 }, arabic, { now: () => clock + 10 });
  assert.equal(out.ok, true);
  if (!out.ok) return;
  assert.equal(out.result.shiftId, shift.shiftId);
  assert.equal(out.result.expected, 14_000);
  assert.equal(out.result.counted, 13_500);
  assert.equal(out.result.difference, -500);
  assert.equal(out.result.kind, "shortage");
  assert.equal("message" in out, false, "a success carries no message");
  const row = shiftRow(shift.shiftId);
  assert.equal(row["status"], "closed");
  assert.equal(row["closing_amount"], 13_500);
  assert.equal(closeEvents().length, 1);
  assert.equal(await getCurrentShift(store, cashier), null);
});

test("allowed: the shift id of the screen works, and a balanced close is a success", async () => {
  const { store, cashier, shift } = await cashierShift();
  const out = await closeShiftWithMessage(store, cashier, { countedAmount: 14_000, shiftId: shift.shiftId }, english);
  assert.equal(out.ok, true);
  if (out.ok) assert.equal(out.result.kind, "balanced");
});

test("forbidden: a storekeeper gets the code and the fixed message (both languages), and the shift stays open with no close event", async () => {
  const { store, owner, userWith, shiftRow, closeEvents } = await setup();
  const keeper = await userWith("storekeeper", "keep1");
  const shift = await openShift(store, owner, { openingAmount: 500 });
  for (const [say, language] of [[arabic, "ar"], [english, "en"]] as const) {
    for (const input of [{ countedAmount: 500 }, { countedAmount: 500, shiftId: shift.shiftId }]) {
      const out = await closeShiftWithMessage(store, keeper, input, say);
      assert.deepEqual(out, { ok: false, code: "forbidden", message: shiftCloseErrorWords(language)["forbidden"] });
    }
  }
  assert.equal(shiftRow(shift.shiftId)["status"], "open");
  assert.equal(closeEvents().length, 0);
});

test("already closed: the second close (with the shift id) gives the fixed message and changes nothing", async () => {
  const { store, cashier, shift, shiftRow, closeEvents } = await cashierShift();
  const first = await closeShiftWithMessage(store, cashier, { countedAmount: 14_000, shiftId: shift.shiftId }, arabic);
  assert.equal(first.ok, true);
  const before = shiftRow(shift.shiftId);
  const second = await closeShiftWithMessage(store, cashier, { countedAmount: 1, shiftId: shift.shiftId }, arabic);
  assert.deepEqual(second, { ok: false, code: "shift_already_closed", message: shiftCloseErrorWords("ar")["shift_already_closed"] });
  const third = await closeShiftWithMessage(store, cashier, { countedAmount: 1, shiftId: shift.shiftId }, english);
  assert.deepEqual(third, { ok: false, code: "shift_already_closed", message: shiftCloseErrorWords("en")["shift_already_closed"] });
  assert.deepEqual(shiftRow(shift.shiftId), before, "the closed shift is not touched by a repeat");
  assert.equal(closeEvents().length, 1, "one close event only");
});

test("closing again without a shift id: no open shift, with its own fixed message", async () => {
  const { store, cashier } = await cashierShift();
  await closeShiftWithMessage(store, cashier, { countedAmount: 14_000 }, arabic);
  const again = await closeShiftWithMessage(store, cashier, { countedAmount: 14_000 }, arabic);
  assert.deepEqual(again, { ok: false, code: "no_open_shift", message: shiftCloseErrorWords("ar")["no_open_shift"] });
});

test("other refusals of the core keep their codes: bad amount, bad id, another person's shift, unknown shift", async () => {
  const { store, owner, cashier, userWith, shift, shiftRow } = await cashierShift();
  const other = await userWith("cashier", "cash2");
  const codes = async (input: { countedAmount: number; shiftId?: string }, who = cashier) => {
    const out = await closeShiftWithMessage(store, who, input, english);
    assert.equal(out.ok, false);
    return out.ok ? "ok" : out.code;
  };
  assert.equal(await codes({ countedAmount: -1 }), "counted_invalid");
  assert.equal(await codes({ countedAmount: 1.5 }), "counted_invalid");
  assert.equal(await codes({ countedAmount: Number.NaN }), "counted_invalid");
  assert.equal(await codes({ countedAmount: Number.MAX_SAFE_INTEGER }), "counted_too_large");
  assert.equal(await codes({ countedAmount: 1, shiftId: "" }), "shift_invalid");
  assert.equal(await codes({ countedAmount: 1 }, other), "no_open_shift");
  assert.equal(await codes({ countedAmount: 1, shiftId: shift.shiftId }, other), "shift_not_found");
  assert.equal(await codes({ countedAmount: 1, shiftId: "00000000-0000-4000-8000-000000000000" }), "shift_not_found");
  void owner;
  assert.equal(shiftRow(shift.shiftId)["status"], "open", "no refusal closed the shift");
});

test("never throws: an unknown failure is the general message, and no exception text or typed value reaches the outcome", async () => {
  const boom = { transaction: async () => { throw new Error("SECRET-DB-PATH /var/db 987654"); } };
  const out = await closeShiftWithMessage(boom as never, { pharmacyId: "p", userId: "u" }, { countedAmount: 987_654 }, arabic);
  assert.deepEqual(out, { ok: false, code: "failed", message: shiftCloseErrorWords("ar")["failed"] });
  const text = JSON.stringify(out);
  assert.ok(!text.includes("SECRET") && !text.includes("987654"));
  // the storage layer's own refusal (a plain object with the code "forbidden") is turned into `forbidden` by closeShift; any other plain object is `failed`
  const refused = { transaction: async () => { throw { code: "forbidden" }; } };
  assert.equal((await closeShiftWithMessage(refused as never, { pharmacyId: "p", userId: "u" }, { countedAmount: 1 }, arabic) as { code?: string }).code, "forbidden");
  const weird = { transaction: async () => { throw { code: "not-a-known-code" }; } };
  const plain = await closeShiftWithMessage(weird as never, { pharmacyId: "p", userId: "u" }, { countedAmount: 1 }, arabic);
  assert.deepEqual(plain, { ok: false, code: "failed", message: shiftCloseErrorWords("ar")["failed"] });
  const nothing = { transaction: async () => { throw undefined; } };
  assert.equal((await closeShiftWithMessage(nothing as never, { pharmacyId: "p", userId: "u" }, { countedAmount: 1 }, arabic)).ok, false);
});

test("a message function that fails or gives no text never breaks the call: the message is empty", async () => {
  const { store, owner } = await setup();
  const keeper = await (async () => {
    const deps = { store, engine: { hash: async () => new Uint8Array(32).fill(7) }, randomBytes: (n: number) => new Uint8Array(n).fill(3) };
    const { userId } = await createUser(deps, owner, { username: "keep9", displayName: "k", password: "correct-horse-9", role: "storekeeper" });
    return { pharmacyId: owner.pharmacyId, userId };
  })();
  const throwing = await closeShiftWithMessage(store, keeper, { countedAmount: 1 }, () => { throw new Error("words are down"); });
  assert.deepEqual(throwing, { ok: false, code: "forbidden", message: "" });
  const notText = await closeShiftWithMessage(store, keeper, { countedAmount: 1 }, (() => 42) as unknown as ShiftCloseMessageOf);
  assert.deepEqual(notText, { ok: false, code: "forbidden", message: "" });
});

test("the core file stays free of words, UI and console", async () => {
  const { readFileSync } = await import("node:fs");
  const src = readFileSync(new URL("../../core/src/shift-close-action.ts", import.meta.url), "utf8");
  assert.ok(!/[\u0600-\u06FF]/.test(src), "no Arabic text in the core");
  assert.ok(!/@sis\/ui|react|console\./.test(src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")));
});
