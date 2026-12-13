// Task 4.6. Units and barcodes of one product, inside its edit form (a new product is saved first). The core checks every field, the
// permissions and the stale-copy rule again and saves each change in one transaction. Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import {
  addProductBarcode, addProductUnit, getProductPackaging, setProductBarcodeStatus, updateProductUnit,
  type ProductBarcode, type ProductPackaging, type ProductUnit,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  EMPTY_UNIT_FORM, errorCodeOf, isBarcodeFieldError, layout, parseUnitForm, productUnitsWords, unitErrorField, unitFormFrom, type UnitFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

interface Props {
  readonly storage: Storage;
  readonly productId: string;
}

type Load =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly pack: ProductPackaging };

/** `unit: null` = a new unit. */
type UnitEditor = { readonly unit: ProductUnit | null; readonly values: UnitFormValues } | null;
/** `unitId: null` = the base unit. */
type BarcodeEditor = { readonly text: string; readonly unitId: string | null } | null;

type Scope = { pharmacyId: string; userId: string };

export function ProductUnitsSection({ storage, productId }: Props) {
  const words = productUnitsWords(useLanguage().language);
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [unitEditor, setUnitEditor] = useState<UnitEditor>(null);
  const [barcodeEditor, setBarcodeEditor] = useState<BarcodeEditor>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) { if (active) setLoad({ name: "failed" }); return; }
        const pack = await getProductPackaging(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, productId);
        if (active) setLoad({ name: "ready", pack });
      } catch {
        if (active) setLoad({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, productId, attempt]);

  const unitField = unitEditor !== null && problem !== null ? unitErrorField(problem) : undefined;
  const barcodeField = barcodeEditor !== null && problem !== null && isBarcodeFieldError(problem);
  const general = problem !== null && unitField === undefined && !barcodeField;
  const message = problem === null ? undefined : (words.errors[problem] ?? words.errors["failed"]);
  const unitMessage = (field: NonNullable<typeof unitField>): string | undefined => (unitField === field ? message : undefined);

  /** `work` returns whether something changed. */
  async function run(success: string, work: (scope: Scope) => Promise<boolean>): Promise<void> {
    if (busy) return;
    setProblem(null);
    setDone(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setProblem("forbidden"); return; }
      const changed = await work({ pharmacyId: check.session.pharmacyId, userId: check.session.userId });
      setDone(changed ? success : words.unitUnchanged);
      setUnitEditor(null);
      setBarcodeEditor(null);
      setAttempt((n) => n + 1);
    } catch (error) {
      setProblem(errorCodeOf(error) ?? "failed"); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  async function submitUnit(): Promise<void> {
    if (unitEditor === null) return;
    const parsed = parseUnitForm(unitEditor.values);
    if (!parsed.ok) { setProblem(parsed.code); return; }
    const unit = unitEditor.unit;
    await run(unit === null ? words.unitAdded : words.unitUpdated, async (scope) => {
      if (unit === null) {
        await addProductUnit(storage, scope, productId, parsed.value);
        return true;
      }
      return (await updateProductUnit(storage, scope, unit.id, { ...parsed.value, expectedVersion: unit.version })).changed;
    });
  }

  async function toggleUnit(unit: ProductUnit): Promise<void> {
    await run(words.unitUpdated, async (scope) =>
      (await updateProductUnit(storage, scope, unit.id, { status: unit.status === "active" ? "inactive" : "active", expectedVersion: unit.version })).changed);
  }

  async function submitBarcode(): Promise<void> {
    if (barcodeEditor === null) return;
    const { text, unitId } = barcodeEditor;
    await run(words.barcodeAdded, async (scope) => {
      await addProductBarcode(storage, scope, productId, { barcode: text, unitId });
      return true;
    });
  }

  async function toggleBarcode(barcode: ProductBarcode): Promise<void> {
    await run(words.barcodeUpdated, async (scope) =>
      (await setProductBarcodeStatus(storage, scope, barcode.id, barcode.status === "active" ? "inactive" : "active", barcode.version)).changed);
  }

  const changeUnit = (patch: Partial<UnitFormValues>) =>
    setUnitEditor((e) => (e === null ? e : { unit: e.unit, values: { ...e.values, ...patch } }));

  function ownerOf(pack: ProductPackaging, barcode: ProductBarcode): string {
    if (barcode.unitId === null) return pack.baseUnit;
    return pack.units.find((u) => u.id === barcode.unitId)?.name ?? pack.baseUnit;
  }

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.title}</CardText>
      {load.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {load.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.loadFailed }} />
          <Button label={words.retry} variant="secondary" onPress={() => { setLoad({ name: "loading" }); setAttempt((n) => n + 1); }} fullWidth />
        </>
      ) : null}
      {done !== null ? <NoticeCard notice={{ status: "success", text: done }} /> : null}
      {general && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}

      {load.name === "ready" ? (
        <>
          <CardText role="bodySmall">{`${words.baseLine}: ${load.pack.baseUnit} (${load.pack.baseSellingPrice})`}</CardText>

          <CardText role="label">{words.unitsTitle}</CardText>
          <CardText role="bodySmall" muted>{words.unitsHint}</CardText>
          {load.pack.units.length === 0 ? <CardText role="bodySmall">{words.unitsEmpty}</CardText> : null}
          {load.pack.units.map((unit) => (
            <Card key={unit.id} elevation="none">
              <CardText role="body">{`${unit.name} × ${unit.factor}`}</CardText>
              <CardText role="bodySmall" muted>{`${words.unitPrice}: ${unit.sellingPrice} · ${words.statuses[unit.status] ?? unit.status}`}</CardText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
                <Button label={words.editUnit} variant="secondary" disabled={busy}
                  onPress={() => { setProblem(null); setDone(null); setBarcodeEditor(null); setUnitEditor({ unit, values: unitFormFrom(unit) }); }} />
                <Button label={unit.status === "active" ? words.disableUnit : words.enableUnit} variant="secondary" disabled={busy}
                  onPress={() => { void toggleUnit(unit); }} />
              </View>
            </Card>
          ))}
          {unitEditor === null ? (
            <Button label={words.addUnit} variant="secondary" disabled={busy}
              onPress={() => { setProblem(null); setDone(null); setBarcodeEditor(null); setUnitEditor({ unit: null, values: EMPTY_UNIT_FORM }); }} fullWidth />
          ) : (
            <View style={{ gap: layout.itemGap }}>
              <CardText role="label">{unitEditor.unit === null ? words.addUnit : words.editUnit}</CardText>
              <TextField label={words.unitName} value={unitEditor.values.name} onChangeText={(name) => changeUnit({ name })} disabled={busy}
                error={unitMessage("name")} />
              <TextField label={words.unitFactor} value={unitEditor.values.factor} onChangeText={(factor) => changeUnit({ factor })} disabled={busy}
                kind="integer" hint={words.unitFactorHint} error={unitMessage("factor")} />
              <TextField label={words.unitPrice} value={unitEditor.values.sellingPrice} onChangeText={(sellingPrice) => changeUnit({ sellingPrice })}
                disabled={busy} kind="integer" hint={words.moneyHint} error={unitMessage("sellingPrice")} />
              {unitEditor.unit !== null && unitEditor.unit.status === "active" ? <CardText role="bodySmall" muted>{words.unitDisablesBarcodes}</CardText> : null}
              <Button label={words.saveUnit} onPress={() => { void submitUnit(); }} loading={busy} fullWidth />
              <Button label={words.cancel} variant="secondary" disabled={busy} onPress={() => { setProblem(null); setUnitEditor(null); }} fullWidth />
            </View>
          )}

          <CardText role="label">{words.barcodesTitle}</CardText>
          {load.pack.barcodes.length === 0 ? <CardText role="bodySmall">{words.barcodesEmpty}</CardText> : null}
          {load.pack.barcodes.map((barcode) => (
            <Card key={barcode.id} elevation="none">
              <CardText role="body">{barcode.barcode}</CardText>
              <CardText role="bodySmall" muted>{`${words.barcodeOf}: ${ownerOf(load.pack, barcode)} · ${words.statuses[barcode.status] ?? barcode.status}`}</CardText>
              <Button label={barcode.status === "active" ? words.disableBarcode : words.enableBarcode} variant="secondary" disabled={busy}
                onPress={() => { void toggleBarcode(barcode); }} />
            </Card>
          ))}
          {barcodeEditor === null ? (
            <Button label={words.addBarcode} variant="secondary" disabled={busy}
              onPress={() => { setProblem(null); setDone(null); setUnitEditor(null); setBarcodeEditor({ text: "", unitId: null }); }} fullWidth />
          ) : (
            <View style={{ gap: layout.itemGap }}>
              <CardText role="label">{words.addBarcode}</CardText>
              <TextField label={words.barcode} value={barcodeEditor.text} onChangeText={(text) => setBarcodeEditor((e) => (e === null ? e : { text, unitId: e.unitId }))}
                disabled={busy} contentLanguage="en" hint={words.barcodeHint} error={barcodeField ? message : undefined} />
              <CardText role="bodySmall">{words.barcodeOf}</CardText>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
                <Button label={barcodeEditor.unitId === null ? `${load.pack.baseUnit} ✓` : load.pack.baseUnit}
                  variant={barcodeEditor.unitId === null ? "primary" : "secondary"} disabled={busy}
                  onPress={() => setBarcodeEditor((e) => (e === null ? e : { text: e.text, unitId: null }))} />
                {load.pack.units.filter((u) => u.status === "active").map((u) => (
                  <Button key={u.id} label={barcodeEditor.unitId === u.id ? `${u.name} ✓` : u.name} variant={barcodeEditor.unitId === u.id ? "primary" : "secondary"}
                    disabled={busy} onPress={() => setBarcodeEditor((e) => (e === null ? e : { text: e.text, unitId: u.id }))} />
                ))}
              </View>
              <Button label={words.saveBarcode} onPress={() => { void submitBarcode(); }} loading={busy} fullWidth />
              <Button label={words.cancel} variant="secondary" disabled={busy} onPress={() => { setProblem(null); setBarcodeEditor(null); }} fullWidth />
            </View>
          )}
        </>
      ) : null}
    </View>
  );
}
