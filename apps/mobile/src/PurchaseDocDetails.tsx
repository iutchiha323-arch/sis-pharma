// Task 4.16.5.3. One purchase request or order: its fields and lines, and the two steps a document can take here:
// approve, and cancel with a written reason. Both ask for a confirmation first. Nothing here touches stock.
// The core and the storage layer check the permissions again; the buttons only follow the same rules (purchaseDocActions).
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import {
  approvePurchaseOrder, approvePurchaseRequest, cancelPurchaseOrder, cancelPurchaseRequest, getPurchaseOrderView, getPurchaseRequestView,
  type PurchaseDocView, type PurchaseDocViewLine,
} from "@sis/core";
import type { Storage } from "@sis/db";
import { HIDDEN_CELL, errorCodeOf, layout, purchaseDocActions, purchaseDocStatusLabel, purchaseOrderWords, type ColumnDef, type PurchaseDocKind } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code: string | undefined }
  | { readonly name: "ready"; readonly view: PurchaseDocView; readonly granted: ReadonlySet<string> };

export interface PurchaseDocDetailsProps {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly id: string;
  readonly onBack: () => void;
  /** Opens the form for this document (task 4.16.5.4); the button shows only for a draft the person may edit. */
  readonly onEdit?: (() => void) | undefined;
  /** Opens the conversion of an approved request into an order (task 4.16.5.5); the button shows only for a request the person may convert. */
  readonly onConvert?: (() => void) | undefined;
  /** A message shown at first, for example after the form saved (task 4.16.5.4). */
  readonly initialNotice?: "saved" | "unchanged" | "converted" | undefined;
}

export function PurchaseDocDetails({ storage, kind, id, onBack, onEdit, onConvert, initialNotice }: PurchaseDocDetailsProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const [state, setState] = useState<State>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [step, setStep] = useState<"approve" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<"approved" | "cancelled" | "saved" | "unchanged" | "converted" | null>(initialNotice ?? null);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const show = (next: State) => { if (active) setState(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "failed", code: "forbidden" });
        const { pharmacyId, userId } = check.session;
        const granted = await storage.permissionsOf(pharmacyId, userId);
        const read = kind === "request" ? getPurchaseRequestView : getPurchaseOrderView;
        show({ name: "ready", view: await read(storage, { pharmacyId, userId }, id), granted });
      } catch (error) {
        show({ name: "failed", code: errorCodeOf(error) }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, kind, id, attempt]);

  async function act(which: "approve" | "cancel"): Promise<void> {
    if (busy || state.name !== "ready") return;
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const version = Number(state.view.header["row_version"]);
      if (which === "approve") await (kind === "request" ? approvePurchaseRequest : approvePurchaseOrder)(storage, scope, id, version);
      else await (kind === "request" ? cancelPurchaseRequest : cancelPurchaseOrder)(storage, scope, id, reason, version);
      setStep(null);
      setReason("");
      setNotice(which === "approve" ? "approved" : "cancelled");
      reload();
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed");
    } finally {
      setBusy(false);
    }
  }

  const title = kind === "request" ? words.requestTitle : words.orderTitle;
  if (state.name !== "ready") {
    return (
      <Card>
        <CardText role="label">{title}</CardText>
        {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
        {state.name === "failed" ? (
          <>
            <NoticeCard notice={{ status: "danger", text: (state.code === undefined ? undefined : words.errors[state.code]) ?? words.failed }} />
            <Button label={words.retry} onPress={reload} variant="secondary" fullWidth />
          </>
        ) : null}
        <Button label={words.back} onPress={onBack} variant="secondary" fullWidth />
      </Card>
    );
  }

  const { view, granted } = state;
  const head = view.header;
  const status = String(head["status"]);
  const actions = purchaseDocActions(kind, status, granted);
  const isOrder = kind === "order";
  const text = (key: string): string => (head[key] === null || head[key] === undefined ? "" : String(head[key]));
  const fields: readonly { readonly label: string; readonly value: string }[] = [
    { label: words.number, value: text(kind === "request" ? "request_no" : "order_no") },
    { label: words.businessDate, value: text("business_date") },
    { label: words.status, value: purchaseDocStatusLabel(status, language) },
    { label: words.supplier, value: view.supplierName ?? words.noSupplier },
    ...(isOrder && text("expected_date") !== "" ? [{ label: words.expectedDate, value: text("expected_date") }] : []),
    ...(text("note") !== "" ? [{ label: words.documentNote, value: text("note") }] : []),
    ...(status === "cancelled" && text("cancel_reason") !== "" ? [{ label: words.cancelReasonLabel, value: text("cancel_reason") }] : []),
    ...(isOrder ? [
      { label: words.subtotal, value: text("subtotal") }, { label: words.discount, value: text("discount") },
      { label: words.tax, value: text("tax") }, { label: words.total, value: text("total") },
    ] : []),
  ];
  const num = (l: PurchaseDocViewLine, key: string) => l.row[key];
  const orderColumns: readonly ColumnDef<PurchaseDocViewLine>[] = [
    { id: "price", header: words.colUnitPrice, kind: "number", value: (l) => num(l, "unit_price") },
    { id: "discount", header: words.colDiscount, kind: "number", value: (l) => num(l, "discount") },
    { id: "tax", header: words.colTax, kind: "number", value: (l) => num(l, "tax") },
    { id: "lineTotal", header: words.colLineTotal, kind: "number", value: (l) => num(l, "line_total") },
  ];
  const requestColumns: readonly ColumnDef<PurchaseDocViewLine>[] = [
    { id: "note", header: words.lineNote, kind: "text", value: (l) => num(l, "note") },
  ];
  const columns: readonly ColumnDef<PurchaseDocViewLine>[] = [
    { id: "product", header: words.colProduct, kind: "text", value: (l) => (l.productName === null ? HIDDEN_CELL : l.productName), primary: true, weight: 2 },
    { id: "unit", header: words.colUnit, kind: "text", value: (l) => (view.namesHidden ? HIDDEN_CELL : (l.unitName ?? words.baseUnit)) },
    { id: "count", header: words.colUnitQuantity, kind: "number", value: (l) => num(l, "unit_quantity") },
    ...(isOrder ? orderColumns : requestColumns),
  ];
  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);

  return (
    <Card>
      <CardText role="label">{title}</CardText>
      {notice !== null ? <NoticeCard notice={{ status: "success", text: words[notice] }} /> : null}
      <View style={{ gap: layout.itemGap }}>
        {fields.map((f) => <CardText key={f.label}>{`${f.label}: ${f.value}`}</CardText>)}
      </View>
      <CardText role="label">{words.linesTitle}</CardText>
      {view.lines.length > 0 ? <DataList embedded columns={columns} rows={view.lines} keyOf={(l) => String(l.row["id"])} /> : null}
      {message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {step === "approve" ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{words.confirmApprove}</CardText>
          <Button label={words.confirm} onPress={() => { void act("approve"); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => { setStep(null); setProblem(null); }} fullWidth />
        </View>
      ) : null}
      {step === "cancel" ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{words.confirmCancel}</CardText>
          <TextField label={words.cancelReasonLabel} hint={words.cancelReasonHint} value={reason} onChangeText={setReason} disabled={busy} kind="multiline" />
          <Button label={words.cancel} onPress={() => { void act("cancel"); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => { setStep(null); setProblem(null); }} fullWidth />
        </View>
      ) : null}
      {step === null ? (
        <View style={{ gap: layout.itemGap }}>
          {actions.edit && onEdit !== undefined ? <Button label={words.edit} variant="secondary" onPress={onEdit} fullWidth /> : null}
          {actions.convert && onConvert !== undefined ? <Button label={words.convert} onPress={onConvert} fullWidth /> : null}
          {actions.approve ? <Button label={words.approve} onPress={() => { setProblem(null); setNotice(null); setStep("approve"); }} fullWidth /> : null}
          {actions.cancel ? <Button label={words.cancel} variant="secondary" onPress={() => { setProblem(null); setNotice(null); setStep("cancel"); }} fullWidth /> : null}
          <Button label={words.back} variant="secondary" onPress={onBack} fullWidth />
        </View>
      ) : null}
    </Card>
  );
}
