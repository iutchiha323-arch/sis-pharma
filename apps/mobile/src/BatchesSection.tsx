// Task 4.11. Batches that still have stock, with their expiry state. READ ONLY: nothing here changes a quantity or a date.
// The storage layer checks `inventory.view` on every read; the section is not drawn without it.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { listExpiryOverview, type ExpiringBatch, type ExpiryOverview, type ExpiryStateFilter } from "@sis/core";
import type { Storage } from "@sis/db";
import { batchWords, expiryDaysText, layout, type ColumnDef } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 50;
const WAIT_MS = 300; // search after the typing pauses
const STATES: readonly ExpiryStateFilter[] = ["all", "expired", "soon", "valid"];

type Overview = { readonly name: "loading" | "failed" } | { readonly name: "ready"; readonly page: ExpiryOverview };

export function BatchesSection({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = batchWords(language);
  const [allowed, setAllowed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const [query, setQuery] = useState("");
  const [state, setState] = useState<ExpiryStateFilter>("all");
  const [limit, setLimit] = useState(STEP);
  const [overview, setOverview] = useState<Overview>({ name: "loading" });

  // may this person see stock at all?
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return;
        const granted = await storage.permissionsOf(check.session.pharmacyId, check.session.userId);
        if (active) setAllowed(granted.has("inventory.view"));
      } catch {
        if (active) setAllowed(false); // no section rather than a section that cannot work
      }
    })();
    return () => { active = false; };
  }, [storage]);

  // the overview (an older, slower search must not replace a newer one)
  useEffect(() => {
    if (!allowed) return undefined;
    let active = true;
    const show = (next: Overview) => { if (active) setOverview(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", page: await listExpiryOverview(storage, { pharmacyId, userId }, { query, state, limit }) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, allowed, query, state, limit, attempt]);

  if (!allowed) return null;

  const columns: readonly ColumnDef<ExpiringBatch>[] = [
    { id: "product", header: words.colProduct, kind: "text", value: (b) => b.productName, primary: true, weight: 2 },
    { id: "sku", header: words.colSku, kind: "code", value: (b) => b.sku },
    { id: "batch", header: words.colBatchNo, kind: "code", value: (b) => b.batchNo },
    { id: "expiry", header: words.colExpiry, kind: "code", value: (b) => b.expiryDate, sortable: true },
    { id: "left", header: words.colDaysLeft, kind: "text", value: (b) => expiryDaysText(b.expiry.daysLeft, language) },
    { id: "quantity", header: words.colQuantity, kind: "number", value: (b) => b.quantity, sortable: true },
    { id: "unit", header: words.colUnit, kind: "text", value: (b) => b.baseUnit },
    { id: "state", header: words.colState, kind: "text", value: (b) => words.states[b.expiry.state] ?? b.expiry.state, sortable: true },
  ];

  const page = overview.name === "ready" ? overview.page : null;
  const filtered = query.trim() !== "" || state !== "all";

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.note}</CardText>
      <TextField label={words.search} value={query} kind="search" onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        {STATES.map((id) => {
          const count = page === null ? null : id === "all" ? Object.values(page.counts).reduce((a, b) => a + b, 0) : page.counts[id];
          const label = `${words.filters[id] ?? id}${count === null ? "" : ` (${count})`}`;
          return <Button key={id} label={state === id ? `${label} ✓` : label} variant={state === id ? "primary" : "secondary"} onPress={() => { setState(id); setLimit(STEP); }} />;
        })}
      </View>
      {page !== null && page.counts.expired > 0 ? <NoticeCard notice={{ status: "warning", text: `${words.expiredWarning} (${page.quantities.expired})` }} /> : null}
      {overview.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {overview.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {page !== null && page.total === 0 ? <CardText role="bodySmall">{filtered ? words.noMatch : words.empty}</CardText> : null}
      {page !== null && page.items.length > 0 ? <DataList embedded columns={columns} rows={page.items} keyOf={(b) => b.id} /> : null}
      {page !== null && page.total > page.items.length ? (
        <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
    </Card>
  );
}
