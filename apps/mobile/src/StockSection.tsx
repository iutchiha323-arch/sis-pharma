// Task 4.10. Stock balances of products, the batches of one product, and the movement history. READ ONLY: nothing here changes a quantity.
// The storage layer checks `inventory.view` on every read; the section is not drawn without it.
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import {
  getProductStock, listStockBalances, listStockMovements,
  type MovementType, type ProductStock, type StockBalance, type StockBalancePage, type StockLevelFilter, type StockMovement,
} from "@sis/core";
import type { Storage } from "@sis/db";
import { layout, movementTimeText, movementTypeLabel, stockWords, type ColumnDef } from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const STEP = 50;
const WAIT_MS = 300; // search after the typing pauses
const LEVELS: readonly StockLevelFilter[] = ["all", "out", "low", "ok", "over"];
const TYPES: readonly MovementType[] = ["sale", "purchase_receive", "return_in", "return_out", "adjustment", "expiry_writeoff", "transfer"];

type Tab = "balances" | "movements";
type Balances = { readonly name: "loading" | "failed" } | { readonly name: "ready"; readonly page: StockBalancePage };
/** The movements shown so far (newest first) and whether older ones exist. */
type Movements = { readonly name: "loading" | "failed" } | { readonly name: "ready"; readonly items: readonly StockMovement[]; readonly hasMore: boolean };
type Detail = { readonly name: "closed" | "loading" | "failed" } | { readonly name: "open"; readonly stock: ProductStock };

export function StockSection({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = stockWords(language);
  const [allowed, setAllowed] = useState(false);
  const [tab, setTab] = useState<Tab>("balances");
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  const [query, setQuery] = useState("");
  const [level, setLevel] = useState<StockLevelFilter>("all");
  const [limit, setLimit] = useState(STEP);
  const [balances, setBalances] = useState<Balances>({ name: "loading" });
  const [detail, setDetail] = useState<Detail>({ name: "closed" });

  const [type, setType] = useState<MovementType | null>(null);
  const [productId, setProductId] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [movements, setMovements] = useState<Movements>({ name: "loading" });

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

  // balances (an older, slower search must not replace a newer one)
  useEffect(() => {
    if (!allowed || tab !== "balances") return undefined;
    let active = true;
    const show = (next: Balances) => { if (active) setBalances(next); };
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const check = await getCurrentSession(storage);
          if (!check.ok) return show({ name: "failed" });
          const { pharmacyId, userId } = check.session;
          show({ name: "ready", page: await listStockBalances(storage, { pharmacyId, userId }, { query, level, limit }) });
        } catch {
          show({ name: "failed" }); // fixed words only
        }
      })();
    }, WAIT_MS);
    return () => { active = false; clearTimeout(timer); };
  }, [storage, allowed, tab, query, level, limit, attempt]);

  // movements, newest first: the first page when the choice changes; "show more" adds the next page below (see loadMore)
  useEffect(() => {
    if (!allowed || tab !== "movements") return undefined;
    let active = true;
    const show = (next: Movements) => { if (active) setMovements(next); };
    (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "failed" });
        const { pharmacyId, userId } = check.session;
        const page = await listStockMovements(storage, { pharmacyId, userId }, { limit: STEP, ...(type === null ? {} : { type }), ...(productId === null ? {} : { productId }) });
        show({ name: "ready", items: page.items, hasMore: page.hasMore });
      } catch {
        show({ name: "failed" });
      }
    })();
    return () => { active = false; };
  }, [storage, allowed, tab, type, productId, attempt]);

  if (!allowed) return null;

  async function loadMore(): Promise<void> {
    if (loadingMore || movements.name !== "ready") return;
    setLoadingMore(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) return setMovements({ name: "failed" });
      const { pharmacyId, userId } = check.session;
      const page = await listStockMovements(storage, { pharmacyId, userId }, {
        limit: STEP, offset: movements.items.length, ...(type === null ? {} : { type }), ...(productId === null ? {} : { productId }),
      });
      const known = new Set(movements.items.map((m) => m.id)); // a movement added meanwhile shifts the pages: never show one twice
      setMovements({ name: "ready", items: [...movements.items, ...page.items.filter((m) => !known.has(m.id))], hasMore: page.hasMore });
    } catch {
      setMovements({ name: "failed" });
    } finally {
      setLoadingMore(false);
    }
  }

  async function openProduct(row: StockBalance): Promise<void> {
    setDetail({ name: "loading" });
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) return setDetail({ name: "failed" });
      const stock = await getProductStock(storage, { pharmacyId: check.session.pharmacyId, userId: check.session.userId }, row.productId);
      setDetail({ name: "open", stock });
    } catch {
      setDetail({ name: "failed" }); // fixed words only
    }
  }

  function showMovementsOf(id: string): void {
    setDetail({ name: "closed" });
    setProductId(id);
    setType(null);
    setMovements({ name: "loading" });
    setTab("movements");
  }

  const balanceColumns: readonly ColumnDef<StockBalance>[] = [
    { id: "name", header: words.colName, kind: "text", value: (p) => p.name, sortable: true, primary: true, weight: 2 },
    { id: "sku", header: words.colSku, kind: "code", value: (p) => p.sku, sortable: true },
    { id: "quantity", header: words.colQuantity, kind: "number", value: (p) => p.quantity, sortable: true },
    { id: "unit", header: words.colUnit, kind: "text", value: (p) => p.baseUnit },
    { id: "min", header: words.colMin, kind: "number", value: (p) => p.minStock },
    { id: "batches", header: words.colBatches, kind: "number", value: (p) => p.batchCount },
    { id: "level", header: words.colLevel, kind: "text", value: (p) => words.levels[p.level] ?? p.level, sortable: true },
    { id: "status", header: words.colStatus, kind: "text", value: (p) => words.statuses[p.productStatus] ?? p.productStatus },
  ];
  const movementColumns: readonly ColumnDef<StockMovement>[] = [
    { id: "time", header: words.colTime, kind: "code", value: (m) => movementTimeText(m.createdAt) },
    { id: "product", header: words.colProduct, kind: "text", value: (m) => m.productName, primary: true, weight: 2 },
    { id: "type", header: words.colType, kind: "text", value: (m) => movementTypeLabel(m.type, language) },
    { id: "quantity", header: words.colMoved, kind: "number", value: (m) => m.quantity },
    { id: "batch", header: words.colBatch, kind: "code", value: (m) => m.batchNo },
    { id: "location", header: words.colLocation, kind: "text", value: (m) => m.locationName ?? words.noLocation },
    { id: "reason", header: words.colReason, kind: "text", value: (m) => m.reason },
  ];

  const stock = detail.name === "open" ? detail.stock : null;
  const batchColumns: readonly ColumnDef<ProductStock["rows"][number]>[] = [
    { id: "batch", header: words.colBatchNo, kind: "code", value: (r) => r.batchNo, primary: true },
    { id: "expiry", header: words.colExpiry, kind: "code", value: (r) => r.expiryDate },
    { id: "quantity", header: words.colQuantity, kind: "number", value: (r) => r.quantity },
    { id: "location", header: words.colLocation, kind: "text", value: (r) => r.locationName ?? words.noLocation },
    { id: "state", header: words.colStatus, kind: "text", value: (r) => (r.expired ? words.expiredTag : words.validTag) },
  ];

  const page = balances.name === "ready" ? balances.page : null;
  const shown = movements.name === "ready" ? movements : null;
  const productName = productId !== null && stock !== null && stock.productId === productId ? stock.name : null;

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <CardText role="bodySmall">{words.note}</CardText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
        <Button label={tab === "balances" ? `${words.tabBalances} ✓` : words.tabBalances} variant={tab === "balances" ? "primary" : "secondary"} onPress={() => setTab("balances")} />
        <Button label={tab === "movements" ? `${words.tabMovements} ✓` : words.tabMovements} variant={tab === "movements" ? "primary" : "secondary"}
          onPress={() => { setProductId(null); setMovements({ name: "loading" }); setTab("movements"); }} />
      </View>

      {tab === "balances" ? (
        <>
          <TextField label={words.search} value={query} kind="search" onChangeText={(text) => { setQuery(text); setLimit(STEP); }} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            {LEVELS.map((id) => {
              const count = page === null ? null : id === "all" ? Object.values(page.counts).reduce((a, b) => a + b, 0) : page.counts[id];
              const label = `${words.levels[id] ?? id}${count === null ? "" : ` (${count})`}`;
              return <Button key={id} label={level === id ? `${label} ✓` : label} variant={level === id ? "primary" : "secondary"} onPress={() => { setLevel(id); setLimit(STEP); }} />;
            })}
          </View>
          {balances.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
          {balances.name === "failed" ? (
            <>
              <NoticeCard notice={{ status: "danger", text: words.failed }} />
              <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
            </>
          ) : null}
          {detail.name === "loading" ? <CardText role="bodySmall">{words.detailLoading}</CardText> : null}
          {detail.name === "failed" ? (
            <>
              <NoticeCard notice={{ status: "danger", text: words.detailFailed }} />
              <Button label={words.close} variant="secondary" onPress={() => setDetail({ name: "closed" })} fullWidth />
            </>
          ) : null}
          {stock !== null ? (
            <View style={{ gap: layout.itemGap }}>
              <CardText role="label">{`${words.detailTitle}: ${stock.name}`}</CardText>
              <CardText role="bodySmall">{`${words.total}: ${stock.quantity} ${stock.baseUnit} — ${words.levels[stock.level] ?? stock.level}`}</CardText>
              {stock.expiredQuantity > 0 ? <NoticeCard notice={{ status: "warning", text: `${words.expiredQuantity}: ${stock.expiredQuantity} ${stock.baseUnit}` }} /> : null}
              {stock.rows.length === 0 ? <CardText role="bodySmall">{words.noBatches}</CardText> : (
                <DataList embedded columns={batchColumns} rows={stock.rows} keyOf={(r) => r.balanceId} />
              )}
              <Button label={words.showMovements} variant="secondary" onPress={() => showMovementsOf(stock.productId)} fullWidth />
              <Button label={words.close} variant="secondary" onPress={() => setDetail({ name: "closed" })} fullWidth />
            </View>
          ) : null}
          {page !== null && page.total === 0 ? <CardText role="bodySmall">{query.trim() === "" && level === "all" ? words.empty : words.noMatch}</CardText> : null}
          {page !== null && page.items.length > 0 ? (
            <DataList embedded columns={balanceColumns} rows={page.items} keyOf={(p) => p.productId} onPressRow={(p) => { void openProduct(p); }} />
          ) : null}
          {page !== null && page.total > page.items.length ? (
            <Button label={words.more} variant="secondary" onPress={() => setLimit((n) => n + STEP)} fullWidth />
          ) : null}
        </>
      ) : (
        <>
          {productId !== null ? (
            <View style={{ gap: layout.itemGap }}>
              <CardText role="bodySmall">{productName === null ? words.oneProduct : `${words.oneProduct}: ${productName}`}</CardText>
              <Button label={words.allProducts} variant="secondary" onPress={() => { setProductId(null); setMovements({ name: "loading" }); }} fullWidth />
            </View>
          ) : null}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: layout.itemGap }}>
            <Button label={type === null ? `${words.allTypes} ✓` : words.allTypes} variant={type === null ? "primary" : "secondary"} onPress={() => { setType(null); setMovements({ name: "loading" }); }} />
            {TYPES.map((id) => {
              const label = movementTypeLabel(id, language);
              return <Button key={id} label={type === id ? `${label} ✓` : label} variant={type === id ? "primary" : "secondary"} onPress={() => { setType(id); setMovements({ name: "loading" }); }} />;
            })}
          </View>
          {movements.name === "loading" ? <CardText role="bodySmall">{words.movementsLoading}</CardText> : null}
          {movements.name === "failed" ? (
            <>
              <NoticeCard notice={{ status: "danger", text: words.movementsFailed }} />
              <Button label={words.retry} onPress={retry} variant="secondary" fullWidth />
            </>
          ) : null}
          {shown !== null && shown.items.length === 0 ? (
            <CardText role="bodySmall">{type === null && productId === null ? words.movementsEmpty : words.movementsNoMatch}</CardText>
          ) : null}
          {shown !== null && shown.items.length > 0 ? (
            <DataList embedded columns={movementColumns} rows={shown.items} keyOf={(m) => m.id} />
          ) : null}
          {shown !== null && shown.hasMore ? (
            <Button label={words.more} variant="secondary" loading={loadingMore} onPress={() => { void loadMore(); }} fullWidth />
          ) : null}
        </>
      )}
    </Card>
  );
}
