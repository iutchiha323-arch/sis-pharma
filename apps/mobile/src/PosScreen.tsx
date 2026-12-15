// Task 4.22.3. The POS screen (شاشة نقطة البيع): search a product by name or code, scan or type a barcode, choose the pack, and see the cart with its totals.
// Task 4.22.4 adds the SAVE button: it calls `createSale` of @sis/core with the lines of the cart ONLY (no price, discount or tax: the core reads the price and decides the rest),
// keeps the cart and says why when the core refuses (every error code has fixed words in pos-save.ts), and after a success shows the figures the CORE decided and clears the cart.
// One save at a time: a second press while one runs does nothing. Task 4.23.4.2 submits the customer and payment lines with the cart in one core operation; the core decides the payment result.
// Every rule is decided in @sis/ui (pos-cart.ts: the cart, pos-search.ts: finding and scanning, pos-screen.ts: access, totals and words) and tested there;
// every read goes through the core (searchProducts, findProductByBarcode, getProductPackaging), which checks the permission again.
// - Needs `sales.create` to sell and `products.view` to search. Without `sales.create` the screen says so in words; it is never an empty box.
// - Typing searches after a pause (the same text search as the products screen). A barcode is looked up only when the person SUBMITS it (the Enter of a scanner or the
//   search key): a code typed slowly must never put a product in the cart by itself. A code with no product falls back to the text search that is already on screen.
// - A product with only the base unit goes into the cart at once; with packs the cashier chooses one. The PRICE comes from the database and is shown, never typed.
// - The cart lives in memory of this screen only. An older, slower answer never replaces a newer one. A press cannot run twice. Nothing typed is shown in an error or logged.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import { createSale, findProductByBarcode, getProductPackaging, listCustomers, searchProducts, type Customer, type ProductPage, type SaleResult } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  EMPTY_POS_CART, POS_SEARCH_DELAY_MS, POS_PAYMENT_LINES_MAX, cartToSaleInput, posCartReady, posSaveFailureMessage, posSavedRows, posSaveWords, POS_SEARCH_LIMIT, addToPosCart, errorCodeOf, layout, posAccess, posAutoPick, posCartMessage, posCartWords, posLineView,
  posMoreResultsText, posPackChoices, posQuantityFromText, posReadFailure, posScanMessage, posScanOutcome, posScreenWords, posSearchRows, posSearchWords,
  posTotalsView, readPosInput, removePosLine, setPosLineQuantity, posPaymentInputFromDrafts, posPaymentErrorField, posPaymentErrorMessage, posPaymentSummary,
  type Notice, type PosAccess, type PosCart, type PosCartLine, type PosCartResult, type PosPackChoice, type PosPick, type PosSearchRow, type PosPaymentDraftLine,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { PosPaymentDialog } from "./PosPaymentDialog";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type Gate = { readonly name: "loading" | "hidden" | "failed" } | { readonly name: "ready"; readonly access: PosAccess };
type Found =
  | { readonly name: "idle" | "searching" | "failed" | "forbidden" }
  | { readonly name: "ready"; readonly page: ProductPage };
interface Choices { readonly productName: string; readonly items: readonly PosPackChoice[] }
type CustomerState = { readonly name: "idle" | "loading" | "failed" } | { readonly name: "ready"; readonly items: readonly Customer[] };

export function PosScreen({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = posScreenWords(language);
  const searchWords = posSearchWords(language);
  const cartWords = posCartWords(language);
  const saveWords = posSaveWords(language);
  const [gate, setGate] = useState<Gate>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found>({ name: "idle" });
  const [cart, setCart] = useState<PosCart>(EMPTY_POS_CART);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [message, setMessage] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [saved, setSaved] = useState<SaleResult | null>(null);
  const [saveProblem, setSaveProblem] = useState<Notice | null>(null);
  const [paymentVisible, setPaymentVisible] = useState(false);
  const [paymentDrafts, setPaymentDrafts] = useState<PosPaymentDraftLine[]>([{ method: "cash", amountText: "" }]);
  const [paymentProblem, setPaymentProblem] = useState<Notice | null>(null);
  const [invalidPaymentLine, setInvalidPaymentLine] = useState<number | undefined>(undefined);
  const [customerQuery, setCustomerQuery] = useState("");
  const [customerState, setCustomerState] = useState<CustomerState>({ name: "idle" });
  const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(null);
  const cartRef = useRef<PosCart>(EMPTY_POS_CART); // the newest cart, for answers that arrive after the person changed it
  const busyRef = useRef(false);

  const commit = useCallback((next: PosCart) => { cartRef.current = next; setCart(next); }, []);

  // what the person may do (one read; an older answer must not replace a newer one)
  useEffect(() => {
    let active = true;
    const show = (next: Gate) => { if (active) setGate(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "hidden" });
        const granted = await storage.permissionsOf(check.session.pharmacyId, check.session.userId);
        show({ name: "ready", access: posAccess(granted) });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  const canSearch = gate.name === "ready" && gate.access === "ok";

  // the text search, after the typing pauses (an older, slower search must not replace a newer one)
  useEffect(() => {
    if (!canSearch) return;
    const input = readPosInput(text);
    if (input.kind === "empty") { setFound({ name: "idle" }); return; }
    let active = true;
    const show = (next: Found) => { if (active) setFound(next); };
    setFound({ name: "searching" });
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "forbidden" });
          const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
          show({ name: "ready", page: await searchProducts(storage, scope, input.query, POS_SEARCH_LIMIT) });
        } catch (error) {
          show({ name: posReadFailure(errorCodeOf(error)) }); // fixed words only
        }
      })();
    }, POS_SEARCH_DELAY_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, text, attempt, canSearch]);

  // Customer lookup is a permission-checked read through the core. A failed lookup does not block a fully paid sale.
  useEffect(() => {
    if (!paymentVisible) return;
    let active = true;
    setCustomerState({ name: "loading" });
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) throw new Error("session unavailable");
          const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
          const page = await listCustomers(storage, scope, { query: customerQuery, status: "active", limit: 20 });
          if (active) setCustomerState({ name: "ready", items: page.items });
        } catch {
          if (active) setCustomerState({ name: "failed" });
        }
      })();
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, paymentVisible, customerQuery, attempt]);

  const rows = useMemo<readonly PosSearchRow[]>(() => (found.name === "ready" ? posSearchRows(found.page.items, language) : []), [found, language]);

  if (gate.name === "hidden") return null;

  /** Puts a pick in the cart (the newest cart), then clears what was typed. Says why in words when the cart refuses. */
  function addPick(pick: PosPick): void {
    const result = addToPosCart(cartRef.current, pick);
    if (!result.ok) {
      setMessage({ status: "danger", text: posCartMessage(result.code, language) });
      return;
    }
    commit(result.cart);
    setConfirmingClear(false);
    setSaved(null);
    setSaveProblem(null);
    setChoices(null);
    setText("");
    setMessage({ status: "success", text: words.added });
  }

  /** Runs one lookup at a time: a second press while one is running does nothing. */
  async function exclusive(work: () => Promise<void>): Promise<void> {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try { await work(); } finally { busyRef.current = false; setBusy(false); }
  }

  async function chooseProduct(row: PosSearchRow): Promise<void> {
    await exclusive(async () => {
      setMessage(null);
      setChoices(null);
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return setMessage({ status: "danger", text: words.noSalePermission });
        const packaging = await getProductPackaging(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, row.productId);
        const items = posPackChoices(packaging);
        const auto = posAutoPick(items);
        if (auto !== null) return addPick(auto);
        if (items.length === 0) return setMessage({ status: "warning", text: searchWords.inactive });
        setChoices({ productName: packaging.productName, items });
      } catch {
        setMessage({ status: "danger", text: words.unitsFailed });
      }
    });
  }

  /** The Enter of a scanner or the search key: a code is looked up; a text is already being searched. */
  async function submit(): Promise<void> {
    const input = readPosInput(text);
    if (input.kind !== "code") return;
    await exclusive(async () => {
      setMessage(null);
      setChoices(null);
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return setMessage({ status: "danger", text: words.noSalePermission });
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const match = await findProductByBarcode(storage, scope, input.code);
        // the name of the base unit is needed only when the code is of the base unit of an active product
        const baseUnitName = match !== null && match.unit === null && match.productStatus === "active"
          ? (await getProductPackaging(storage, scope, match.productId)).baseUnit
          : "";
        const outcome = posScanOutcome(match, baseUnitName);
        if (outcome.kind === "pick") return addPick(outcome.pick);
        setMessage({ status: outcome.kind === "not_found" ? "info" : "warning", text: posScanMessage(outcome, language) });
      } catch {
        setMessage({ status: "danger", text: words.scanFailed });
      }
    });
  }

  function changeQuantity(key: string, typed: string): PosCartResult {
    const result = setPosLineQuantity(cartRef.current, key, typed);
    if (result.ok) { commit(result.cart); setConfirmingClear(false); setSaveProblem(null); }
    return result;
  }

  function removeLine(key: string): void {
    const result = removePosLine(cartRef.current, key);
    if (result.ok) commit(result.cart);
    setConfirmingClear(false);
    setSaveProblem(null);
    setMessage(result.ok ? null : { status: "warning", text: posCartMessage(result.code, language) });
  }

  function clearCart(): void {
    commit(EMPTY_POS_CART);
    setConfirmingClear(false);
    setSaveProblem(null);
    setSelectedCustomer(null);
    setMessage(null);
  }

  /** Opens the controlled payment dialog. The core will calculate the final total when the sale is saved. */
  function openPaymentDialog(): void {
    if (!posCartReady(cartRef.current)) return;
    const view = posTotalsView(cartRef.current);
    setPaymentDrafts([{ method: "cash", amountText: view.subtotalText }]);
    setPaymentProblem(null);
    setInvalidPaymentLine(undefined);
    setCustomerQuery("");
    setPaymentVisible(true);
  }

  function changePaymentDraft(index: number, patch: Partial<PosPaymentDraftLine>): void {
    setPaymentDrafts((current) => current.map((line, i) => i === index ? { ...line, ...patch } : line));
    setPaymentProblem(null);
    setInvalidPaymentLine(undefined);
  }

  function addPaymentDraft(): void {
    setPaymentDrafts((current) => current.length >= POS_PAYMENT_LINES_MAX ? current : [...current, { method: "cash", amountText: "" }]);
    setPaymentProblem(null);
    setInvalidPaymentLine(undefined);
  }

  function removePaymentDraft(index: number): void {
    setPaymentDrafts((current) => current.filter((_, i) => i !== index));
    setPaymentProblem(null);
    setInvalidPaymentLine(undefined);
  }

  /** Empty payment lines request a full account sale; createSale still requires a valid selected customer. */
  function useAccountPayment(): void {
    setPaymentDrafts([]);
    setPaymentProblem(null);
    setInvalidPaymentLine(undefined);
  }

  /** Sends the cart, customer and payment lines in one core operation. The cart stays untouched on every failure. */
  async function confirmPayment(): Promise<void> {
    if (!posCartReady(cartRef.current) || busyRef.current) return;
    const prepared = posPaymentInputFromDrafts(paymentDrafts);
    if (!prepared.ok) {
      setPaymentProblem({ status: "danger", text: posPaymentErrorMessage(prepared.code, language) });
      setInvalidPaymentLine(posPaymentErrorField(prepared.code) === "amount" ? prepared.line : undefined);
      return;
    }
    await exclusive(async () => {
      setSaveProblem(null);
      setMessage(null);
      setChoices(null);
      setConfirmingClear(false);
      setPaymentProblem(null);
      setInvalidPaymentLine(undefined);
      const sent = cartRef.current;
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) {
          setPaymentProblem({ status: "danger", text: words.noSalePermission });
          return;
        }
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const result = await createSale(storage, scope, {
          ...cartToSaleInput(sent),
          customerId: selectedCustomer?.id ?? null,
          payments: prepared.payments,
        });
        commit(EMPTY_POS_CART);
        setText("");
        setSaved(result);
        setPaymentVisible(false);
        setSelectedCustomer(null);
        setPaymentDrafts([{ method: "cash", amountText: "" }]);
      } catch (error) {
        const code = errorCodeOf(error);
        const paymentCodes = ["payment_invalid", "payment_required", "underpaid", "change_not_cash"];
        const failure = paymentCodes.includes(code ?? "")
          ? posPaymentErrorMessage(code, language)
          : posSaveFailureMessage(error, sent, language);
        setPaymentProblem({ status: "danger", text: failure }); // fixed words only; the dialog and cart stay available
      }
    });
  }

  const totals = posTotalsView(cart);
  const ready = posCartReady(cart);
  const more = found.name === "ready" ? posMoreResultsText(found.page.items.length, found.page.total, language) : "";
  const paymentSummary = saved === null ? null : posPaymentSummary(saved.payment, language);

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.note}</CardText>

      {gate.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {gate.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.searchFailed }} />
          <Button label={words.retry} onPress={() => { setGate({ name: "loading" }); setAttempt((n) => n + 1); }} variant="secondary" fullWidth />
        </>
      ) : null}
      {gate.name === "ready" && gate.access === "none" ? <NoticeCard notice={{ status: "warning", text: words.noSalePermission }} /> : null}
      {gate.name === "ready" && gate.access === "no_products" ? <NoticeCard notice={{ status: "warning", text: words.noProductsPermission }} /> : null}

      {saved !== null ? (
        <View style={{ gap: layout.itemGap }}>
          <NoticeCard notice={{ status: "success", text: saveWords.saved }} />
          {posSavedRows(saved, language).map((row) => <CardText key={row.label} role="label">{`${row.label}: ${row.value}`}</CardText>)}
          {paymentSummary === null ? null : (
            <Card variant="muted" elevation="none">
              <CardText role="label">{paymentSummary.statusLabel}</CardText>
              {paymentSummary.rows.map((row) => <CardText key={row.key} role="bodySmall">{`${row.label}: ${row.value}`}</CardText>)}
            </Card>
          )}
          <Button label={saveWords.newSale} variant="secondary" onPress={() => setSaved(null)} fullWidth />
        </View>
      ) : null}

      {canSearch ? (
        <View style={{ gap: layout.itemGap }}>
          <TextField label={searchWords.search} value={text} kind="search" hint={searchWords.placeholder} disabled={busy} returnKeyType="search"
            onChangeText={(next) => { setText(next); setMessage(null); setChoices(null); }} onSubmitEditing={() => { void submit(); }} />
          <NoticeCard notice={message} />
          {choices !== null ? (
            <View style={{ gap: layout.itemGap }}>
              <CardText role="label">{`${choices.productName} — ${searchWords.chooseUnit}`}</CardText>
              {choices.items.map((choice) => (
                <Button key={choice.unitId ?? "base"} label={choice.selectable ? `${choice.label} — ${choice.priceText}` : `${choice.label} — ${words.noPrice}`}
                  variant="secondary" disabled={!choice.selectable || busy} onPress={() => { if (choice.pick !== null) addPick(choice.pick); }} fullWidth />
              ))}
              <Button label={words.cancel} variant="ghost" onPress={() => setChoices(null)} fullWidth />
            </View>
          ) : null}
          {found.name === "searching" ? <CardText role="bodySmall">{words.searching}</CardText> : null}
          {found.name === "failed" ? (
            <>
              <NoticeCard notice={{ status: "danger", text: words.searchFailed }} />
              <Button label={words.retry} onPress={() => setAttempt((n) => n + 1)} variant="secondary" fullWidth />
            </>
          ) : null}
          {found.name === "forbidden" ? <NoticeCard notice={{ status: "warning", text: words.searchForbidden }} /> : null}
          {found.name === "ready" && rows.length === 0 ? <CardText role="bodySmall">{searchWords.noResults}</CardText> : null}
          {rows.map((row) => (
            <Card key={row.productId} variant="muted" elevation="none" {...(row.selectable ? { onPress: () => { void chooseProduct(row); }, accessibilityLabel: row.title } : {})}>
              <CardText role="label">{row.title}</CardText>
              {row.subtitle === "" ? null : <CardText role="bodySmall">{row.subtitle}</CardText>}
              <CardText role="bodySmall">{`${cartWords.unit}: ${row.baseUnit}`}</CardText>
              {row.note === "" ? null : <CardText role="bodySmall">{row.note}</CardText>}
            </Card>
          ))}
          {more === "" ? null : <CardText role="bodySmall">{more}</CardText>}
        </View>
      ) : null}

      {gate.name === "ready" && gate.access !== "none" ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="label">{cartWords.title}</CardText>
          {cart.length === 0 ? <CardText role="bodySmall">{cartWords.empty}</CardText> : null}
          {cart.map((line) => (
            <CartLine key={line.key} line={line} onQuantity={changeQuantity} onRemove={removeLine} />
          ))}
          {cart.length === 0 ? null : (
            <>
              <Card variant="muted" elevation="none">
                <CardText role="label">{`${cartWords.lines}: ${totals.lines}`}</CardText>
                <CardText role="label">{`${cartWords.subtotal}: ${totals.subtotalText}`}</CardText>
              </Card>
              {totals.tooBig ? <NoticeCard notice={{ status: "warning", text: words.totalTooBig }} /> : null}
              <NoticeCard notice={saveProblem} />
              <Button label={saveWords.save} onPress={openPaymentDialog} loading={busy} disabled={!ready || totals.tooBig} fullWidth />
              {confirmingClear ? (
                <>
                  <Button label={words.confirmClear} variant="danger" onPress={clearCart} fullWidth />
                  <Button label={words.cancel} variant="ghost" onPress={() => setConfirmingClear(false)} fullWidth />
                </>
              ) : (
                <Button label={cartWords.clear} variant="secondary" onPress={() => setConfirmingClear(true)} fullWidth />
              )}
            </>
          )}
        </View>
      ) : null}

      <PosPaymentDialog
        visible={paymentVisible}
        language={language}
        totalText={totals.subtotalText}
        drafts={paymentDrafts}
        busy={busy}
        error={paymentProblem}
        invalidAmountLine={invalidPaymentLine}
        invalidAmountMessage={invalidPaymentLine === undefined ? undefined : paymentProblem?.text}
        customers={customerState.name === "ready" ? customerState.items : []}
        customersLoading={customerState.name === "loading"}
        customersFailed={customerState.name === "failed"}
        customerQuery={customerQuery}
        selectedCustomer={selectedCustomer}
        onCustomerQueryChange={setCustomerQuery}
        onSelectCustomer={setSelectedCustomer}
        onAccount={useAccountPayment}
        onChange={changePaymentDraft}
        onAdd={addPaymentDraft}
        onRemove={removePaymentDraft}
        onConfirm={() => { void confirmPayment(); }}
        onCancel={() => { if (!busy) { setPaymentVisible(false); setPaymentProblem(null); setInvalidPaymentLine(undefined); } }}
      />
    </Card>
  );
}

interface CartLineProps {
  readonly line: PosCartLine;
  readonly onQuantity: (key: string, typed: string) => PosCartResult;
  readonly onRemove: (key: string) => void;
}

/** One line of the cart. The quantity is a field: a value that is not a whole number from 1 up is NOT used (the line keeps its last good quantity) and says why. */
function CartLine({ line, onQuantity, onRemove }: CartLineProps) {
  const { language } = useLanguage();
  const cartWords = posCartWords(language);
  const view = posLineView(line);
  const [typed, setTyped] = useState(view.quantityText);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  // the same product added again (or any change from outside) changes the quantity: the field shows it
  useEffect(() => {
    if (posQuantityFromText(typed) !== line.quantity) { setTyped(String(line.quantity)); setProblem(undefined); }
  }, [line.quantity]);

  function change(next: string): void {
    setTyped(next);
    const quantity = posQuantityFromText(next);
    if (quantity === null) { setProblem(cartWords.errors.quantity_invalid); return; }
    const result = onQuantity(line.key, String(quantity));
    setProblem(result.ok ? undefined : posCartMessage(result.code, language));
  }

  return (
    <Card variant="muted" elevation="none">
      <CardText role="label">{view.title}</CardText>
      <CardText role="bodySmall">{`${cartWords.unit}: ${view.unitName} · ${cartWords.price}: ${view.priceText}`}</CardText>
      <TextField label={cartWords.quantity} value={typed} kind="integer" error={problem} onChangeText={change} />
      {view.totalText === "" ? null : <CardText role="bodySmall">{`${cartWords.lineTotal}: ${view.totalText}`}</CardText>}
      <Button label={cartWords.remove} variant="secondary" onPress={() => onRemove(line.key)} fullWidth />
    </Card>
  );
}
