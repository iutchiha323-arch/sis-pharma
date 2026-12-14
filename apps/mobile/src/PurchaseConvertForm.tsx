// Task 4.16.5.5. Converting an APPROVED purchase request into a draft purchase order: the person writes a price for EVERY line of the request
// (and may change the supplier, the date, the expected date and the discount on the whole document), confirms, and the core creates the order,
// closes the request and writes both audit events in ONE transaction. Nothing here touches stock.
// The text is turned into values in @sis/ui (parseConvertForm); the core checks every rule and the permissions again.
// The form needs `purchases.create` and `products.view` (to show the names of the lines). Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { convertRequestToOrder, getPurchaseRequestView } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  convertErrorField, convertFormFrom, errorCodeOf, layout, parseConvertForm, patchConvertLine, purchaseConvertWords, purchaseDocFormWords,
  purchaseLineErrorField, purchaseLineHeading, purchaseOrderWords, type ConvertFormField, type ConvertFormLine, type ConvertFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { PurchaseSupplierPicker } from "./PurchaseSupplierPicker";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

export interface PurchaseConvertFormProps {
  readonly storage: Storage;
  /** The id of the approved request. */
  readonly requestId: string;
  /** The order was created: the screen opens it. */
  readonly onConverted: (orderId: string) => void;
  readonly onCancel: () => void;
}

type Load =
  | { readonly name: "loading" }
  | { readonly name: "blocked"; readonly text: string }
  | { readonly name: "ready"; readonly initial: ConvertFormValues; readonly version: number };

export function PurchaseConvertForm({ storage, requestId, onConverted, onCancel }: PurchaseConvertFormProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const convert = purchaseConvertWords(language);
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
        if (!granted.has("purchases.create") || !granted.has("products.view")) return show({ name: "blocked", text: convert.needPermission });
        const view = await getPurchaseRequestView(storage, { pharmacyId, userId }, requestId);
        if (String(view.header["status"]) !== "approved") return show({ name: "blocked", text: words.errors["not_approved"] ?? words.failed });
        show({ name: "ready", initial: convertFormFrom(view), version: Number(view.header["row_version"]) });
      } catch (error) {
        const code = errorCodeOf(error);
        show({ name: "blocked", text: (code === undefined ? undefined : words.errors[code]) ?? convert.loadFailed }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, requestId, attempt, words, convert]);

  if (load.name !== "ready") {
    return (
      <Card>
        <CardText role="label">{convert.title}</CardText>
        {load.name === "loading" ? <CardText role="bodySmall">{convert.loading}</CardText> : null}
        {load.name === "blocked" ? (
          <>
            <NoticeCard notice={{ status: "danger", text: load.text }} />
            <Button label={words.retry} variant="secondary" onPress={() => setAttempt((n) => n + 1)} fullWidth />
          </>
        ) : null}
        <Button label={convert.cancel} variant="secondary" onPress={onCancel} fullWidth />
      </Card>
    );
  }
  return <FormBody storage={storage} requestId={requestId} initial={load.initial} version={load.version} onConverted={onConverted} onCancel={onCancel} />;
}

interface Problem {
  readonly code: string;
  readonly field?: ConvertFormField | undefined;
  readonly line?: number | undefined;
}

function FormBody({ storage, requestId, initial, version, onConverted, onCancel }: {
  readonly storage: Storage;
  readonly requestId: string;
  readonly initial: ConvertFormValues;
  readonly version: number;
  readonly onConverted: (orderId: string) => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const convert = purchaseConvertWords(language);
  const [values, setValues] = useState<ConvertFormValues>(initial);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickingSupplier, setPickingSupplier] = useState(false);
  const change = (patch: Partial<ConvertFormValues>) => { setConfirming(false); setValues((v) => ({ ...v, ...patch })); };
  const message = problem === null ? undefined : (words.lineErrors[problem.code] ?? words.errors[problem.code] ?? words.errors["failed"]);
  const field = problem === null ? undefined : (problem.field ?? (problem.line === undefined ? convertErrorField(problem.code) : undefined));
  const shown = (name: ConvertFormField): string | undefined => (field === name ? message : undefined);
  const wholeForm = problem !== null && message !== undefined && field === undefined && problem.line === undefined;

  function ask(): void {
    if (busy) return;
    const parsed = parseConvertForm(values);
    if (!parsed.ok) { setConfirming(false); setProblem({ code: parsed.code, field: parsed.field, line: parsed.line }); return; }
    setProblem(null);
    setConfirming(true);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const parsed = parseConvertForm(values);
    if (!parsed.ok) { setConfirming(false); setProblem({ code: parsed.code, field: parsed.field, line: parsed.line }); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setConfirming(false); setProblem({ code: "forbidden" }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const made = await convertRequestToOrder(storage, scope, requestId, { ...parsed.value, expectedVersion: version });
      onConverted(made.id);
    } catch (error) {
      setConfirming(false);
      setProblem({ code: errorCodeOf(error) ?? "failed" }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardText role="label">{convert.title}</CardText>
      <CardText role="bodySmall">{convert.note}</CardText>
      <CardText role="bodySmall">{words.convertPricesHint}</CardText>
      <View style={{ gap: layout.itemGap }}>
        <TextField label={words.businessDate} value={values.businessDate} contentLanguage="en" disabled={busy} hint={convert.orderDateHint}
          error={shown("businessDate")} onChangeText={(businessDate) => change({ businessDate })} />
        <CardText role="label">{words.supplier}</CardText>
        <CardText role="bodySmall">{values.supplierId === null ? words.noSupplier : (values.supplierName ?? "")}</CardText>
        {shown("supplier") !== undefined ? <NoticeCard notice={{ status: "danger", text: shown("supplier") ?? "" }} /> : null}
        {pickingSupplier ? (
          <PurchaseSupplierPicker storage={storage} busy={busy} onClose={() => setPickingSupplier(false)}
            onPick={(supplier) => { change({ supplierId: supplier.id, supplierName: supplier.name }); setPickingSupplier(false); }} />
        ) : (
          <Button label={values.supplierId === null ? form.pickSupplier : form.changeSupplier} variant="secondary" disabled={busy}
            onPress={() => setPickingSupplier(true)} fullWidth />
        )}
        <TextField label={words.expectedDate} value={values.expectedDate} contentLanguage="en" disabled={busy} hint={form.expectedDateHint}
          error={shown("expectedDate")} onChangeText={(expectedDate) => change({ expectedDate })} />
        <TextField label={words.invoiceDiscount} value={values.invoiceDiscount} kind="integer" disabled={busy} hint={form.invoiceDiscountHint}
          error={shown("invoiceDiscount")} onChangeText={(invoiceDiscount) => change({ invoiceDiscount })} />
      </View>
      <CardText role="label">{convert.pricesTitle}</CardText>
      {values.lines.map((line, index) => (
        <PriceLine key={line.requestItemId} line={line} number={index + 1} busy={busy}
          problemCode={problem !== null && problem.line === index ? problem.code : null}
          onPatch={(patch) => change({ lines: patchConvertLine(values.lines, line.requestItemId, patch) })} />
      ))}
      {field === "lines" && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {wholeForm && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {confirming ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{convert.confirmText}</CardText>
          <Button label={words.confirm} onPress={() => { void submit(); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => setConfirming(false)} fullWidth />
        </View>
      ) : (
        <Button label={convert.submit} onPress={ask} disabled={busy} fullWidth />
      )}
      <Button label={convert.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </Card>
  );
}

function PriceLine({ line, number, busy, problemCode, onPatch }: {
  readonly line: ConvertFormLine;
  readonly number: number;
  readonly busy: boolean;
  readonly problemCode: string | null;
  readonly onPatch: (patch: Partial<Pick<ConvertFormLine, "unitPrice" | "discount" | "tax">>) => void;
}) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const convert = purchaseConvertWords(language);
  const unit = line.unitName ?? line.baseUnit;
  const field = problemCode === null ? undefined : purchaseLineErrorField(problemCode);
  const message = problemCode === null ? undefined : (words.lineErrors[problemCode] ?? words.errors[problemCode] ?? words.errors["failed"]);
  const shown = (key: "unitPrice" | "discount" | "tax"): string | undefined => (field === key ? message : undefined);

  return (
    <Card elevation="none">
      <CardText role="label">{`${purchaseLineHeading(number, language)}: ${line.productName}`}</CardText>
      <CardText role="bodySmall" muted>{`${convert.countLine}: ${line.unitQuantity} · ${unit}`}</CardText>
      <TextField label={words.colUnitPrice} value={line.unitPrice} kind="integer" disabled={busy} hint={convert.priceHint} error={shown("unitPrice")}
        onChangeText={(unitPrice) => onPatch({ unitPrice })} />
      <TextField label={words.colDiscount} value={line.discount} kind="integer" disabled={busy} error={shown("discount")}
        onChangeText={(discount) => onPatch({ discount })} />
      <TextField label={words.colTax} value={line.tax} kind="integer" disabled={busy} error={shown("tax")}
        onChangeText={(tax) => onPatch({ tax })} />
      {problemCode !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
    </Card>
  );
}
