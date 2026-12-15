// Task 4.24.4.2. Read-only sales-history list. Opening an individual invoice is 4.24.4.3.
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import { listSales, type SaleHistorySummary, type SaleHistoryStatusFilter } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  SALES_HISTORY_STATUS_FILTERS, formatCashAmount, space,
  salesHistoryStatusLabel, salesHistoryPaymentStatusLabel, salesHistoryCanView,
  salesHistoryLoadErrorMessage, salesHistoryWords, type ColumnDef,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

const PAGE_SIZE = 50;
type ScreenState =
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code?: string }
  | { readonly name: "ready"; readonly items: readonly SaleHistorySummary[]; readonly total: number };

export function SalesHistoryScreen({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = salesHistoryWords(language);
  const [state, setState] = useState<ScreenState>({ name: "loading" });
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<SaleHistoryStatusFilter>("all");
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [showCustomer, setShowCustomer] = useState(false);

  useEffect(() => {
    let active = true;
    if (offset === 0) setState({ name: "loading" });
    setMoreBusy(offset > 0);

    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) {
          if (active) setState({ name: "failed", code: "forbidden" });
          return;
        }
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const granted = await storage.permissionsOf(scope.pharmacyId, scope.userId);
        if (!salesHistoryCanView(granted)) {
          if (active) setState({ name: "failed", code: "forbidden" });
          return;
        }
        const page = await listSales(storage, scope, {
          query: query.trim(), status, limit: PAGE_SIZE, offset,
        });
        if (!active) return;
        setShowCustomer(granted.has("customers.view"));
        setState((previous) => ({
          name: "ready",
          items: offset === 0 ? page.items : previous.name === "ready" ? [...previous.items, ...page.items] : page.items,
          total: page.total,
        }));
      } catch (error) {
        if (!active) return;
        const code = (error as { code?: unknown } | null)?.code;
        setState({ name: "failed", ...(typeof code === "string" ? { code } : {}) });
      } finally {
        if (active) setMoreBusy(false);
      }
    })();

    return () => { active = false; };
  }, [storage, query, status, offset, attempt]);

  const columns = useMemo<readonly ColumnDef<SaleHistorySummary>[]>(() => {
    const base: ColumnDef<SaleHistorySummary>[] = [
      { id: "invoiceNo", header: words.invoiceNo, kind: "code", value: (sale) => sale.invoiceNo, primary: true, weight: 2 },
      { id: "businessDate", header: words.businessDate, kind: "code", value: (sale) => sale.businessDate },
    ];
    if (showCustomer) base.push({ id: "customer", header: words.customer, kind: "text", value: (sale) => sale.customerName });
    base.push(
      { id: "seller", header: words.seller, kind: "text", value: (sale) => sale.sellerName },
      { id: "total", header: words.total, kind: "code", value: (sale) => formatCashAmount(sale.total) },
      { id: "paid", header: words.paidAmount, kind: "code", value: (sale) => formatCashAmount(sale.paidAmount) },
      { id: "status", header: words.status, kind: "text", value: (sale) => salesHistoryStatusLabel(sale.status, language) },
      { id: "paymentStatus", header: words.paymentStatus, kind: "text", value: (sale) => salesHistoryPaymentStatusLabel(sale.paymentStatus, language) },
    );
    return base;
  }, [words, language, showCustomer]);

  const retry = () => { setOffset(0); setAttempt((value) => value + 1); };
  const hasMore = state.name === "ready" && state.items.length < state.total;

  return (
    <Card>
      <CardText role="label">{words.title}</CardText>
      <TextField
        label={words.search}
        value={query}
        onChangeText={(value) => { setQuery(value); setOffset(0); }}
        maxLength={120}
        kind="search"
      />
      <CardText role="label">{words.filters}</CardText>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        {SALES_HISTORY_STATUS_FILTERS.map((value) => (
          <Button
            key={value}
            label={status === value ? `${words.statuses[value]} ✓` : words.statuses[value]}
            variant={status === value ? "primary" : "secondary"}
            onPress={() => { setStatus(value); setOffset(0); }}
          />
        ))}
        <Button label={words.refresh} variant="secondary" onPress={retry} />
      </View>
      {state.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {state.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: salesHistoryLoadErrorMessage(state.code, language) }} />
          <Button label={words.retry} variant="secondary" onPress={retry} fullWidth />
        </>
      ) : null}
      {state.name === "ready" && state.items.length === 0 ? (
        <CardText role="bodySmall">{query.trim() === "" && status === "all" ? words.empty : words.noMatch}</CardText>
      ) : null}
      {state.name === "ready" && state.items.length > 0 ? (
        <DataList columns={columns} rows={state.items} keyOf={(sale) => sale.id} embedded />
      ) : null}
      {hasMore ? (
        <Button
          label={words.more}
          variant="secondary"
          loading={moreBusy}
          disabled={moreBusy}
          onPress={() => { if (!moreBusy) setOffset((value) => value + PAGE_SIZE); }}
          fullWidth
        />
      ) : null}
    </Card>
  );
}
