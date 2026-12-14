# 4.19.4.5.2: closeShiftWithMessage (core): calls closeShift, returns ok or a fixed error message. Real-database tests. Safe to run twice.
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)" || exit 1
for f in packages/core/src/shift-close-store.ts packages/ui/src/shift-close-errors.ts packages/core/src/index.ts docs/ARCHITECTURE.md packages/db/test/shift-close.test.ts; do
  [ -f "$f" ] || { echo "ERROR: $f not found. Run from the repo root after 4.19.4.5.1."; exit 1; }
done

echo "== 1/4 files"
cat > packages/core/src/shift-close-action.ts <<'SIS_EOF'
// Task 4.19.4.5.2. The ONE call a screen makes to close a shift: it runs `closeShift` (4.19.3) and gives back either "closed" or a fixed error
// message. Nothing here decides a rule: the permission, the shift and the amount are all checked by `closeShift` inside its own transaction.
//
// Rules kept here:
//  - NEVER throws. Every failure becomes `{ ok: false, code, message }`; a failure that is not a ShiftClosingError (or has no known code) is `failed`.
//  - The message comes from the caller (`messageOf`, in practice `shiftCloseErrorMessage(code, language)` of @sis/ui: the core has no words and does not
//    import the UI). If `messageOf` itself fails or gives something that is not text, the message is an empty text, never an exception text.
//  - Never the text of an exception and never a typed value (amount, shift id) in the outcome or in the message.
//  - Not here (on purpose): the dialog, showing the message and the `onClosed` property (4.19.4.5.3).
import { ShiftClosingError, closeShift, type CloseShiftInput, type CloseShiftOptions, type CloseShiftResult, type ShiftCloseStore, type ShiftClosingErrorCode } from "./shift-close-store.ts";

export type CloseShiftOutcome =
  | { readonly ok: true; readonly result: CloseShiftResult }
  | { readonly ok: false; readonly code: ShiftClosingErrorCode; readonly message: string };

/** Gives the fixed message of an error code (for example `(code) => shiftCloseErrorMessage(code, language)` of @sis/ui). */
export type ShiftCloseMessageOf = (code: ShiftClosingErrorCode) => string;

const KNOWN: readonly string[] = [
  "counted_invalid", "counted_too_large", "shift_invalid", "no_open_shift", "shift_not_found", "not_own_shift",
  "shift_already_closed", "history_invalid", "time_invalid", "conflict", "forbidden", "failed",
] satisfies readonly ShiftClosingErrorCode[];

function codeOf(error: unknown): ShiftClosingErrorCode {
  if (error instanceof ShiftClosingError && KNOWN.includes(error.code)) return error.code;
  return "failed";
}

function messageFor(messageOf: ShiftCloseMessageOf, code: ShiftClosingErrorCode): string {
  try {
    const text: unknown = messageOf(code);
    return typeof text === "string" ? text : "";
  } catch {
    return "";
  }
}

/** Closes the person's shift. Returns `{ ok: true, result }`, or `{ ok: false, code, message }`. Never throws. */
export async function closeShiftWithMessage(
  store: ShiftCloseStore, scope: { pharmacyId: string; userId: string }, input: CloseShiftInput, messageOf: ShiftCloseMessageOf, options: CloseShiftOptions = {},
): Promise<CloseShiftOutcome> {
  try {
    return { ok: true, result: await closeShift(store, scope, input, options) };
  } catch (error) {
    const code = codeOf(error);
    return { ok: false, code, message: messageFor(messageOf, code) };
  }
}
SIS_EOF

cat > packages/db/test/shift-close-action.test.ts <<'SIS_EOF'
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
SIS_EOF

echo "== 2/4 edits"
python3 - <<'PY' || { echo "ERROR: edits failed."; exit 1; }
import sys
def rw(p, f):
    s = open(p, encoding="utf-8").read()
    t = f(s)
    if t != s: open(p, "w", encoding="utf-8").write(t)

def idx(s):
    if "shift-close-action" in s: return s
    a = 'export * from "./shift-close-store.ts";'
    if s.count(a) != 1: sys.exit("anchor not found in packages/core/src/index.ts")
    return s.replace(a, a + '\nexport * from "./shift-close-action.ts";')
rw("packages/core/src/index.ts", idx)

NOTE = ("- 4.19.4.5.2 adds `packages/core/src/shift-close-action.ts` (exported from `@sis/core`): `closeShiftWithMessage(store, scope, { countedAmount, shiftId? }, messageOf, { now? })`. "
  "It calls `closeShift` (4.19.3) and returns `{ ok: true, result }` (the `CloseShiftResult`) or `{ ok: false, code, message }`. It NEVER throws: a failure that is not a `ShiftClosingError` "
  "(or has no known code) is `failed`. `messageOf(code)` is given by the caller (the screen passes `(code) => shiftCloseErrorMessage(code, language)` of `@sis/ui`; the core has no words and does not import the UI); "
  "if it fails or gives no text the message is an empty text. No exception text and no typed value (amount, shift id) is ever in the outcome. No rule is decided here: permission, shift and amount are checked by `closeShift` inside its own transaction. "
  "Tests on real storage: `packages/db/test/shift-close-action.test.ts` (allowed, forbidden, already closed with and without the shift id, the other codes, both languages, nothing thrown, nothing leaked). "
  "Not done here (on purpose): showing the message in the dialog and the `onClosed(result)` property (4.19.4.5.3). The schema, the access policy and every screen are NOT changed.\n")
def arch(s):
    if "4.19.4.5.2 adds" in s: return s
    return s.rstrip("\n") + "\n" + NOTE
rw("docs/ARCHITECTURE.md", arch)
PY

echo "== 3/4 new tests"
if [ ! -d node_modules ]; then echo "Files written, but node_modules is missing. Run 'pnpm install' then run this script again."; exit 0; fi
R_NEW=NO; R_DB=NO; R_CORE=NO
( cd packages/db && timeout 120 node --experimental-strip-types --test test/shift-close-action.test.ts </dev/null >/tmp/sis-419452-new.log 2>&1 ) && R_NEW=YES || { grep -E "^not ok|error:|expected:|actual:" /tmp/sis-419452-new.log | head -n 25; echo "(details: /tmp/sis-419452-new.log)"; }
[ "$R_NEW" = YES ] && grep -E "^# (tests|pass|fail)" /tmp/sis-419452-new.log
echo "== 4/4 all @sis/db tests and typecheck @sis/core"
timeout 280 pnpm --filter @sis/db test </dev/null >/tmp/sis-419452-db.log 2>&1 && R_DB=YES || { grep -E "^not ok|^# fail" /tmp/sis-419452-db.log | head -n 20; echo "(details: /tmp/sis-419452-db.log)"; }
timeout 250 pnpm --filter @sis/core typecheck </dev/null >/tmp/sis-419452-core.log 2>&1 && R_CORE=YES || { head -n 20 /tmp/sis-419452-core.log; echo "(details: /tmp/sis-419452-core.log)"; }

echo
echo "RESULT 4.19.4.5.2: new tests=$R_NEW | db tests=$R_DB | typecheck core=$R_CORE"
if [ "$R_NEW" = YES ] && [ "$R_DB" = YES ] && [ "$R_CORE" = YES ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.19.4.5.2: closeShiftWithMessage (calls closeShift, ok or fixed error message)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the /tmp/sis-419452-*.log files) into the chat."
fi
exit 0
