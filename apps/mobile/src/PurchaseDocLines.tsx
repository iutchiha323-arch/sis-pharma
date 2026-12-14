// Task 4.16.5.4. The lines of the purchase form: add a product (a search of ACTIVE products), choose its unit, type the count and, for an order,
// the price, discount and tax (for a request, a note), remove a line. Nothing here saves: the form parses the text and the core checks it again.
// Names and units are read with `products.view` (the form is not opened without it). Nothing typed is shown in an error or logged.
import { useEffect, useRef, useState } from "react";
import { View } from "react-native";
import { getProductPackaging, searchProducts, type ProductPage, type ProductUnit } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  layout, newPurchaseFormLine, patchPurchaseLine, purchaseDocFormWords, purchaseLineErrorField, purchaseLineHeading, purchaseOrderWords, purchaseUnitLabel,
  PURCHASE_LINES_MAX, removePurchaseLine, type PurchaseDocKind, type PurchaseFormLine,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 20;
const WAIT_MS = 300; // search after the typing pauses

export interface LineProblem {
  /** The line, counting from 0. */
  readonly line: number;
  readonly code: string;
}

interface Props {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly lines: readonly PurchaseFormLine[];
  readonly problem: LineProblem | null;
  readonly busy: boolean;
  readonly onChange: (lines: readonly PurchaseFormLine[]) => void;
}

export function PurchaseDocLines({ storage, kind, lines, problem, busy, onChange }: Props) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [picking, setPicking] = useState(false);
  const counter = useRef(0);

  return (
    <View style={{ gap: layout.itemGap }}>
      <CardText role="label">{words.linesTitle}</CardText>
      {lines.length === 0 ? <CardText role="bodySmall">{form.noLines}</CardText> : null}
      {lines.map((line, index) => (
        <LineCard key={line.key} storage={storage} kind={kind} line={line} number={index + 1} busy={busy}
          problemCode={problem !== null && problem.line === index ? problem.code : null}
          onPatch={(patch) => onChange(patchPurchaseLine(lines, line.key, patch))}
          onRemove={() => onChange(removePurchaseLine(lines, line.key))} />
      ))}
      {picking ? (
        <ProductPicker storage={storage} busy={busy} onClose={() => setPicking(false)}
          onPick={(product) => {
            counter.current += 1;
            onChange([...lines, newPurchaseFormLine(`new-${counter.current}`, product)]);
            setPicking(false);
          }} />
      ) : (
        <>
          {lines.length >= PURCHASE_LINES_MAX ? <CardText role="bodySmall">{form.linesFull}</CardText> : null}
          <Button label={form.addProduct} variant="secondary" disabled={busy || lines.length >= PURCHASE_LINES_MAX} onPress={() => setPicking(true)} fullWidth />
        </>
      )}
    </View>
  );
}

interface LineCardProps {
  readonly storage: Storage;
  readonly kind: PurchaseDocKind;
  readonly line: PurchaseFormLine;
  readonly number: number;
  readonly busy: boolean;
  readonly problemCode: string | null;
  readonly onPatch: (patch: Partial<Omit<PurchaseFormLine, "key">>) => void;
  readonly onRemove: () => void;
}

function LineCard({ storage, kind, line, number, busy, problemCode, onPatch, onRemove }: LineCardProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const field = problemCode === null ? undefined : purchaseLineErrorField(problemCode);
  const message = problemCode === null ? undefined : (words.lineErrors[problemCode] ?? words.errors[problemCode] ?? words.errors["failed"]);
  const shown = (name: NonNullable<typeof field>): string | undefined => (field === name ? message : undefined);

  return (
    <Card elevation="none">
      <CardText role="label">{`${purchaseLineHeading(number, language)}: ${line.productName}`}</CardText>
      <UnitChoice storage={storage} line={line} busy={busy} onPatch={onPatch} />
      <TextField label={words.colUnitQuantity} value={line.unitQuantity} kind="integer" disabled={busy} error={shown("unitQuantity")}
        onChangeText={(unitQuantity) => onPatch({ unitQuantity })} />
      {kind === "order" ? (
        <>
          <TextField label={words.colUnitPrice} value={line.unitPrice} kind="integer" disabled={busy} error={shown("unitPrice")}
            onChangeText={(unitPrice) => onPatch({ unitPrice })} />
          <TextField label={words.colDiscount} value={line.discount} kind="integer" disabled={busy} error={shown("discount")}
            onChangeText={(discount) => onPatch({ discount })} />
          <TextField label={words.colTax} value={line.tax} kind="integer" disabled={busy} error={shown("tax")}
            onChangeText={(tax) => onPatch({ tax })} />
        </>
      ) : (
        <TextField label={words.lineNote} value={line.note} disabled={busy} error={shown("note")} onChangeText={(note) => onPatch({ note })} />
      )}
      {problemCode !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      <Button label={words.removeLine} variant="secondary" disabled={busy} onPress={onRemove} fullWidth />
    </Card>
  );
}

type UnitsState =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly units: readonly ProductUnit[] };

/** The base unit and the active packs of the product; one choice is marked. With only the base unit there is nothing to choose. */
function UnitChoice({ storage, line, busy, onPatch }: {
  readonly storage: Storage;
  readonly line: PurchaseFormLine;
  readonly busy: boolean;
  readonly onPatch: (patch: Partial<Omit<PurchaseFormLine, "key">>) => void;
}) {
  const { language } = useLanguage();
  const form = purchaseDocFormWords(language);
  const [state, setState] = useState<UnitsState>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) { if (active) setState({ name: "failed" }); return; }
        const packaging = await getProductPackaging(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, line.productId);
        if (active) setState({ name: "ready", units: packaging.units.filter((u) => u.status === "active") });
      } catch {
        if (active) setState({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, line.productId]);

  const options: { readonly id: string | null; readonly label: string; readonly name: string | null }[] = [{ id: null, label: line.baseUnit, name: null }];
  if (state.name === "ready") {
    for (const u of state.units) options.push({ id: u.id, label: purchaseUnitLabel(u.name, u.factor), name: u.name });
  }
  // A pack the line already has stays visible even if it cannot be read now (the core refuses it on save if it is inactive).
  if (line.unitId !== null && !options.some((o) => o.id === line.unitId)) options.push({ id: line.unitId, label: line.unitName ?? "", name: line.unitName });

  return (
    <View style={{ gap: layout.itemGap }}>
      {state.name === "loading" ? <CardText role="bodySmall">{form.unitsLoading}</CardText> : null}
      {state.name === "failed" ? <CardText role="bodySmall">{form.unitsFailed}</CardText> : null}
      {options.length > 1 ? <CardText role="bodySmall">{form.unitChoose}</CardText> : null}
      {options.length > 1 ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
          {options.map((o) => {
            const picked = line.unitId === o.id;
            return (
              <Button key={o.id ?? "base"} label={picked ? `${o.label} ✓` : o.label} variant={picked ? "primary" : "secondary"} disabled={busy}
                onPress={() => onPatch({ unitId: o.id, unitName: o.name })} />
            );
          })}
        </View>
      ) : (
        <CardText role="bodySmall" muted>{line.baseUnit}</CardText>
      )}
    </View>
  );
}

type PickState =
  | { readonly name: "loading" | "failed" }
  | { readonly name: "ready"; readonly page: ProductPage; readonly query: string };

/** A search of products; only ACTIVE ones are offered (the core refuses an inactive product anyway). */
function ProductPicker({ storage, busy, onPick, onClose }: {
  readonly storage: Storage;
  readonly busy: boolean;
  readonly onPick: (product: { readonly id: string; readonly name: string; readonly baseUnit: string }) => void;
  readonly onClose: () => void;
}) {
  const { language } = useLanguage();
  const form = purchaseDocFormWords(language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [state, setState] = useState<PickState>({ name: "loading" });

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: PickState) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchProducts(storage, { pharmacyId, userId }, query, limit) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit]);

  const items = state.name === "ready" ? state.page.items.filter((p) => p.status === "active") : [];
  return (
    <View style={{ gap: layout.itemGap }}>
      <TextField label={form.productSearch} value={query} kind="search" disabled={busy} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      {state.name === "loading" ? <CardText role="bodySmall">{form.productLoading}</CardText> : null}
      {state.name === "failed" ? <NoticeCard notice={{ status: "danger", text: form.productFailed }} /> : null}
      {state.name === "ready" && items.length === 0 && state.page.total <= state.page.items.length
        ? <CardText role="bodySmall">{state.query.trim() === "" ? form.productEmpty : form.productNoMatch}</CardText> : null}
      {items.map((p) => (
        <Card key={p.id} elevation="none" onPress={busy ? undefined : () => onPick({ id: p.id, name: p.name, baseUnit: p.baseUnit })} accessibilityLabel={p.name}>
          <CardText role="label">{p.name}</CardText>
          <CardText role="bodySmall" muted>{`${p.sku} · ${p.baseUnit}`}</CardText>
        </Card>
      ))}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={form.productMore} variant="secondary" disabled={busy} onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
      <Button label={form.closePicker} variant="ghost" disabled={busy} onPress={onClose} fullWidth />
    </View>
  );
}
