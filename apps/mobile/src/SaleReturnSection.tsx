// Task 4.25 — return form inside the selected sale invoice.
// The core is the only authority for quantities, refund amounts, permissions and stock movements.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { createSaleReturn, listSaleReturnAvailability, type SaleDetailLine, type SaleReturnAvailability, type SaleReturnResult } from "@sis/core";
import type { Storage } from "@sis/db";
import { formatCashAmount, saleReturnErrorMessage, saleReturnWords, space } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type LoadState =
  | { readonly name: "hidden" }
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code?: string }
  | { readonly name: "ready"; readonly availability: SaleReturnAvailability };

export function SaleReturnSection({
  storage, saleId, saleLines, onCompleted,
}: {
  readonly storage: Storage;
  readonly saleId: string;
  readonly saleLines: readonly SaleDetailLine[];
  readonly onCompleted: () => void;
}) {
  const { language } = useLanguage();
  const words = saleReturnWords(language);
  const [loadState, setLoadState] = useState<LoadState>({ name: "loading" });
  const [refreshKey, setRefreshKey] = useState(0);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<SaleReturnResult | null>(null);

  useEffect(() => {
    let active = true;
    setLoadState({ name: "loading" });
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const granted = await storage.permissionsOf(scope.pharmacyId, scope.userId);
        if (!granted.has("sales.return")) {
          if (active) setLoadState({ name: "hidden" });
          return;
        }
        const availability = await listSaleReturnAvailability(storage, scope, saleId);
        if (active) setLoadState({ name: "ready", availability });
      } catch (error) {
        if (!active) return;
        const code = (error as { code?: unknown } | null)?.code;
        setLoadState({ name: "failed", ...(typeof code === "string" ? { code } : {}) });
      }
    })();
    return () => { active = false; };
  }, [storage, saleId, refreshKey]);

  if (loadState.name === "hidden") return null;
  if (loadState.name === "loading") {
    return <Card><CardText role="bodySmall">{words.title}: …</CardText></Card>;
  }
  if (loadState.name === "failed") {
    return <Card>
      <CardText role="label">{words.title}</CardText>
      <NoticeCard notice={{ status: "danger", text: saleReturnErrorMessage(loadState.code, language) }} />
      <Button label={words.refresh} variant="secondary" onPress={() => setRefreshKey((value) => value + 1)} fullWidth />
    </Card>;
  }

  const availability = loadState.availability;
  const lineById = new Map(saleLines.map((line) => [line.id, line]));
  const hasAvailable = availability.items.some((item) => item.availableQuantity > 0);
  const methodNames = words.methods;

  const submit = () => {
    const lines: { saleItemId: string; quantity: number }[] = [];
    let invalidQuantity = false;
    for (const item of availability.items) {
      const raw = quantities[item.saleItemId] ?? "";
      if (raw.trim() === "") continue;
      const quantity = Number(raw);
      if (!Number.isSafeInteger(quantity) || quantity < 1) {
        invalidQuantity = true;
        continue;
      }
      lines.push({ saleItemId: item.saleItemId, quantity });
    }
    if (invalidQuantity) {
      setFailure(words.quantityInvalid);
      return;
    }
    if (lines.length === 0) {
      setFailure(words.noQuantity);
      return;
    }
    setBusy(true);
    setFailure(null);
    setSaved(null);
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
        const result = await createSaleReturn(storage, {
          pharmacyId: check.session.pharmacyId, userId: check.session.userId,
        }, { saleId, lines, reason });
        setSaved(result);
        setQuantities({});
        setReason("");
        setRefreshKey((value) => value + 1);
        onCompleted();
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        setFailure(saleReturnErrorMessage(typeof code === "string" ? code : undefined, language));
        setRefreshKey((value) => value + 1);
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.description}</CardText>
      <CardText role="bodySmall">{words.refundableAvailable}: {formatCashAmount(availability.refundableAmount)}</CardText>
      {availability.items.length === 0 || !hasAvailable ? <CardText role="bodySmall">{words.noItems}</CardText> : null}
      {availability.items.map((item) => {
        const line = lineById.get(item.saleItemId);
        const label = line?.productName ?? item.productId;
        const unit = line?.unitName ? ` · ${line.unitName}` : "";
        return (
          <View key={item.saleItemId} style={{ gap: space[2] }}>
            <CardText role="label">{label}{unit}</CardText>
            <CardText role="bodySmall">{words.sold}: {item.soldQuantity} · {words.returned}: {item.returnedQuantity} · {words.available}: {item.availableQuantity}</CardText>
            {item.availableQuantity > 0 ? (
              <TextField
                label={words.returnQuantity}
                value={quantities[item.saleItemId] ?? ""}
                onChangeText={(value) => setQuantities((previous) => ({ ...previous, [item.saleItemId]: value }))}
                kind="integer"
                maxLength={10}
                hint={`${words.available}: ${item.availableQuantity}`}
              />
            ) : null}
          </View>
        );
      })}
      {hasAvailable ? (
        <>
          <TextField label={words.reason} value={reason} onChangeText={setReason} maxLength={200} hint={words.reasonHint} />
          <CardText role="bodySmall">{words.cashNote}</CardText>
          <Button label={words.submit} onPress={submit} loading={busy} disabled={busy || reason.trim() === ""} fullWidth />
        </>
      ) : null}
      {failure !== null ? <NoticeCard notice={{ status: "danger", text: failure }} /> : null}
      {saved !== null ? (
        <View style={{ gap: space[2] }}>
          <NoticeCard notice={{ status: "success", text: words.success }} />
          <CardText role="label">{words.refundSummary}</CardText>
          <CardText role="bodySmall">{words.total}: {formatCashAmount(saved.total)}</CardText>
          {saved.debtReduced > 0 ? <CardText role="bodySmall">{words.debtReduced}: {formatCashAmount(saved.debtReduced)}</CardText> : null}
          {saved.refunds.map((refund) => (
            <CardText key={refund.method} role="bodySmall">{methodNames[refund.method]}: {formatCashAmount(refund.amount)}</CardText>
          ))}
        </View>
      ) : null}
    </Card>
  );
}
