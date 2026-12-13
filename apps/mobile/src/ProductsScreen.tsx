// Task 4.4. The product list and search. The storage layer checks `products.view` on every read.
import { useCallback, useEffect, useState } from "react";
import { searchProducts, type ProductPage, type ProductSummary } from "@sis/core";
import type { Storage } from "@sis/db";
import { errorCodeOf, productWords, type ColumnDef } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

type State =
  | { readonly name: "loading" | "failed" | "forbidden" }
  | { readonly name: "ready"; readonly page: ProductPage; readonly query: string };

const STEP = 50;
const WAIT_MS = 300; // search after the typing pauses

export function ProductsScreen({ storage }: { readonly storage: Storage }) {
  const words = productWords(useLanguage().language);
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(STEP);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<State>({ name: "loading" });
  const retry = useCallback(() => { setState({ name: "loading" }); setAttempt((n) => n + 1); }, []);

  useEffect(() => {
    let active = true; // an older, slower search must not replace a newer one
    const show = (next: State) => { if (active) setState(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "forbidden" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", query, page: await searchProducts(storage, { pharmacyId, userId }, query, limit) });
        } catch (error) {
          show({ name: errorCodeOf(error) === "forbidden" ? "forbidden" : "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, query, limit, attempt]);

  const columns: readonly ColumnDef<ProductSummary>[] = [
    { id: "name", header: words.name, kind: "text", value: (p) => p.name, sortable: true, primary: true, weight: 2 },
    { id: "sku", header: words.sku, kind: "code", value: (p) => p.sku, sortable: true },
    { id: "category", header: words.category, kind: "text", value: (p) => p.category, sortable: true },
    { id: "unit", header: words.unit, kind: "text", value: (p) => p.baseUnit },
    { id: "status", header: words.status, kind: "text", value: (p) => words.statuses[p.status] ?? p.status, sortable: true },
  ];

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      {state.name === "forbidden" ? <NoticeCard notice={{ status: "danger", text: words.forbidden }} /> : (
        <TextField label={words.search} value={query} onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
      )}
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: words.failed }} />
          <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
        </>
      ) : null}
      {state.name === "ready" && state.page.total === 0 ? <CardText role="bodySmall">{state.query.trim() === "" ? words.empty : words.noMatch}</CardText> : null}
      {state.name === "ready" && state.page.total > 0 ? <DataList embedded columns={columns} rows={state.page.items} keyOf={(p) => p.id} /> : null}
      {state.name === "ready" && state.page.total > state.page.items.length ? (
        <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
      ) : null}
    </Card>
  );
}
