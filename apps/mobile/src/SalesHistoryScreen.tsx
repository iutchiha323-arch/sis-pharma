// Task 4.24.4.3. Read-only sales-history list and individual invoice detail.
// No sale create/edit/void/refund action is available on this screen.
import { useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";
import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import {
  getSaleDetail, getSaleInvoiceData, listSales,
  type SaleDetail, type SaleDetailLine, type SaleDetailPayment,
  type SaleHistorySummary, type SaleHistoryStatusFilter,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  SALES_HISTORY_STATUS_FILTERS,
  HIDDEN_CELL,
  buildSaleInvoiceHtml,
  runSaleInvoicePdf,
  saleInvoiceErrorCodeOf,
  saleInvoiceErrorMessage,
  saleInvoicePdfWords,
  saleInvoiceSuccessMessage,
  formatCashAmount,
  saleDetailPaymentDirectionLabel,
  saleDetailPaymentMethodLabel,
  saleDetailPaymentStateLabel,
  salesHistoryCanView,
  salesHistoryLoadErrorMessage,
  salesHistoryPaymentStatusLabel,
  salesHistoryStatusLabel,
  salesHistorySummaryRows,
  salesHistoryWords,
  space,
  type ColumnDef,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { DataList } from "./components/DataList";
import { TextField } from "./components/TextField";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";
import { currentPlatform } from "./platform";
import { SaleReturnSection } from "./SaleReturnSection";

const PAGE_SIZE = 50;

/** Saved timestamp for display only; Latin digits so numbers match the rest of the screen. */
function formatStamp(ms: number, arabic: boolean): string | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  try {
    return new Date(ms).toLocaleString(arabic ? "ar-u-nu-latn" : "en-US");
  } catch {
    return new Date(ms).toISOString();
  }
}

type ListState =
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code?: string }
  | { readonly name: "ready"; readonly items: readonly SaleHistorySummary[]; readonly total: number };
type DetailState =
  | { readonly name: "loading" }
  | { readonly name: "failed"; readonly code?: string }
  | { readonly name: "ready"; readonly detail: SaleDetail };

export function SalesHistoryScreen({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const words = salesHistoryWords(language);
  const pdfWords = saleInvoicePdfWords(language);
  const [listState, setListState] = useState<ListState>({ name: "loading" });
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<SaleHistoryStatusFilter>("all");
  const [offset, setOffset] = useState(0);
  const [listAttempt, setListAttempt] = useState(0);
  const [moreBusy, setMoreBusy] = useState(false);
  const [showCustomer, setShowCustomer] = useState(false);
  const [selected, setSelected] = useState<SaleHistorySummary | null>(null);
  const [detailState, setDetailState] = useState<DetailState | null>(null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [hasDocumentPrint, setHasDocumentPrint] = useState(false);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [invoiceNotice, setInvoiceNotice] = useState<{ status: "success" | "danger"; text: string } | null>(null);
  const invoiceBusyRef = useRef(false);

  // Read the current page. Core/storage enforce seller row scope and table permissions again.
  useEffect(() => {
    let active = true;
    if (offset === 0) setListState({ name: "loading" });
    setMoreBusy(offset > 0);
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) {
          if (active) setListState({ name: "failed", code: "forbidden" });
          return;
        }
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const granted = await storage.permissionsOf(scope.pharmacyId, scope.userId);
        if (!salesHistoryCanView(granted)) {
          if (active) setListState({ name: "failed", code: "forbidden" });
          return;
        }
        if (active) {
          setShowCustomer(granted.has("customers.view"));
          setHasDocumentPrint(granted.has("documents.print"));
        }
        const page = await listSales(storage, scope, {
          query: query.trim(), status, limit: PAGE_SIZE, offset,
        });
        if (!active) return;
        setListState((previous) => ({
          name: "ready",
          items: offset === 0 ? page.items : previous.name === "ready" ? [...previous.items, ...page.items] : page.items,
          total: page.total,
        }));
      } catch (error) {
        if (!active) return;
        const code = (error as { code?: unknown } | null)?.code;
        setListState({ name: "failed", ...(typeof code === "string" ? { code } : {}) });
      } finally {
        if (active) setMoreBusy(false);
      }
    })();
    return () => { active = false; };
  }, [storage, query, status, offset, listAttempt]);

  // Read a selected invoice on demand; the core checks sales.view/sales.view_all and seller scope.
  useEffect(() => {
    if (selected === null) {
      setDetailState(null);
      return undefined;
    }
    let active = true;
    setDetailState({ name: "loading" });
    void (async () => {
      try {
        const check = await getCurrentSession(storage);
        if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
        const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
        const detail = await getSaleDetail(storage, scope, selected.id);
        if (active) setDetailState({ name: "ready", detail });
      } catch (error) {
        if (!active) return;
        const code = (error as { code?: unknown } | null)?.code;
        setDetailState({ name: "failed", ...(typeof code === "string" ? { code } : {}) });
      }
    })();
    return () => { active = false; };
  }, [storage, selected?.id, detailAttempt]);

  const columns = useMemo<readonly ColumnDef<SaleHistorySummary>[]>(() => {
    const base: ColumnDef<SaleHistorySummary>[] = [
      { id: "invoiceNo", header: words.invoiceNo, kind: "code", value: (sale) => sale.invoiceNo, primary: true, weight: 2 },
      { id: "businessDate", header: words.businessDate, kind: "code", value: (sale) => sale.businessDate },
    ];
    if (showCustomer) base.push({ id: "customer", header: words.customer, kind: "text", value: (sale) => sale.customerName });
    base.push(
      { id: "seller", header: words.seller, kind: "text", value: (sale) => sale.sellerName },
      { id: "total", header: words.total, kind: "code", value: (sale) => formatCashAmount(sale.total) },
      { id: "returned", header: words.returnedAmount, kind: "code", value: (sale) => formatCashAmount(sale.returnedAmount) },
      { id: "paid", header: words.paidAmount, kind: "code", value: (sale) => formatCashAmount(sale.paidAmount) },
      { id: "status", header: words.status, kind: "text", value: (sale) => salesHistoryStatusLabel(sale.status, language) },
      { id: "paymentStatus", header: words.paymentStatus, kind: "text", value: (sale) => salesHistoryPaymentStatusLabel(sale.paymentStatus, language) },
    );
    return base;
  }, [words, language, showCustomer]);

  const lineColumns = useMemo<readonly ColumnDef<SaleDetailLine>[]>(() => [
    { id: "lineNo", header: words.lineNo, kind: "number", value: (line) => line.lineNo },
    { id: "product", header: words.product, kind: "text", value: (line) => line.productName ?? HIDDEN_CELL, primary: true, weight: 2 },
    { id: "unit", header: words.unit, kind: "text", value: (line) => line.unitName ?? HIDDEN_CELL },
    { id: "baseUnit", header: words.baseUnit, kind: "text", value: (line) => line.baseUnit ?? HIDDEN_CELL },
    { id: "unitQuantity", header: words.unitQuantity, kind: "number", value: (line) => line.unitQuantity },
    { id: "unitFactor", header: words.unitFactor, kind: "number", value: (line) => line.unitFactor },
    { id: "quantity", header: words.baseQuantity, kind: "number", value: (line) => line.quantity },
    { id: "unitPrice", header: words.unitPrice, kind: "code", value: (line) => formatCashAmount(line.unitPrice) },
    { id: "discount", header: words.lineDiscount, kind: "code", value: (line) => formatCashAmount(line.discount) },
    { id: "tax", header: words.lineTax, kind: "code", value: (line) => formatCashAmount(line.tax) },
    { id: "lineTotal", header: words.lineTotal, kind: "code", value: (line) => formatCashAmount(line.lineTotal) },
  ], [words]);

  const paymentColumns = useMemo<readonly ColumnDef<SaleDetailPayment>[]>(() => [
    { id: "method", header: words.method, kind: "text", value: (payment) => saleDetailPaymentMethodLabel(payment.method, language), primary: true },
    { id: "direction", header: words.direction, kind: "text", value: (payment) => saleDetailPaymentDirectionLabel(payment.direction, language) },
    { id: "amount", header: words.amount, kind: "code", value: (payment) => formatCashAmount(payment.amount) },
    { id: "status", header: words.paymentState, kind: "text", value: (payment) => saleDetailPaymentStateLabel(payment.status, language) },
    { id: "createdAt", header: words.createdAt, kind: "code", value: (payment) => formatStamp(payment.createdAt, language === "ar") },
    { id: "shift", header: words.shift, kind: "code", value: (payment) => payment.shiftId },
  ], [words, language]);

  const retryList = () => { setOffset(0); setListAttempt((value) => value + 1); };
  const retryDetail = () => setDetailAttempt((value) => value + 1);

  // Task 5.2.3. Read-only: rechecks the session and documents.print, then builds the invoice and hands it to the platform. Writes nothing.
  async function createInvoicePdf(saleId: string): Promise<void> {
    if (invoiceBusyRef.current) return;
    invoiceBusyRef.current = true;
    setInvoiceBusy(true);
    setInvoiceNotice(null);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const granted = await storage.permissionsOf(scope.pharmacyId, scope.userId);
      if (!granted.has("documents.print")) throw Object.assign(new Error("forbidden"), { code: "forbidden" });
      const data = await getSaleInvoiceData(storage, scope, saleId);
      const html = buildSaleInvoiceHtml(data, language);
      const outcome = await runSaleInvoicePdf(html, currentPlatform, data.template.paperSize, {
        printToFile: (options) => Print.printToFileAsync(options),
        isSharingAvailable: () => Sharing.isAvailableAsync(),
        sharePdf: (uri) => Sharing.shareAsync(uri, { mimeType: "application/pdf", dialogTitle: pdfWords.shareTitle }),
        printHtml: (value) => Print.printAsync({ html: value }),
      }, data.sale.lines.length);
      setInvoiceNotice({ status: "success", text: saleInvoiceSuccessMessage(outcome, language) });
    } catch (error) {
      setInvoiceNotice({ status: "danger", text: saleInvoiceErrorMessage(saleInvoiceErrorCodeOf(error), language) });
    } finally {
      invoiceBusyRef.current = false;
      setInvoiceBusy(false);
    }
  }

  const hasMore = listState.name === "ready" && listState.items.length < listState.total;

  if (selected !== null) {
    const detail = detailState?.name === "ready" ? detailState.detail : null;
    const selectedSummary = listState.name === "ready" ? listState.items.find((row) => row.id === selected.id) ?? selected : selected;
    const summaryRows = detail === null ? [] : salesHistorySummaryRows({
      invoiceNo: detail.invoiceNo,
      businessDate: detail.businessDate,
      customerName: detail.customerName,
      sellerName: detail.sellerName ?? "",
      subtotal: detail.subtotal,
      discount: detail.discount,
      tax: detail.tax,
      total: detail.total,
      status: detail.status,
      lineCount: detail.lines.length,
      // Paid/remaining figures are read from the list read-model; never reconstructed in the UI.
      paidAmount: selectedSummary.paidAmount,
      remainingAmount: selectedSummary.remainingAmount,
      returnedAmount: selectedSummary.returnedAmount,
      paymentStatus: selectedSummary.paymentStatus,
      version: detail.version,
    }, language);
    return (
      <Card>
        <Button label={words.back} variant="secondary" onPress={() => { setSelected(null); setDetailState(null); setInvoiceNotice(null); }} fullWidth />
        <CardText role="label">{words.detailTitle}</CardText>
        {detailState?.name === "loading" || detailState === null ? <CardText role="bodySmall">{words.loadingDetail}</CardText> : null}
        {detailState?.name === "failed" ? (
          <>
            <NoticeCard notice={{ status: "danger", text: salesHistoryLoadErrorMessage(detailState.code, language) }} />
            <Button label={words.retry} variant="secondary" onPress={retryDetail} fullWidth />
          </>
        ) : null}
        {detail !== null ? (
          <>
            {hasDocumentPrint && detail.status === "completed" ? (
              <>
                <Button label={pdfWords.printInvoice} loading={invoiceBusy} disabled={invoiceBusy}
                  onPress={() => { void createInvoicePdf(detail.id); }} fullWidth />
                <NoticeCard notice={invoiceNotice} />
              </>
            ) : null}
            <View style={{ gap: space[2] }}>
              {summaryRows.map((row) => (
                <View key={row.key} style={{ gap: space[1] }}>
                  <CardText role="label">{row.label}</CardText>
                  <CardText>{row.value}</CardText>
                </View>
              ))}
            </View>
            <CardText role="label">{words.linesTitle}</CardText>
            {detail.lines.length === 0
              ? <CardText role="bodySmall">{words.noLines}</CardText>
              : <DataList columns={lineColumns} rows={detail.lines} keyOf={(line) => line.id} embedded />}
            <CardText role="label">{words.paymentsTitle}</CardText>
            {detail.payments.length === 0
              ? <CardText role="bodySmall">{words.noPayments}</CardText>
              : <DataList columns={paymentColumns} rows={detail.payments} keyOf={(payment) => payment.id} embedded />}
            <SaleReturnSection
              storage={storage}
              saleId={detail.id}
              saleLines={detail.lines}
              onCompleted={() => { retryList(); retryDetail(); }}
            />
          </>
        ) : null}
      </Card>
    );
  }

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
        <Button label={words.refresh} variant="secondary" onPress={retryList} />
      </View>
      {listState.name === "loading" ? <CardText role="bodySmall">{words.loading}</CardText> : null}
      {listState.name === "failed" ? (
        <>
          <NoticeCard notice={{ status: "danger", text: salesHistoryLoadErrorMessage(listState.code, language) }} />
          <Button label={words.retry} variant="secondary" onPress={retryList} fullWidth />
        </>
      ) : null}
      {listState.name === "ready" && listState.items.length === 0 ? (
        <CardText role="bodySmall">{query.trim() === "" && status === "all" ? words.empty : words.noMatch}</CardText>
      ) : null}
      {listState.name === "ready" && listState.items.length > 0 ? (
        <DataList columns={columns} rows={listState.items} keyOf={(sale) => sale.id} onPressRow={(sale) => setSelected(sale)} embedded />
      ) : null}
      {hasMore ? (
        <Button label={words.more} variant="secondary" loading={moreBusy} disabled={moreBusy}
          onPress={() => { if (!moreBusy) setOffset((value) => value + PAGE_SIZE); }} fullWidth />
      ) : null}
    </Card>
  );
}
