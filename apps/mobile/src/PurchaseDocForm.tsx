// Task 4.16.5.4. The form of a purchase request or a purchase order: a new draft, or the edit of one that is still a draft.
// The text is turned into values in @sis/ui (parsePurchaseDocForm); the core checks every rule and the permissions again and saves the document
// and its audit event in ONE transaction. Nothing here touches stock. An edit quotes the version it opened, so a stale copy is refused (`conflict`).
// The form needs `purchases.create` and `products.view` (to choose lines and show their names); without them it says so and shows no field.
// Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  createPurchaseOrder, createPurchaseRequest, getPurchaseOrderView, getPurchaseRequestView, updatePurchaseOrder, updatePurchaseRequest,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  EMPTY_PURCHASE_FORM, errorCodeOf, layout, parsePurchaseDocForm, purchaseDocActions, purchaseDocFormWords, purchaseFormErrorField, purchaseFormFrom,
  purchaseFormTitle, purchaseOrderWords, type PurchaseDocKind, type PurchaseFormField, type PurchaseFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { PurchaseDocLines, type LineProblem } from "./PurchaseDocLines";
import { PurchaseSupplierPicker } from "./PurchaseSupplierPicker";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

export interface PurchaseDocFormProps {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  /** null: a new document. */
  readonly editId: string | null;
  /** The document was saved (or an edit changed nothing): the screen opens it. */
  readonly onSaved: (id: string, changed: boolean) => void;
  readonly onCancel: () => void;
}

type Load =
  | { readonly name: "loading" }
  | { readonly name: "blocked"; readonly text: string }
  | { readonly name: "ready"; readonly initial: PurchaseFormValues; readonly version: number | null };

export function PurchaseDocForm({ storage, kind, editId, onSaved, onCancel }: PurchaseDocFormProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    const show = (next: Load) => { if (active) setLoad(next); };
    (async () => {
      try {
        show({ name: "loading" });
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "blocked", text: words.errors["forbidden"] ?? words.failed });
        const { pharmacyId, userId } = check.session;
        const granted = await storage.permissionsOf(pharmacyId, userId);
        if (!granted.has("purchases.create")) return show({ name: "blocked", text: form.needCreate });
        if (!granted.has("products.view")) return show({ name: "blocked", text: form.needProducts });
        if (editId === null) return show({ name: "ready", initial: EMPTY_PURCHASE_FORM, version: null });
        const read = kind === "request" ? getPurchaseRequestView : getPurchaseOrderView;
        const view = await read(storage, { pharmacyId, userId }, editId);
        const status = String(view.header["status"]);
        if (!purchaseDocActions(kind, status, granted).edit) return show({ name: "blocked", text: words.errors["not_draft"] ?? words.failed });
        show({ name: "ready", initial: purchaseFormFrom(kind, view), version: Number(view.header["row_version"]) });
      } catch (error) {
        const code = errorCodeOf(error);
        show({ name: "blocked", text: (code === undefined ? undefined : words.errors[code]) ?? form.loadFailed }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, kind, editId, attempt, words, form]);

  const title = purchaseFormTitle(kind, editId !== null, language);
  if (load.name !== "ready") {
    return (
      <Card>
        <CardText role="label">{title}</CardText>
        {load.name === "loading" ? <CardText role="bodySmall">{form.formLoading}</CardText> : null}
        {load.name === "blocked" ? (
          <>
            <NoticeCard notice={{ status: "danger", text: load.text }} />
            <Button label={words.retry} variant="secondary" onPress={() => setAttempt((n) => n + 1)} fullWidth />
          </>
        ) : null}
        <Button label={form.back} variant="secondary" onPress={onCancel} fullWidth />
      </Card>
    );
  }
  return <FormBody storage={storage} kind={kind} editId={editId} initial={load.initial} version={load.version} onSaved={onSaved} onCancel={onCancel} />;
}

interface Problem {
  readonly code: string;
  readonly field?: PurchaseFormField | undefined;
  readonly line?: number | undefined;
}

function FormBody({ storage, kind, editId, initial, version, onSaved, onCancel }: {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly editId: string | null;
  readonly initial: PurchaseFormValues;
  readonly version: number | null;
  readonly onSaved: (id: string, changed: boolean) => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [values, setValues] = useState<PurchaseFormValues>(initial);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [pickingSupplier, setPickingSupplier] = useState(false);
  const isOrder = kind === "order";
  const editing = editId !== null;
  const change = (patch: Partial<PurchaseFormValues>) => setValues((v) => ({ ...v, ...patch }));
  const message = problem === null ? undefined : (words.errors[problem.code] ?? words.errors["failed"]);
  const field = problem === null ? undefined : (problem.field ?? (problem.line === undefined ? purchaseFormErrorField(problem.code) : undefined));
  const shown = (name: PurchaseFormField): string | undefined => (field === name ? message : undefined);
  const lineProblem: LineProblem | null = problem !== null && problem.line !== undefined ? { line: problem.line, code: problem.code } : null;
  const wholeForm = problem !== null && message !== undefined && field === undefined && problem.line === undefined;

  async function submit(): Promise<void> {
    if (busy) return;
    const parsed = parsePurchaseDocForm(kind, values, editing ? "edit" : "create");
    if (!parsed.ok) { setProblem({ code: parsed.code, field: parsed.field, line: parsed.line }); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem({ code: "forbidden" }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      if (editId === null) {
        const made = await (kind === "request" ? createPurchaseRequest : createPurchaseOrder)(storage, scope, parsed.value);
        onSaved(made.id, true);
      } else {
        const result = await (kind === "request" ? updatePurchaseRequest : updatePurchaseOrder)(storage, scope, editId, {
          ...parsed.value, ...(version === null ? {} : { expectedVersion: version }),
        });
        onSaved(editId, result.changed);
      }
    } catch (error) {
      setProblem({ code: errorCodeOf(error) ?? "failed" }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardText role="label">{purchaseFormTitle(kind, editing, language)}</CardText>
      <CardText role="bodySmall">{form.formNote}</CardText>
      <View style={{ gap: layout.itemGap }}>
        {!editing ? (
          <TextField label={form.numberField} value={values.number} contentLanguage="en" disabled={busy} hint={words.numberHint} error={shown("number")}
            onChangeText={(number) => change({ number })} />
        ) : null}
        <TextField label={words.businessDate} value={values.businessDate} contentLanguage="en" disabled={busy}
          hint={editing ? form.dateHintEdit : form.dateHint} error={shown("businessDate")} onChangeText={(businessDate) => change({ businessDate })} />
        <CardText role="label">{isOrder ? words.supplier : words.supplierOptional}</CardText>
        <CardText role="bodySmall">{values.supplierId === null ? words.noSupplier : (values.supplierName ?? "")}</CardText>
        {shown("supplier") !== undefined ? <NoticeCard notice={{ status: "danger", text: shown("supplier") ?? "" }} /> : null}
        {pickingSupplier ? (
          <PurchaseSupplierPicker storage={storage} busy={busy} onClose={() => setPickingSupplier(false)}
            onPick={(supplier) => { change({ supplierId: supplier.id, supplierName: supplier.name }); setPickingSupplier(false); }} />
        ) : (
          <View style={{ gap: layout.itemGap }}>
            <Button label={values.supplierId === null ? form.pickSupplier : form.changeSupplier} variant="secondary" disabled={busy}
              onPress={() => setPickingSupplier(true)} fullWidth />
            {!isOrder && values.supplierId !== null ? (
              <Button label={form.clearSupplier} variant="ghost" disabled={busy} onPress={() => change({ supplierId: null, supplierName: null })} fullWidth />
            ) : null}
          </View>
        )}
        {isOrder ? (
          <>
            <TextField label={words.expectedDate} value={values.expectedDate} contentLanguage="en" disabled={busy} hint={form.expectedDateHint}
              error={shown("expectedDate")} onChangeText={(expectedDate) => change({ expectedDate })} />
            <TextField label={words.invoiceDiscount} value={values.invoiceDiscount} kind="integer" disabled={busy} hint={form.invoiceDiscountHint}
              error={shown("invoiceDiscount")} onChangeText={(invoiceDiscount) => change({ invoiceDiscount })} />
          </>
        ) : null}
        <TextField label={words.documentNote} value={values.note} kind="multiline" disabled={busy} error={shown("note")} onChangeText={(note) => change({ note })} />
      </View>
      <PurchaseDocLines storage={storage} kind={kind} lines={values.lines} problem={lineProblem} busy={busy} onChange={(lines) => change({ lines })} />
      {field === "lines" && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {wholeForm && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={editing ? form.saveChanges : words.save} onPress={() => { void submit(); }} loading={busy} fullWidth />
      <Button label={form.cancelForm} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </Card>
  );
}
