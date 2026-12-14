// Task 4.16.5.2. The list of purchase requests and purchase orders: two tabs, a status filter, a search by number and "show more".
// READ ONLY: nothing here writes. A tap on a row opens its details (PurchaseDocDetails, 4.16.5.3); the form is 4.16.5.4. The core and the storage layer check `purchases.view` again.
// The search looks at the rows already loaded (the core has no text search); the status filter is done by the core.
import { useCallback, useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { listPurchaseOrders, listPurchaseRequests } from "@sis/core";
import type { Storage } from "@sis/db";
import { layout, purchaseDocFormWords, purchaseDocStatusLabel, purchaseOrderWords, type ColumnDef, type PurchaseDocKind } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { PurchaseDocDetails } from "./PurchaseDocDetails";
import { PurchaseConvertForm } from "./PurchaseConvertForm";
import { PurchaseDocForm } from "./PurchaseDocForm";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 50;
const PAGE_MAX = 200; // the core refuses a bigger page
const STATUSES: Record<PurchaseDocKind, readonly string[]> = {
  request: ["draft", "approved", "converted", "cancelled"],
  order: ["draft", "approved", "partially_received", "received", "cancelled"],
};

interface DocRow {
  readonly id: string;
  readonly number: string;
  readonly date: string;
  readonly status: string;
  /** Orders only; a request has no money. */
  readonly total: number | null;
}

type State =
  | { readonly name: "hidden" | "loading" | "failed" }
  | { readonly name: "ready"; readonly rows: readonly DocRow[]; readonly more: boolean; readonly canCreate: boolean };

export function PurchaseDocsSection({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const [state, setState] = useState<State>({ name: "hidden" });
  const [attempt, setAttempt] = useState(0);
  const [kind, setKind] = useState<PurchaseDocKind>("order");
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [open, setOpen] = useState<{ readonly kind: PurchaseDocKind; readonly id: string; readonly notice?: "saved" | "unchanged" | "converted" } | null>(null);
  /** The form (task 4.16.5.4): id null is a new document. */
  const [editing, setEditing] = useState<{ readonly kind: PurchaseDocKind; readonly id: string | null } | null>(null);
  /** The conversion of an approved request into an order (task 4.16.5.5): the id of the request. */
  const [converting, setConverting] = useState<string | null>(null);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    const show = (next: State) => { if (active) setState(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "hidden" });
        const { pharmacyId, userId } = check.session;
        const granted = await storage.permissionsOf(pharmacyId, userId);
        if (!granted.has("purchases.view")) return show({ name: "hidden" });
        show({ name: "loading" });
        const scope = { pharmacyId, userId };
        const list = kind === "request" ? listPurchaseRequests : listPurchaseOrders;
        // One more than shown, to know whether there is more. The core gives at most PAGE_MAX rows a call.
        const want = limit + 1;
        const found: Awaited<ReturnType<typeof listPurchaseOrders>> = [];
        while (found.length < want) {
          const size = Math.min(PAGE_MAX, want - found.length);
          const page = await list(storage, scope, { ...(status === "all" ? {} : { status }), limit: size, offset: found.length });
          found.push(...page);
          if (page.length < size) break;
        }
        const rows: DocRow[] = found.slice(0, limit).map((r) => ({
          id: String(r["id"]),
          number: String(r[kind === "request" ? "request_no" : "order_no"]),
          date: String(r["business_date"]),
          status: String(r["status"]),
          total: kind === "order" && typeof r["total"] === "number" ? r["total"] : null,
        }));
        show({ name: "ready", rows, more: found.length > limit, canCreate: granted.has("purchases.create") });
      } catch {
        show({ name: "failed" }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, attempt, kind, status, limit]);

  const rows = state.name === "ready" ? state.rows : null;
  const shown = useMemo(() => {
    if (rows === null) return null;
    const needle = query.trim().toLowerCase();
    return needle === "" ? rows : rows.filter((r) => r.number.toLowerCase().includes(needle));
  }, [rows, query]);

  if (state.name === "hidden") return null;
  if (converting !== null) {
    return (
      <PurchaseConvertForm storage={storage} requestId={converting}
        onConverted={(orderId) => { setConverting(null); setKind("order"); setStatus("all"); setQuery(""); setLimit(STEP); setOpen({ kind: "order", id: orderId, notice: "converted" }); retry(); }}
        onCancel={() => { const id = converting; setConverting(null); setOpen({ kind: "request", id }); }} />
    );
  }
  if (editing !== null) {
    return (
      <PurchaseDocForm storage={storage} kind={editing.kind} editId={editing.id}
        onSaved={(id, changed) => { setEditing(null); setOpen({ kind: editing.kind, id, notice: changed ? "saved" : "unchanged" }); retry(); }}
        onCancel={() => { setEditing(null); if (editing.id !== null) setOpen({ kind: editing.kind, id: editing.id }); }} />
    );
  }
  if (open !== null) {
    return (
      <PurchaseDocDetails storage={storage} kind={open.kind} id={open.id} onBack={() => { setOpen(null); retry(); }}
        onEdit={() => { setEditing({ kind: open.kind, id: open.id }); setOpen(null); }}
        onConvert={() => { setConverting(open.id); setOpen(null); }} initialNotice={open.notice} />
    );
  }

  const totalColumn: ColumnDef<DocRow> = { id: "total", header: words.total, kind: "number", value: (r) => r.total };
  const columns: readonly ColumnDef<DocRow>[] = [
    { id: "number", header: words.number, kind: "code", value: (r) => r.number, primary: true, weight: 2 },
    { id: "date", header: words.businessDate, kind: "code", value: (r) => r.date },
    { id: "status", header: words.status, kind: "text", value: (r) => purchaseDocStatusLabel(r.status, language) },
    ...(kind === "order" ? [totalColumn] : []),
  ];
  const kinds: readonly { readonly id: PurchaseDocKind; readonly label: string }[] = [
    { id: "order", label: words.ordersTitle }, { id: "request", label: words.requestsTitle },
  ];
  const filters: readonly { readonly id: string; readonly label: string }[] = [
    { id: "all", label: words.filterAll }, ...STATUSES[kind].map((s) => ({ id: s, label: purchaseDocStatusLabel(s, language) })),
  ];
  const empty = rows !== null && rows.length === 0 && status === "all" && query.trim() === "";

  return (
    <Card>
      <CardText role="label">{kind === "request" ? words.requestsTitle : words.ordersTitle}</CardText>
      <CardText role="bodySmall">{words.note}</CardText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        {kinds.map((k) => (
          <Button key={k.id} label={kind === k.id ? `${k.label} ✓` : k.label} variant={kind === k.id ? "primary" : "secondary"}
            onPress={() => { setKind(k.id); setStatus("all"); setQuery(""); setLimit(STEP); }} />
        ))}
      </View>
      {state.name === "ready" && state.canCreate ? (
        <Button label={kind === "request" ? form.newRequest : form.newOrder} onPress={() => setEditing({ kind, id: null })} fullWidth />
      ) : null}
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      <TextField label={words.search} value={query} kind="search" onChangeText={setQuery} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        {filters.map((f) => (
          <Button key={f.id} label={status === f.id ? `${f.label} ✓` : f.label} variant={status === f.id ? "primary" : "secondary"}
            onPress={() => { setStatus(f.id); setLimit(STEP); }} />
        ))}
      </View>
      {shown !== null && shown.length === 0 ? <CardText role="bodySmall">{empty ? words.empty : words.noMatch}</CardText> : null}
      {shown !== null && shown.length > 0 ? <DataList embedded columns={columns} rows={shown} keyOf={(r) => r.id} onPressRow={(r) => setOpen({ kind, id: r.id })} /> : null}
      {state.name === "ready" && state.more ? <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth /> : null}
    </Card>
  );
}
