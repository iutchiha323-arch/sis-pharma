// Task 4.7.5. The medicine catalog: list, search, details, and the add and edit form. The storage layer checks `drugs.view` (or `products.view`)
// on every read and the core checks `drugs.manage` on every write. The catalog is global and separate from stock: nothing here touches
// batches, balances or movements, and no medicine data is filled in or invented.
import { useCallback, useEffect, useState } from "react";
import { getDrugCatalogEntry, searchDrugCatalog, type DrugDetail, type DrugPage, type DrugStatusFilter, type DrugSummary } from "@sis/core";
import type { Storage } from "@sis/db";
import { drugFormWords, drugSourceLabel, drugWords, errorCodeOf, layout, type ColumnDef } from "@sis/ui";
import { View } from "react-native";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { DrugDetailView } from "./DrugDetailView";
import { DrugForm } from "./DrugForm";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "loading" | "failed" | "forbidden" }
  | { readonly name: "ready"; readonly page: DrugPage; readonly query: string };

/** `closed`; `loading` while an entry is read; `detail` shows one entry; `form` with `entry: null` is a new entry. */
type Panel =
  | { readonly name: "closed" | "loading" }
  | { readonly name: "failed"; readonly code: string }
  | { readonly name: "detail"; readonly entry: DrugDetail }
  | { readonly name: "form"; readonly entry: DrugDetail | null };

const STEP = 50;
const WAIT_MS = 300; // search after the typing pauses
const FILTERS: readonly DrugStatusFilter[] = ["active", "inactive", "all"];

export function DrugCatalogScreen({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = drugWords(language);
  const formWords = drugFormWords(language);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<DrugStatusFilter>("active");
  const [limit, setLimit] = useState(STEP);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ name: "loading" });
  const [canManage, setCanManage] = useState(false);
  const [panel, setPanel] = useState<Panel>({ name: "closed" });
  const [saved, setSaved] = useState<"added" | "updated" | "unchanged" | null>(null);
  const retry = useCallback(() => { setState({ name: "loading" }); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return;
        const granted = await storage.permissionsOf(check.session.pharmacyId, check.session.userId);
        if (active) setCanManage(granted.has("drugs.manage"));
      } catch {
        if (active) setCanManage(false); // no button rather than a button that cannot work
      }
    })();
    return () => { active = false; };
  }, [storage, attempt]);

  async function openDetail(entryId: string): Promise<void> {
    setSaved(null);
    setPanel({ name: "loading" });
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) return setPanel({ name: "failed", code: "forbidden" });
      const entry = await getDrugCatalogEntry(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, entryId);
      setPanel({ name: "detail", entry });
    } catch (error) {
      setPanel({ name: "failed", code: errorCodeOf(error) ?? "failed" }); // fixed words only
    }
  }

  function finished(kind: "added" | "updated" | "unchanged"): void {
    setSaved(kind);
    setPanel({ name: "closed" });
    retry();
  }

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: State) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "forbidden" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchDrugCatalog(storage, { pharmacyId, userId }, { query, status: filter, limit }) });
        } catch (error) {
          show({ name: errorCodeOf(error) === "forbidden" ? "forbidden" : "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, filter, limit, attempt]);

  const filterLabel = (f: DrugStatusFilter): string => (f === "active" ? words.filterActive : f === "inactive" ? words.filterInactive : words.filterAll);
  const columns: readonly ColumnDef<DrugSummary>[] = [
    { id: "brand", header: words.brandName, kind: "text", value: (d) => d.brandName, sortable: true, primary: true, weight: 2 },
    { id: "strength", header: words.strength, kind: "text", value: (d) => d.strength },
    { id: "form", header: words.dosageForm, kind: "text", value: (d) => d.dosageForm },
    { id: "source", header: words.source, kind: "text", value: (d) => drugSourceLabel(language, d.source) },
    { id: "status", header: words.status, kind: "text", value: (d) => words.statuses[d.status] ?? d.status, sortable: true },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall" muted>{words.note}</CardText>
      {state.name === "forbidden" ? <NoticeCard notice={{ status: "danger", text: words.forbidden }} /> : (
        <>
          <TextField label={words.search} value={query} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
          <CardText role="label">{words.show}</CardText>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            {FILTERS.map((f) => (
              <Button key={f} label={filter === f ? `${filterLabel(f)} ✓` : filterLabel(f)} variant={filter === f ? "primary" : "secondary"}
                onPress={() => { setFilter(f); setLimit(STEP); }} />
            ))}
          </View>
        </>
      )}
      {saved !== null ? <NoticeCard notice={{ status: saved === "unchanged" ? "info" : "success", text: formWords[saved] }} /> : null}
      {canManage && panel.name === "closed" ? <Button label={formWords.open} variant="secondary" onPress={() => { setSaved(null); setPanel({ name: "form", entry: null }); }} fullWidth /> : null}
      {panel.name === "loading" ? <CardText role="bodySmall">{words.detailLoading}</CardText> : null}
      {panel.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: panel.code === "not_found" ? words.detailNotFound : panel.code === "forbidden" ? words.forbidden : words.detailFailed }} />
          <Button label={words.close} variant="secondary" onPress={() => setPanel({ name: "closed" })} fullWidth />
        </>
      ) : null}
      {panel.name === "detail" ? (
        <DrugDetailView key={`${panel.entry.id}:${panel.entry.rowVersion}`} storage={storage} entry={panel.entry} canManage={canManage}
          onEdit={() => setPanel({ name: "form", entry: panel.entry })}
          onChanged={() => { void openDetail(panel.entry.id); retry(); }}
          onClose={() => setPanel({ name: "closed" })} />
      ) : null}
      {panel.name === "form" ? (
        <DrugForm key={panel.entry?.id ?? "new"} storage={storage} entry={panel.entry} onSaved={finished} onCancel={() => setPanel({ name: "closed" })} />
      ) : null}
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {state.name === "ready" && state.page.total === 0 ? (
        <CardText role="bodySmall">{state.query.trim() !== "" ? words.noMatch : canManage ? words.emptyManage : words.empty}</CardText>
      ) : null}
      {state.name === "ready" && state.page.total > 0 ? (
        <DataList embedded columns={columns} rows={state.page.items} keyOf={(d) => d.id} onPressRow={(d) => { void openDetail(d.id); }} />
      ) : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
    </Card>
  );
}
