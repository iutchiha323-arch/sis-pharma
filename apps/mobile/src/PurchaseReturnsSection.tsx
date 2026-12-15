// Task 4.26 — supplier purchase returns inside the products / purchasing workspace.
// The core service is the only authority for permissions, source quantities, stock-out and the return record.
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  createPurchaseReturn, listPurchaseReturnAvailability, listPurchases,
  type PurchaseReturnAvailability, type PurchaseReturnResult, type PurchaseSummary,
} from "@sis/core";
import type { Storage } from "@sis/db";
import { formatCashAmount, purchaseReturnErrorMessage, purchaseReturnWords, space } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";
type ListState =
  | { readonly name: "hidden" }
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code?: string }
  | { readonly name: "ready"; readonly items: readonly PurchaseSummary[]; readonly total: number };
type AvailabilityState =
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code?: string }
  | { readonly name: "ready"; readonly value: PurchaseReturnAvailability };
export function PurchaseReturnsSection({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = purchaseReturnWords(language);
  const [listState, setListState] = useState<ListState>({ name: "loading" });
  const [selected, setSelected] = useState<PurchaseSummary | null>(null);
  const [availability, setAvailability] = useState<AvailabilityState>({ name: "loading" });
  const [refreshKey, setRefreshKey] = useState(0);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<PurchaseReturnResult | null>(null);

  useEffect(() => {
    let active = true;
    setListState({ name: "loading" });
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const granted = await storage.permissionsOf(scope.pharmacyId, scope.userId);
        if (!granted.has("purchases.view") || !granted.has("purchases.return")) {
          if (active) setListState({ name: "hidden" });
          return;
        }
        const page = await listPurchases(storage, scope, { status: "completed", limit: 50, offset: 0 });
        if (active) setListState({ name: "ready", items: page.items, total: page.total });
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (active) setListState({ name: "failed", ...(typeof code === "string" ? { code } : {}) });
      }
    })();
    return () => { active = false; };
  }, [storage, refreshKey, language]);

  useEffect(() => {
    if (selected === null) return;
    let active = true;
    setAvailability({ name: "loading" });
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
        const value = await listPurchaseReturnAvailability(storage, {
          pharmacyId: check.session.pharmacyId, userId: check.session.userId,
        }, selected.id);
        if (active) setAvailability({ name: "ready", value });
      } catch (error) {
        const code = (error as { code?: unknown } | null)?.code;
        if (active) setAvailability({ name: "failed", ...(typeof code === "string" ? { code } : {}) });
      }
    })();
    return () => { active = false; };
  }, [storage, selected, refreshKey, language]);

  if (listState.name === "hidden") return null;
  if (listState.name === "loading") return <Card><CardText role="bodySmall">{words.title}…</CardText></Card>;
  if (listState.name === "failed") return <Card>
    <CardText role="label">{words.title}</CardText>
    <NoticeCard notice={{ status: "danger", text: purchaseReturnErrorMessage(listState.code, language) }} />
    <Button label={words.refresh} variant="secondary" onPress={() => setRefreshKey((value) => value + 1)} fullWidth />
  </Card>;

  if (selected !== null) {
    const back = () => {
      setSelected(null); setAvailability({ name: "loading" }); setQuantities({}); setReason(""); setFailure(null); setSaved(null);
      setRefreshKey((value) => value + 1);
    };
    const refresh = () => setRefreshKey((value) => value + 1);
    if (availability.name === "loading") return <Card>
      <CardText role="label">{words.title}</CardText>
      <Button label={words.back} variant="secondary" onPress={back} fullWidth />
      <CardText role="bodySmall">…</CardText>
    </Card>;
    if (availability.name === "failed") return <Card>
      <CardText role="label">{words.title}</CardText>
      <NoticeCard notice={{ status: "danger", text: purchaseReturnErrorMessage(availability.code, language) }} />
      <Button label={words.refresh} variant="secondary" onPress={refresh} fullWidth />
      <Button label={words.back} variant="ghost" onPress={back} fullWidth />
    </Card>;
    const value = availability.value;
    const hasAvailable = value.items.some((item) => item.availableQuantity > 0);
    const submit = () => {
      const lines: { purchaseItemId: string; quantity: number }[] = [];
      let invalid = false;
      for (const item of value.items) {
        const raw = quantities[item.purchaseItemId] ?? "";
        if (raw.trim() === "") continue;
        const quantity = Number(raw);
        if (!Number.isSafeInteger(quantity) || quantity < 1) { invalid = true; continue; }
        lines.push({ purchaseItemId: item.purchaseItemId, quantity });
      }
      if (invalid) { setFailure(words.quantityInvalid); return; }
      if (lines.length === 0) { setFailure(words.noQuantity); return; }
      setBusy(true); setFailure(null); setSaved(null);
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
          const result = await createPurchaseReturn(storage, {
            pharmacyId: check.session.pharmacyId, userId: check.session.userId,
          }, { purchaseId: selected.id, lines, reason });
          setSaved(result); setQuantities({}); setReason(""); setRefreshKey((key) => key + 1);
        } catch (error) {
          const code = (error as { code?: unknown } | null)?.code;
          setFailure(purchaseReturnErrorMessage(typeof code === "string" ? code : undefined, language));
          setRefreshKey((key) => key + 1);
        } finally { setBusy(false); }
      })();
    };
    return <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.invoice}: {value.invoiceNo} · {words.supplier}: {value.supplierName}</CardText>
      <CardText role="bodySmall">{words.date}: {value.businessDate} · {words.total}: {formatCashAmount(value.purchaseTotal)}</CardText>
      <Button label={words.back} variant="secondary" onPress={back} fullWidth />
      <CardText role="bodySmall">{words.description}</CardText>
      {value.items.map((item) => (
        <View key={item.purchaseItemId} style={{ gap: space[2] }}>
          <CardText role="label">{item.productName} · {item.batchNo}</CardText>
          <CardText role="bodySmall">{words.purchased}: {item.purchasedQuantity} · {words.returned}: {item.returnedQuantity} · {words.available}: {item.availableQuantity}</CardText>
          <CardText role="bodySmall">{words.total}: {formatCashAmount(item.returnableAmount)} · {words.available}: {formatCashAmount(item.availableAmount)}</CardText>
          {item.availableQuantity > 0 ? <TextField
            label={words.quantity} value={quantities[item.purchaseItemId] ?? ""}
            onChangeText={(text) => setQuantities((previous) => ({ ...previous, [item.purchaseItemId]: text }))}
            kind="integer" maxLength={10} hint={`${words.available}: ${item.availableQuantity}`}
          /> : null}
        </View>
      ))}
      {hasAvailable ? <>
        <TextField label={words.reason} value={reason} onChangeText={setReason} maxLength={200} hint={words.reasonHint} />
        <CardText role="bodySmall">{words.amountNote}</CardText>
        <Button label={words.submit} onPress={submit} loading={busy} disabled={busy || reason.trim() === ""} fullWidth />
      </> : <CardText role="bodySmall">{words.noItems}</CardText>}
      {failure !== null ? <NoticeCard notice={{ status: "danger", text: failure }} /> : null}
      {saved !== null ? <View style={{ gap: space[2] }}>
        <NoticeCard notice={{ status: "success", text: words.success }} />
        <CardText role="bodySmall">{words.total}: {formatCashAmount(saved.total)}</CardText>
        <CardText role="bodySmall">{words.movements}: {saved.movementCount}</CardText>
        <CardText role="bodySmall">{words.amountNote}</CardText>
      </View> : null}
    </Card>;
  }

  return <Card>
    <CardText role="label">{words.title}</CardText>
    <CardText role="bodySmall">{words.description}</CardText>
    <CardText role="label">{words.invoiceList}</CardText>
    {listState.items.length === 0 ? <CardText role="bodySmall">{words.noInvoices}</CardText> : null}
    {listState.items.map((purchase) => (
      <View key={purchase.id} style={{ gap: space[2] }}>
        <CardText role="label">{purchase.invoiceNo} · {purchase.supplierName}</CardText>
        <CardText role="bodySmall">{purchase.businessDate} · {formatCashAmount(purchase.total)}</CardText>
        <Button label={words.title} onPress={() => { setFailure(null); setSaved(null); setSelected(purchase); }} fullWidth />
      </View>
    ))}
    {listState.total > listState.items.length ? <CardText role="bodySmall">{listState.items.length} / {listState.total}</CardText> : null}
    <Button label={words.refresh} variant="secondary" onPress={() => setRefreshKey((value) => value + 1)} fullWidth />
  </Card>;
}
