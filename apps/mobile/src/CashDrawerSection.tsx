// Task 4.18.4. The cash drawer screen: open a shift, see the drawer balance, deposit, withdraw, and read the movements of the open shift.
// Every rule and every permission is decided by @sis/core (openShift, recordCashMovement, getCurrentShift, getCashDrawer, listCashMovements) and
// checked again there inside the transaction; this screen only asks, shows states and fixed words. Nothing typed is shown in an error or logged.
// - Hidden for a person with none of `shifts.open`, `shifts.close`, `cash.movements` (no section rather than a section that cannot work).
// - A cashier has `shifts.open` and `shifts.close` but not `cash.movements`: she sees her own balance and closes her shift (4.19).
// - Each deposit/withdrawal form makes ONE request id when it opens (a UUID). A retry after a failure reuses it, so the core can refuse a repeat.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import {
  CASH_MOVEMENTS_PAGE_MAX, closeShiftWithMessage, getCashDrawer, getCurrentShift, listCashMovements, listCashRegisters, openShift, recordCashMovement,
  type CashDrawer, type CashMovementRecord, type CashRegisterInfo, type CurrentShift,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  balanceAfterMovement, cashDrawerWords, cashErrorField, cashErrorMessage, cashFigures, cashTypeLabel, errorCodeOf, formatCashAmount, layout,
  movementTimeText, parseMoneyText, shiftCloseDialogWords, shiftCloseErrorMessage, shiftCloseSummaryWords, type CashDrawerWords, type CashErrorField, type ColumnDef,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { ShiftCloseDialog } from "./ShiftCloseDialog";
import { ShiftCloseSummary, type ClosedShiftSummary } from "./ShiftCloseSummary";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { useNotify } from "./components/Notifications";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { newRequestId } from "./request-id";
import { getCurrentSession } from "./session";

const STEP = 50;
const REASON_MAX = 200;

interface Ready {
  readonly canOpen: boolean;
  readonly canMove: boolean;
  readonly canClose: boolean;
  readonly shift: CurrentShift | null;
  readonly drawer: CashDrawer | null;
  readonly items: readonly CashMovementRecord[];
  readonly movementsFailed: boolean;
  readonly registers: readonly CashRegisterInfo[];
}
type Load = { readonly name: "hidden" | "loading" | "failed" } | { readonly name: "ready"; readonly data: Ready };
type Form = "deposit" | "withdrawal" | null;

interface Problem { readonly field: CashErrorField | null; readonly text: string }

export function CashDrawerSection({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = cashDrawerWords(language);
  const [load, setLoad] = useState<Load>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [limit, setLimit] = useState(STEP);
  const [form, setForm] = useState<Form>(null);
  const [closeDialogVisible, setCloseDialogVisible] = useState(false);
  const [closeError, setCloseError] = useState<string | null>(null);
  const [closedSummary, setClosedSummary] = useState<ClosedShiftSummary | null>(null);
  const { notify } = useNotify();
  const closeWords = shiftCloseDialogWords(language);
  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  // one read of everything the screen shows (an older, slower answer must not replace a newer one)
  useEffect(() => {
    let active = true;
    const show = (next: Load) => { if (active) setLoad(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "hidden" });
        const { pharmacyId, userId } = check.session;
        const scope = { pharmacyId, userId };
        const granted = await storage.permissionsOf(pharmacyId, userId);
        const canOpen = granted.has("shifts.open");
        const canMove = granted.has("cash.movements");
        const canClose = granted.has("shifts.close");
        const canReadOwnDrawer = canMove || canClose;
        if (!canOpen && !canMove && !canClose) return show({ name: "hidden" });
        if (active) setLoad((previous) => (previous.name === "hidden" ? { name: "loading" } : previous));

        const shift = await getCurrentShift(storage, scope);
        if (shift === null) {
          if (active) { setCloseDialogVisible(false); setCloseError(null); }
          let registers: readonly CashRegisterInfo[] = [];
          if (canOpen) {
            try { registers = await listCashRegisters(storage, scope); } catch { registers = []; } // the default register is used when the list is not available
          }
          return show({ name: "ready", data: { canOpen, canMove, canClose, shift: null, drawer: null, items: [], movementsFailed: false, registers } });
        }
        let drawer: CashDrawer | null = null;
        let items: readonly CashMovementRecord[] = [];
        let movementsFailed = false;
        if (canReadOwnDrawer) {
          drawer = await getCashDrawer(storage, scope);
          if (drawer !== null) {
            try {
              items = (await listCashMovements(storage, scope, { shiftId: drawer.shiftId, limit })).items;
            } catch {
              movementsFailed = true; // the balance is still shown; only the list says it failed
            }
          }
        }
        show({ name: "ready", data: { canOpen, canMove, canClose, shift, drawer, items, movementsFailed, registers: [] } });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt, limit]);

  if (load.name === "hidden") return null;

  function retry(): void {
    setLoad({ name: "loading" });
    refresh();
  }
  function changed(): void {
    setForm(null);
    refresh();
  }

  const data = load.name === "ready" ? load.data : null;
  const figures = data !== null && data.drawer !== null ? cashFigures(data.drawer.summary) : null;

  async function confirmClose(countedAmount: number): Promise<boolean> {
    if (data === null || data.shift === null) return false;
    const { id: shiftId, registerName, openedAt } = data.shift;
    setCloseError(null);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) {
        setCloseError(shiftCloseErrorMessage("forbidden", language));
        return false;
      }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const outcome = await closeShiftWithMessage(storage, scope, { shiftId, countedAmount }, (code) => shiftCloseErrorMessage(code, language));
      if (!outcome.ok) {
        // the shift on screen is no longer the truth: close the dialog, say why, and read again
        if (outcome.code === "shift_already_closed" || outcome.code === "no_open_shift" || outcome.code === "shift_not_found") {
          setCloseDialogVisible(false);
          notify({ status: "info", text: outcome.message });
          refresh();
          return false;
        }
        setCloseError(outcome.message);
        return false;
      }
      setClosedSummary({ result: outcome.result, registerName, openedAt });
      setCloseDialogVisible(false);
      notify({ status: "success", text: shiftCloseSummaryWords(language).success });
      refresh();
      return true;
    } catch {
      setCloseError(shiftCloseErrorMessage("failed", language)); // reading the session failed
      return false;
    }
  }

  const columns: readonly ColumnDef<CashMovementRecord>[] = [
    { id: "time", header: words.colTime, kind: "code", value: (m) => movementTimeText(m.createdAt) },
    { id: "type", header: words.colType, kind: "text", value: (m) => cashTypeLabel(m.type, language), primary: true },
    { id: "amount", header: words.colAmount, kind: "number", value: (m) => m.amount },
    { id: "reason", header: words.colReason, kind: "text", value: (m) => m.reason, weight: 2 },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.note}</CardText>
      {closedSummary !== null ? <ShiftCloseSummary summary={closedSummary} /> : null}

      {load.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {load.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}

      {data !== null && data.shift === null ? (
        data.canOpen
          ? <OpenShiftForm storage={storage} registers={data.registers} onOpened={() => { setClosedSummary(null); changed(); }} />
          : <NoticeCard notice={{ status: "warning", text: words.noPermission }} />
      ) : null}

      {data !== null && data.shift !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{words.shiftTitle}</CardText>
          <CardText role="bodySmall">{`${words.register}: ${data.shift.registerName}`}</CardText>
          <CardText role="bodySmall">{`${words.openedAt}: ${movementTimeText(data.shift.openedAt)}`}</CardText>
          <CardText role="bodySmall">{`${words.openingFigure}: ${formatCashAmount(data.shift.openingAmount)}`}</CardText>
          {figures !== null ? (
            <>
              <CardText role="label">{`${words.balance}: ${formatCashAmount(figures.balance)}`}</CardText>
              <CardText role="bodySmall">{`${words.deposits}: ${formatCashAmount(figures.deposits)}`}</CardText>
              <CardText role="bodySmall">{`${words.withdrawals}: ${formatCashAmount(figures.withdrawals)}`}</CardText>
              <CardText role="bodySmall">{`${words.sales}: ${formatCashAmount(figures.sales)}`}</CardText>
              <CardText role="bodySmall">{`${words.other}: ${formatCashAmount(figures.other)}`}</CardText>
            </>
          ) : <NoticeCard notice={{ status: "info", text: words.noBalanceAccess }} />}
          <Button label={words.refresh} onPress={refresh} variant="ghost" fullWidth />
          {data.canClose && data.drawer !== null ? (
            <Button label={closeWords.confirm} onPress={() => { setCloseError(null); setCloseDialogVisible(true); }} variant="secondary" fullWidth />
          ) : null}
          {data.canClose && data.drawer === null ? <NoticeCard notice={{ status: "warning", text: closeWords.unavailable }} /> : null}
        </View>
      ) : null}

      {data !== null && data.shift !== null && data.drawer !== null && data.canClose ? (
        <ShiftCloseDialog visible={closeDialogVisible} expected={data.drawer.summary.balance} onCancel={() => { setCloseDialogVisible(false); setCloseError(null); }}
          onConfirm={confirmClose} closeError={closeError} onClearError={() => setCloseError(null)} />
      ) : null}

      {data !== null && data.canMove && figures !== null ? (
        form === null ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            <Button label={words.deposit} onPress={() => setForm("deposit")} />
            <Button label={words.withdrawal} onPress={() => setForm("withdrawal")} variant="secondary" />
          </View>
        ) : (
          <MovementForm key={form} storage={storage} kind={form} balance={figures.balance} words={words} onDone={changed} onCancel={() => setForm(null)} />
        )
      ) : null}

      {data !== null && data.drawer !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{words.movementsTitle}</CardText>
          {data.movementsFailed ? (
            <>
              <NoticeCard notice={{ status: "danger", text: words.movementsFailed }} />
              <Button label={words.retry} onPress={refresh} variant="secondary" fullWidth />
            </>
          ) : null}
          {!data.movementsFailed && data.items.length === 0 ? <CardText role="bodySmall">{words.movementsEmpty}</CardText> : null}
          {data.items.length > 0 ? <DataList embedded columns={columns} rows={data.items} keyOf={(m) => m.id} /> : null}
          {data.items.length >= limit && limit < CASH_MOVEMENTS_PAGE_MAX ? (
            <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => Math.min(CASH_MOVEMENTS_PAGE_MAX, n + STEP))} fullWidth />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

/** Opens the person's shift. The register is the default one unless the pharmacy has more than one active register. */
function OpenShiftForm({ storage, registers, onOpened }: {
  readonly storage: Storage;
  readonly registers: readonly CashRegisterInfo[];
  readonly onOpened: () => void;
}) {
  const { language } = useLanguage();
  const words = cashDrawerWords(language);
  const { notify } = useNotify();
  const choices = registers.filter((r) => r.active);
  const [amount, setAmount] = useState("");
  const [registerId, setRegisterId] = useState<string | null>(choices.length > 1 ? (choices[0]?.id ?? null) : null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  function read(): number | null {
    const parsed = parseMoneyText(amount, { allowZero: true });
    if (parsed.ok) return parsed.value;
    setConfirming(false);
    setProblem({ field: "amount", text: words.amountErrors[parsed.code] ?? words.errors["amount_invalid"] ?? "" });
    return null;
  }

  function ask(): void {
    if (busy) return;
    if (read() === null) return;
    setProblem(null);
    setConfirming(true);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const openingAmount = read();
    if (openingAmount === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setConfirming(false); setProblem({ field: null, text: cashErrorMessage("forbidden", language) }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      await openShift(storage, scope, { openingAmount, cashRegisterId: registerId });
      notify({ status: "success", text: words.openDone });
      onOpened();
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === "user_has_open_shift") { // another device opened it: show the shift that is open now
        notify({ status: "info", text: cashErrorMessage(code, language) });
        onOpened();
        return;
      }
      setConfirming(false);
      setProblem({ field: cashErrorField(code), text: cashErrorMessage(code, language) }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  const amountError = problem !== null && problem.field === "amount" ? problem.text : undefined;
  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="bodySmall">{words.noShift}</CardText>
      <CardText role="label">{words.openTitle}</CardText>
      {choices.length > 1 ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{words.register}</CardText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            {choices.map((r) => (
              <Button key={r.id} label={registerId === r.id ? `${r.name} ✓` : r.name} variant={registerId === r.id ? "primary" : "secondary"}
                disabled={busy} onPress={() => { setConfirming(false); setRegisterId(r.id); }} />
            ))}
          </View>
        </View>
      ) : null}
      <TextField label={words.openingAmount} value={amount} kind="integer" disabled={busy} hint={words.openingHint} error={amountError}
        onChangeText={(text) => { setConfirming(false); setAmount(text); }} />
      {problem !== null && problem.field !== "amount" ? <NoticeCard notice={{ status: "danger", text: problem.text }} /> : null}
      {confirming ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{words.confirmOpen}</CardText>
          <Button label={words.confirm} onPress={() => { void submit(); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => setConfirming(false)} fullWidth />
        </View>
      ) : (
        <Button label={words.openButton} onPress={ask} disabled={busy} fullWidth />
      )}
    </View>
  );
}

/** One deposit or withdrawal. The request id is made once, when the form opens, and kept until the form closes. */
function MovementForm({ storage, kind, balance, words, onDone, onCancel }: {
  readonly storage: Storage;
  readonly kind: "deposit" | "withdrawal";
  readonly balance: number;
  readonly words: CashDrawerWords;
  readonly onDone: () => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const { notify } = useNotify();
  const [requestId] = useState(() => newRequestId());
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const isDeposit = kind === "deposit";

  function read(): { readonly amount: number; readonly reason: string } | null {
    const parsed = parseMoneyText(amount);
    if (!parsed.ok) {
      setConfirming(false);
      setProblem({ field: "amount", text: words.amountErrors[parsed.code] ?? words.errors["amount_invalid"] ?? "" });
      return null;
    }
    if (reason.trim() === "") {
      setConfirming(false);
      setProblem({ field: "reason", text: cashErrorMessage("reason_required", language) });
      return null;
    }
    if (!isDeposit && parsed.value > balance) {
      setConfirming(false);
      setProblem({ field: "amount", text: cashErrorMessage("insufficient_cash", language) });
      return null;
    }
    return { amount: parsed.value, reason };
  }

  function ask(): void {
    if (busy) return;
    if (read() === null) return;
    setProblem(null);
    setConfirming(true);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const typed = read();
    if (typed === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setConfirming(false); setProblem({ field: null, text: cashErrorMessage("forbidden", language) }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      await recordCashMovement(storage, scope, { requestId, kind, amount: typed.amount, reason: typed.reason });
      notify({ status: "success", text: isDeposit ? words.depositDone : words.withdrawalDone });
      onDone();
    } catch (error) {
      const code = errorCodeOf(error);
      if (code === "duplicate_request" || code === "no_open_shift") { // already recorded, or the shift is gone: show what is true now
        notify({ status: code === "duplicate_request" ? "info" : "danger", text: cashErrorMessage(code, language) });
        onDone();
        return;
      }
      setConfirming(false);
      setProblem({ field: cashErrorField(code), text: cashErrorMessage(code, language) }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  const shownAfter = (() => {
    const parsed = parseMoneyText(amount);
    return parsed.ok ? balanceAfterMovement(kind, balance, parsed.value) : null;
  })();
  const amountError = problem !== null && problem.field === "amount" ? problem.text : undefined;
  const reasonError = problem !== null && problem.field === "reason" ? problem.text : undefined;
  const hint = isDeposit ? words.amountHint : `${words.maxWithdrawal}: ${formatCashAmount(balance)}`;

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{isDeposit ? words.depositTitle : words.withdrawalTitle}</CardText>
      <TextField label={words.amount} value={amount} kind="integer" disabled={busy} hint={hint} error={amountError}
        onChangeText={(text) => { setConfirming(false); setAmount(text); }} />
      <TextField label={words.reason} value={reason} disabled={busy} hint={words.reasonHint} error={reasonError} maxLength={REASON_MAX}
        onChangeText={(text) => { setConfirming(false); setReason(text); }} />
      {problem !== null && problem.field === null ? <NoticeCard notice={{ status: "danger", text: problem.text }} /> : null}
      {confirming ? (
        <View style={{ gap: layout.itemGap }}>
          {shownAfter === null ? null : <CardText role="bodySmall">{`${words.balanceAfter}: ${formatCashAmount(shownAfter)}`}</CardText>}
          <CardText role="bodySmall">{isDeposit ? words.confirmDeposit : words.confirmWithdrawal}</CardText>
          <Button label={words.confirm} onPress={() => { void submit(); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => setConfirming(false)} fullWidth />
        </View>
      ) : (
        <Button label={words.review} onPress={ask} disabled={busy} fullWidth />
      )}
      <Button label={words.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </View>
  );
}
