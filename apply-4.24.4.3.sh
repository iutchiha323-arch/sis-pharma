#!/usr/bin/env bash
# SIS PHARMA — 4.24.4.3 only: add invoice-detail view to the 4.24.4.2 sales-history list.
# Read-only. Requires successful 4.24.4.2 commit and completed 4.24.1–4.24.3.
set -Eeuo pipefail
umask 077

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo 'ERROR: شغّل السكربت من داخل مستودع SIS PHARMA.'; exit 1; }
cd "$ROOT"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG="/tmp/sis-pharma-4.24.4.3-${STAMP}.log"
STAGE="$(mktemp -d /tmp/sis-pharma-42443.XXXXXX)"
PENDING_TMP=""
INSTALLED=0
SPEC_HASH="$(sha256sum docs/SPEC.md | awk '{print $1}')"

restore_on_failure() {
  local code=$?
  if [[ $code -ne 0 && $INSTALLED -eq 1 ]]; then
    echo 'إعادة الملفات المستهدفة إلى حالة HEAD لأن الفحوصات لم تكتمل...'
    git reset -q HEAD -- apps/mobile/src/SalesHistoryScreen.tsx packages/ui/test/sales-history-screen.test.ts docs/ARCHITECTURE.md 2>/dev/null || true
    for path in apps/mobile/src/SalesHistoryScreen.tsx packages/ui/test/sales-history-screen.test.ts docs/ARCHITECTURE.md; do
      if git cat-file -e "HEAD:$path" 2>/dev/null; then
        git show "HEAD:$path" > "$STAGE/restore.tmp"
        mkdir -p "$(dirname "$path")"
        cp "$STAGE/restore.tmp" "$path"
      else
        rm -f -- "$path"
      fi
    done
  fi
  if [[ $code -eq 0 ]]; then
    echo 'SUCCESS: اكتمل 4.24.4.3 (تفاصيل الفاتورة) وحُفظت بـ commit.'
  else
    echo 'STOPPED: لم تكتمل 4.24.4.3. لم يُنشأ commit.'
  fi
  echo "سجل التنفيذ: $LOG"
  [[ -z "$PENDING_TMP" ]] || rm -f -- "$PENDING_TMP"
  rm -rf -- "$STAGE"
  exit "$code"
}
trap restore_on_failure EXIT

run() {
  echo
  printf '+ '
  printf '%q ' "$@"
  echo
  timeout --signal=INT --kill-after=15s 300s "$@" 2>&1 | tee -a "$LOG"
}

# Prerequisites must be present before any file is changed.
for required in package.json pnpm-lock.yaml docs/SPEC.md docs/ARCHITECTURE.md \
  packages/core/src/sales-history.ts packages/core/src/sales-detail.ts packages/core/src/index.ts \
  packages/db/test/sales-history.test.ts packages/db/test/sales-detail.test.ts \
  packages/ui/src/sales-history.ts packages/ui/src/sales-history-screen.ts packages/ui/src/index.ts \
  packages/ui/test/sales-history-screen.test.ts apps/mobile/src/SalesHistoryScreen.tsx \
  apps/mobile/src/SalesWorkspace.tsx apps/mobile/src/SignedInScreen.tsx; do
  [[ -e "$required" ]] || { echo "ERROR: المتطلب السابق غير موجود: $required"; exit 1; }
done

grep -q '^### 4\.24\.4\.2 — mobile sales-history list and POS workspace (READ-ONLY UI)$' docs/ARCHITECTURE.md || {
  echo 'ERROR: لا يوجد توثيق 4.24.4.2؛ نفّذ القسم الثاني واحفظه بـ commit أولاً.'; exit 1;
}
grep -Fq 'Task 4.24.4.2. Read-only sales-history list.' apps/mobile/src/SalesHistoryScreen.tsx || {
  echo 'ERROR: شاشة 4.24.4.2 لا تطابق النسخة المتوقعة؛ لم نستبدلها.'; exit 1;
}
grep -Fq 'Opening an individual invoice is 4.24.4.3.' apps/mobile/src/SalesHistoryScreen.tsx || {
  echo 'ERROR: لا يبدو أن شاشة القائمة الأساسية من 4.24.4.2 موجودة.'; exit 1;
}
grep -Fq 'sales history requires either seller-scoped view or all-sales view permission' packages/ui/test/sales-history-screen.test.ts || {
  echo 'ERROR: اختبارات 4.24.4.2 لا تطابق النسخة المتوقعة.'; exit 1;
}
for marker in \
  '^### 4\.24\.1 — sales history query (CORE READ MODEL ONLY)$' \
  '^### 4\.24\.2 — individual sale detail (CORE READ MODEL ONLY)$' \
  '^### 4\.24\.3 — sales-history words and display helpers (PURE UI SUPPORT)$'; do
  grep -q "$marker" docs/ARCHITECTURE.md || { echo 'ERROR: إحدى المهام 4.24.1–4.24.3 غير موثقة.'; exit 1; }
done

grep -Fqx 'export * from "./sales-history.ts";' packages/core/src/index.ts || { echo 'ERROR: sales-history غير مصدّر من @sis/core.'; exit 1; }
grep -Fqx 'export * from "./sales-detail.ts";' packages/core/src/index.ts || { echo 'ERROR: sales-detail غير مصدّر من @sis/core.'; exit 1; }
grep -Fq 'export const HIDDEN_CELL' packages/ui/src/lists.ts || { echo 'ERROR: HIDDEN_CELL غير موجود في @sis/ui.'; exit 1; }
grep -Fq 'export const space' packages/ui/src/spacing.ts || { echo 'ERROR: رموز المسافات المركزية غير موجودة.'; exit 1; }
grep -Eq 'export (async )?function getSaleDetail' packages/core/src/sales-detail.ts || { echo 'ERROR: getSaleDetail غير موجود.'; exit 1; }
grep -Fq 'export function salesHistorySummaryRows' packages/ui/src/sales-history.ts || { echo 'ERROR: ملخص تفاصيل الفاتورة من 4.24.3 غير موجود.'; exit 1; }
grep -Fq 'export function saleDetailPaymentMethodLabel' packages/ui/src/sales-history.ts || { echo 'ERROR: تسميات طرق الدفع غير موجودة.'; exit 1; }
grep -Fq 'export function saleDetailPaymentDirectionLabel' packages/ui/src/sales-history.ts || { echo 'ERROR: تسميات اتجاه الدفعات غير موجودة.'; exit 1; }
grep -Fq 'export function saleDetailPaymentStateLabel' packages/ui/src/sales-history.ts || { echo 'ERROR: تسميات حالة الدفعات غير موجودة.'; exit 1; }

node -e 'const p=require("./package.json"); if(p.name!=="sis-pharma" || !String(p.packageManager||"").startsWith("pnpm@")) process.exit(1)' || { echo 'ERROR: جذر المستودع ليس SIS PHARMA المتوقع.'; exit 1; }
command -v node >/dev/null || { echo 'ERROR: Node.js غير موجود.'; exit 1; }
node -e 'if(Number(process.versions.node.split(".")[0])<22) process.exit(1)' || { echo 'ERROR: يلزم Node.js 22 أو أحدث.'; exit 1; }
command -v timeout >/dev/null || { echo 'ERROR: timeout غير متاح؛ أوقفنا التنفيذ.'; exit 1; }
if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); elif command -v corepack >/dev/null 2>&1; then PNPM=(corepack pnpm); else echo 'ERROR: pnpm/Corepack غير متاح.'; exit 1; fi

git status --porcelain --untracked-files=all > "$STAGE/status.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  path="${line:3}"
  case "$path" in
    apply-4.24.4.sh|apply-4.24.4.1.sh|apply-4.24.4.2.sh|apply-4.24.4.3.sh|apply-4_24_4_3.sh) ;; # Task scripts may remain untracked in the repo root.
    *) echo "ERROR: توجد تعديلات غير محفوظة خارج سكربتات المهمة: $path"; git status --short; exit 1 ;;
  esac
done < "$STAGE/status.txt"

cat > "$STAGE/SalesHistoryScreen.tsx" <<'__SIS_42442_SCREEN__'
// Task 4.24.4.3. Read-only sales-history list and individual invoice detail.
// No sale create/edit/void/refund action is available on this screen.
import { useEffect, useMemo, useState } from "react";
import { View } from "react-native";
import {
  getSaleDetail, listSales,
  type SaleDetail, type SaleDetailLine, type SaleDetailPayment,
  type SaleHistorySummary, type SaleHistoryStatusFilter,
} from "@sis/core";
import type { Storage } from "@sis/db";
import {
  SALES_HISTORY_STATUS_FILTERS,
  HIDDEN_CELL,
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
        if (active) setShowCustomer(granted.has("customers.view"));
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
  const hasMore = listState.name === "ready" && listState.items.length < listState.total;

  if (selected !== null) {
    const detail = detailState?.name === "ready" ? detailState.detail : null;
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
      paidAmount: selected.paidAmount,
      remainingAmount: selected.remainingAmount,
      paymentStatus: selected.paymentStatus,
      version: detail.version,
    }, language);
    return (
      <Card>
        <Button label={words.back} variant="secondary" onPress={() => { setSelected(null); setDetailState(null); }} fullWidth />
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
__SIS_42442_SCREEN__

cat > "$STAGE/sales-history-screen.added.ts" <<'__SIS_42443_TEST__'

// ---- 4.24.4.3: invoice detail view (appended; the earlier tests above are kept unchanged) ----
test("the list reads with search, status and paging and opens a row for detail (4.24.4.3)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /query:\s*query\.trim\(\)/);
  assert.match(source, /status,\s*limit:/);
  assert.match(source, /PAGE_SIZE\s*=\s*50/);
  assert.match(source, /onPressRow=/);
});

test("opening a row reads the invoice through getSaleDetail with the current session scope (4.24.4.3)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /getSaleDetail\s*\(/);
  assert.match(source, /pharmacyId:\s*check\.session\.pharmacyId/);
  assert.match(source, /userId:\s*check\.session\.userId/);
  assert.match(source, /selected\.id/);
  assert.doesNotMatch(source, /\b(?:createSale|updateSale|deleteSale|voidSale|refundSale)\s*\(/);
  assert.doesNotMatch(source, /\b(?:error|err|e)\.message\b/);
});

test("invoice detail shows saved line quantities, pack factors and amounts without recalculating (4.24.4.3)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  for (const field of ["lineNo", "productName", "unitName", "baseUnit", "unitQuantity", "unitFactor", "quantity", "unitPrice", "discount", "tax", "lineTotal"]) {
    assert.match(source, new RegExp(`line\\.${field}`), field);
  }
  assert.match(source, /words\.linesTitle/);
  assert.doesNotMatch(source, /\.reduce\s*\(/);
});

test("invoice detail shows persisted payment method, direction, amount, status, time and shift (4.24.4.3)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  for (const field of ["method", "direction", "amount", "status", "createdAt", "shiftId"]) {
    assert.match(source, new RegExp(`payment\\.${field}`), field);
  }
  for (const helper of ["saleDetailPaymentMethodLabel", "saleDetailPaymentDirectionLabel", "saleDetailPaymentStateLabel"]) {
    assert.match(source, new RegExp(helper), helper);
  }
  assert.match(source, /words\.paymentsTitle/);
});

test("permission-hidden catalogue values use HIDDEN_CELL and spacing uses the central tokens (4.24.4.3)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /HIDDEN_CELL/);
  assert.match(source, /space\[2\]/);
  assert.doesNotMatch(source, /gap:\s*\d/);
});

test("every word the detail view needs exists in both languages (4.24.4.3)", () => {
  const keys = ["detailTitle", "loadingDetail", "back", "retry", "linesTitle", "noLines", "paymentsTitle", "noPayments", "lineNo", "product", "unit", "baseUnit",
    "unitQuantity", "unitFactor", "baseQuantity", "unitPrice", "lineDiscount", "lineTax", "lineTotal", "method", "direction", "amount", "paymentState", "createdAt", "shift"];
  for (const language of ["ar", "en"] as const) {
    const words = salesHistoryWords(language) as unknown as Record<string, unknown>;
    for (const key of keys) assert.ok(typeof words[key] === "string" && (words[key] as string).trim() !== "", `${language}:${key}`);
  }
});
__SIS_42443_TEST__

# Keep every earlier test: append the new ones to the committed file instead of replacing it.
git show HEAD:packages/ui/test/sales-history-screen.test.ts > "$STAGE/sales-history-screen.test.ts"
grep -Fq '4.24.4.3: invoice detail view' "$STAGE/sales-history-screen.test.ts" && { echo 'ERROR: اختبارات 4.24.4.3 موجودة مسبقاً.'; exit 1; }
cat "$STAGE/sales-history-screen.added.ts" >> "$STAGE/sales-history-screen.test.ts"

cat > "$STAGE/architecture-section.md" <<'__SIS_42442_ARCH__'

### 4.24.4.3 — individual invoice detail view (READ-ONLY UI)
- Extends the 4.24.4.2 sales-history list so selecting a row loads the invoice through `getSaleDetail` using the active pharmacy/user scope. The core/storage layer remains authoritative for sales permissions and seller-level row visibility.
- Displays saved invoice header/totals and persisted line items: product/current catalogue label, sold unit, base unit, entered quantity, conversion factor, base quantity, unit price, line discount, line tax and stored line total. The screen does not recalculate totals.
- Displays persisted payment rows including method, direction, retained amount, status, timestamp and shift ID. Values hidden by catalogue permission use `HIDDEN_CELL`, never 0 or an empty cell. It does not infer a debt/account state or invent a missing payment record.
- Detail errors use fixed bilingual messages; raw exception text is not displayed. Back navigation returns to the list filters/page in the same screen state.
- Keeps all earlier tests in `sales-history-screen.test.ts` and appends detail-view tests (scope, line fields, payment fields, hidden catalogue cells, bilingual words). No sale mutation, schema change, permission-policy change, or `docs/SPEC.md` modification.
__SIS_42442_ARCH__

# Rebuild the architecture file by appending only the new .3 section.
git show HEAD:docs/ARCHITECTURE.md > "$STAGE/architecture.base.md"
cp "$STAGE/architecture.base.md" "$STAGE/architecture.md"
if grep -q '^### 4\.24\.4\.3 — individual invoice detail view (READ-ONLY UI)$' "$STAGE/architecture.md"; then
  echo 'ERROR: توثيق 4.24.4.3 موجود مسبقاً؛ لا حاجة لإعادة التنفيذ.'; exit 1
fi
cat "$STAGE/architecture-section.md" >> "$STAGE/architecture.md"

# Replace the screen and append to the test/architecture files from the committed 4.24.4.2 task.
for pair in \
  "$STAGE/SalesHistoryScreen.tsx:apps/mobile/src/SalesHistoryScreen.tsx" \
  "$STAGE/sales-history-screen.test.ts:packages/ui/test/sales-history-screen.test.ts" \
  "$STAGE/architecture.md:docs/ARCHITECTURE.md"; do
  src="${pair%%:*}"; dest="${pair#*:}"
  if [[ ! -f "$dest" ]]; then echo "ERROR: الملف الهدف مفقود: $dest"; exit 1; fi
  case "$dest" in
    apps/mobile/src/SalesHistoryScreen.tsx) marker='Task 4.24.4.2. Read-only sales-history list.' ;;
    packages/ui/test/sales-history-screen.test.ts) marker='sales history requires either seller-scoped view or all-sales view permission' ;;
    docs/ARCHITECTURE.md) marker='### 4.24.4.2 — mobile sales-history list and POS workspace (READ-ONLY UI)' ;;
  esac
  grep -Fq "$marker" "$dest" || { echo "ERROR: لا توجد علامة القسم الأول في $dest"; exit 1; }
done

install_file() {
  src="$1"; dest="$2"
  PENDING_TMP="$(mktemp "${dest}.sis-42443.XXXXXX")"
  cp "$src" "$PENDING_TMP"
  chmod 644 "$PENDING_TMP"
  mv "$PENDING_TMP" "$dest"
  PENDING_TMP=""
}
INSTALLED=1
install_file "$STAGE/SalesHistoryScreen.tsx" apps/mobile/src/SalesHistoryScreen.tsx
install_file "$STAGE/sales-history-screen.test.ts" packages/ui/test/sales-history-screen.test.ts
install_file "$STAGE/architecture.md" docs/ARCHITECTURE.md

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: docs/SPEC.md تغيّر.'; exit 1; }
git diff --check

# Focused tests followed by full relevant package tests/typechecks. No background processes.
run node --experimental-strip-types --test packages/ui/test/sales-history-screen.test.ts
run node --experimental-strip-types --test packages/db/test/sales-history.test.ts packages/db/test/sales-detail.test.ts
run "${PNPM[@]}" --filter @sis/ui test
run "${PNPM[@]}" --filter @sis/ui typecheck
run "${PNPM[@]}" --filter @sis/core typecheck
run "${PNPM[@]}" --filter @sis/db typecheck
run "${PNPM[@]}" --filter @sis/mobile typecheck
run git diff --check

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: docs/SPEC.md تغيّر أثناء الفحوصات.'; exit 1; }

# Verify only the detail screen, its tests and its architecture note changed.
git add apps/mobile/src/SalesHistoryScreen.tsx packages/ui/test/sales-history-screen.test.ts docs/ARCHITECTURE.md
actual="$(git diff --cached --name-only | sort)"
expected="$(printf '%s\n' apps/mobile/src/SalesHistoryScreen.tsx docs/ARCHITECTURE.md packages/ui/test/sales-history-screen.test.ts | sort)"
[[ "$actual" == "$expected" ]] || { echo 'ERROR: تغيّرت ملفات خارج نطاق 4.24.4.3:'; printf '%s\n' "$actual"; exit 1; }
git commit -m "feat(sales): add invoice detail view (4.24.4.3)"
echo 'تم حفظ 4.24.4.3. اكتملت الأجزاء الثلاثة من 4.24.4 كاملة.'
