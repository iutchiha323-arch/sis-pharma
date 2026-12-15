#!/usr/bin/env bash
# SIS PHARMA — 4.24.4.2 only: mobile sales-history list, POS workspace and navigation entry.
# Depends on 4.24.4.1. Invoice details are deliberately deferred to 4.24.4.3.
set -Eeuo pipefail
umask 077

ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo 'ERROR: شغّل السكربت من داخل مستودع SIS PHARMA (Git).'; exit 1; }
cd "$ROOT"
STAMP="$(date +%Y%m%d-%H%M%S)"
LOG="/tmp/sis-pharma-4.24.4.2-${STAMP}.log"
STAGE="$(mktemp -d /tmp/sis-pharma-42442.XXXXXX)"
PENDING_TMP=""
INSTALLED=0
SPEC_HASH=""
TARGETS=(apps/mobile/src/SalesHistoryScreen.tsx apps/mobile/src/SalesWorkspace.tsx apps/mobile/src/SignedInScreen.tsx packages/ui/test/sales-history-screen.test.ts packages/ui/test/pos-screen.test.ts docs/ARCHITECTURE.md)

restore_on_failure() {
  local code=$?
  if [[ $code -ne 0 && $INSTALLED -eq 1 ]]; then
    echo 'إرجاع ملفات القسم 4.24.4.2 إلى حالة HEAD بسبب فشل الفحوصات...'
    git reset -q HEAD -- "${TARGETS[@]}" 2>/dev/null || true
    for path in "${TARGETS[@]}"; do
      if git cat-file -e "HEAD:$path" 2>/dev/null; then
        git show "HEAD:$path" > "$STAGE/restore.tmp"
        mkdir -p "$(dirname "$path")"
        cp "$STAGE/restore.tmp" "$path"
      else
        rm -f -- "$path"
      fi
    done
  fi
  if [[ $code -eq 0 ]]; then echo 'SUCCESS: اكتمل 4.24.4.2 (قائمة المبيعات وربطها بنقطة البيع) وحُفظت بـ commit.';
  else echo 'STOPPED: لم تكتمل 4.24.4.2. لم يُنشأ commit.'; fi
  echo "سجل التنفيذ: $LOG"
  [[ -z "$PENDING_TMP" ]] || rm -f -- "$PENDING_TMP"
  rm -rf -- "$STAGE"
  exit "$code"
}
trap restore_on_failure EXIT

run() {
  echo; printf '+ '; printf '%q ' "$@"; echo
  timeout --signal=INT --kill-after=15s 300s "$@" 2>&1 | tee -a "$LOG"
}

for required in package.json pnpm-lock.yaml docs/SPEC.md docs/ARCHITECTURE.md packages/core/src/sales-history.ts packages/core/src/sales-detail.ts packages/ui/src/sales-history.ts packages/ui/src/sales-history-screen.ts packages/ui/src/index.ts packages/ui/test/sales-history-screen.test.ts packages/ui/test/pos-screen.test.ts apps/mobile/src/PosScreen.tsx apps/mobile/src/SignedInScreen.tsx apps/mobile/src/components/DataList.tsx apps/mobile/src/components/TextField.tsx; do
  [[ -e "$required" ]] || { echo "ERROR: الملف المطلوب غير موجود: $required"; exit 1; }
done
grep -q '^### 4\.24\.4\.1 — sales-history UI access helpers (PURE UI SUPPORT)$' docs/ARCHITECTURE.md || { echo 'ERROR: نفّذ 4.24.4.1 أولاً.'; exit 1; }
grep -Fqx 'export * from "./sales-history-screen.ts";' packages/ui/src/index.ts || { echo 'ERROR: مساعدات 4.24.4.1 غير مصدّرة.'; exit 1; }
grep -Fq 'sales history requires either seller-scoped view or all-sales view permission' packages/ui/test/sales-history-screen.test.ts || { echo 'ERROR: اختبارات أساس 4.24.4.1 غير موجودة.'; exit 1; }
for marker in '^### 4\.24\.1 — sales history query (CORE READ MODEL ONLY)$' '^### 4\.24\.2 — individual sale detail (CORE READ MODEL ONLY)$' '^### 4\.24\.3 — sales-history words and display helpers (PURE UI SUPPORT)$'; do
  grep -q "$marker" docs/ARCHITECTURE.md || { echo 'ERROR: إحدى المهام السابقة 4.24.1–4.24.3 غير موثقة.'; exit 1; }
done
if grep -q '^### 4\.24\.4\.2 ' docs/ARCHITECTURE.md; then echo 'ERROR: القسم 4.24.4.2 مسجل مسبقاً.'; exit 1; fi

node -e 'const p=require("./package.json"); if(p.name!=="sis-pharma" || !String(p.packageManager||"").startsWith("pnpm@")) process.exit(1)' || { echo 'ERROR: جذر المستودع غير متوقع.'; exit 1; }
command -v node >/dev/null || { echo 'ERROR: Node.js غير موجود.'; exit 1; }
node -e 'if(Number(process.versions.node.split(".")[0])<22) process.exit(1)' || { echo 'ERROR: يلزم Node.js 22 أو أحدث.'; exit 1; }
command -v timeout >/dev/null || { echo 'ERROR: timeout غير متاح.'; exit 1; }
command -v python3 >/dev/null || { echo 'ERROR: python3 غير موجود.'; exit 1; }
if command -v pnpm >/dev/null 2>&1; then PNPM=(pnpm); elif command -v corepack >/dev/null 2>&1; then PNPM=(corepack pnpm); else echo 'ERROR: pnpm/Corepack غير متاح.'; exit 1; fi
SPEC_HASH="$(sha256sum docs/SPEC.md | awk '{print $1}')"

# المسموح فقط: سكربتات apply-*.sh غير المتتبعة (مهما كان شكل اسم هذا الملف). أي تغيير آخر يوقف التنفيذ.
git status --porcelain --untracked-files=all > "$STAGE/status.txt"
while IFS= read -r line; do
  [[ -z "$line" ]] && continue
  code="${line:0:2}"
  path="${line:3}"
  if [[ "$code" == '??' && "$path" == apply-*.sh && "$path" != */* ]]; then continue; fi
  echo "ERROR: توجد تغييرات أخرى غير محفوظة: $path"; exit 1
done < "$STAGE/status.txt"
for path in apps/mobile/src/SalesHistoryScreen.tsx apps/mobile/src/SalesWorkspace.tsx; do
  [[ ! -e "$path" ]] || { echo "ERROR: الملف موجود قبل تنفيذ القسم الثاني: $path"; exit 1; }
done

cat > "$STAGE/SalesHistoryScreen.tsx" <<'__SIS_42442_SCREEN__'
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
__SIS_42442_SCREEN__

cat > "$STAGE/SalesWorkspace.tsx" <<'__SIS_42442_WORKSPACE__'
// Task 4.24.4.2. POS and read-only sales-history tabs. POS stays mounted so switching tabs does not discard its in-memory cart.
import { useState } from "react";
import { View } from "react-native";
import { posScreenWords, salesHistoryWords, space } from "@sis/ui";
import type { Storage } from "@sis/db";
import { useLanguage } from "./language";
import { Button } from "./components/Button";
import { PosScreen } from "./PosScreen";
import { SalesHistoryScreen } from "./SalesHistoryScreen";

type Panel = "pos" | "history";

export function SalesWorkspace({ storage }: { readonly storage: Storage }) {
  const { language } = useLanguage();
  const [panel, setPanel] = useState<Panel>("pos");
  const posWords = posScreenWords(language);
  const historyWords = salesHistoryWords(language);

  return (
    <View style={{ gap: space[3] }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space[2] }}>
        <Button label={panel === "pos" ? `${posWords.title} ✓` : posWords.title}
          variant={panel === "pos" ? "primary" : "secondary"} onPress={() => setPanel("pos")} />
        <Button label={panel === "history" ? `${historyWords.title} ✓` : historyWords.title}
          variant={panel === "history" ? "primary" : "secondary"} onPress={() => setPanel("history")} />
      </View>
      <View style={{ display: panel === "pos" ? "flex" : "none" }}>
        <PosScreen storage={storage} />
      </View>
      {panel === "history" ? <SalesHistoryScreen storage={storage} /> : null}
    </View>
  );
}
__SIS_42442_WORKSPACE__

# اختبارات جديدة تُضاف في نهاية ملف الاختبار الحالي (لا يُستبدل الملف، فتبقى اختبارات 4.24.4.1 كما هي).
git show HEAD:packages/ui/test/sales-history-screen.test.ts > "$STAGE/sales-history-screen.test.ts"
cat >> "$STAGE/sales-history-screen.test.ts" <<'__SIS_42442_TEST__'

test("mobile history screen reads through core and exposes no sale mutation path (4.24.4.2)", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /listSales\s*\(/);
  assert.match(source, /getCurrentSession\s*\(/);
  assert.match(source, /salesHistoryCanView\s*\(/);
  assert.match(source, /<DataList/);
  assert.doesNotMatch(source, /\b(?:createSale|updateSale|deleteSale|voidSale|refundSale)\s*\(/);
  assert.doesNotMatch(source, /\b(?:error|err|e)\.message\b/);
});

test("sales workspace keeps the point-of-sale component mounted when history is selected (4.24.4.2)", () => {
  const source = read("apps/mobile/src/SalesWorkspace.tsx");
  assert.match(source, /<PosScreen storage=\{storage\} \/>/);
  assert.match(source, /display:\s*panel\s*===\s*"pos"\s*\?\s*"flex"\s*:\s*"none"/);
  assert.match(source, /<SalesHistoryScreen storage=\{storage\} \/>/);
});
__SIS_42442_TEST__

# SignedInScreen: يوجّه قسم المبيعات إلى SalesWorkspace
git show HEAD:apps/mobile/src/SignedInScreen.tsx > "$STAGE/SignedInScreen.tsx"
python3 - "$STAGE/SignedInScreen.tsx" <<'__SIS_PATCH_SIGNED__'
from pathlib import Path
import sys
p = Path(sys.argv[1])
s = p.read_text()
old_import = 'import { PosScreen } from "./PosScreen";'
new_import = 'import { SalesWorkspace } from "./SalesWorkspace";'
old_view = '<PosScreen storage={storage} />'
new_view = '<SalesWorkspace storage={storage} />'
if s.count(old_import) != 1 or s.count(old_view) != 1:
    raise SystemExit("ERROR: بنية SignedInScreen لا تطابق نقطة الربط المتوقعة؛ لم نعدّل الملف.")
p.write_text(s.replace(old_import, new_import).replace(old_view, new_view))
__SIS_PATCH_SIGNED__

# اختبار 4.22 القديم كان يشترط أن يستورد SignedInScreen شاشة PosScreen مباشرة؛ نحدّثه ليتبع الربط الجديد عبر SalesWorkspace.
git show HEAD:packages/ui/test/pos-screen.test.ts > "$STAGE/pos-screen.test.ts"
python3 - "$STAGE/pos-screen.test.ts" <<'__SIS_PATCH_POSTEST__'
from pathlib import Path
import sys
p = Path(sys.argv[1])
s = p.read_text()
old1 = 'assert.match(s, /import \\{ PosScreen \\} from "\\.\\/PosScreen";/);'
old2 = 'assert.match(s, /<PosScreen storage=\\{storage\\} \\/>/);'
new1 = 'assert.match(s, /import \\{ SalesWorkspace \\} from "\\.\\/SalesWorkspace";/);'
new2 = ('assert.match(s, /<SalesWorkspace storage=\\{storage\\} \\/>/);\n'
        '  const workspace = app("SalesWorkspace.tsx");\n'
        '  assert.match(workspace, /import \\{ PosScreen \\} from "\\.\\/PosScreen";/);\n'
        '  assert.match(workspace, /<PosScreen storage=\\{storage\\} \\/>/);')
if s.count(old1) != 1 or s.count(old2) != 1:
    raise SystemExit("ERROR: بنية pos-screen.test.ts لا تطابق المتوقع؛ لم نعدّل الملف.")
p.write_text(s.replace(old1, new1).replace(old2, new2))
__SIS_PATCH_POSTEST__

git show HEAD:docs/ARCHITECTURE.md > "$STAGE/architecture.md"
cat >> "$STAGE/architecture.md" <<'__SIS_42442_ARCH__'

### 4.24.4.2 — mobile sales-history list and POS workspace (READ-ONLY UI)
- Adds `apps/mobile/src/SalesHistoryScreen.tsx`, a read-only list backed by `listSales` from `@sis/core`, with invoice/customer/seller search, sale-status filters, refresh, and 50-row paging. The core/storage layer remains responsible for seller-level row visibility and permission enforcement.
- Customer names/column are shown only when the current session has `customers.view`. Error messages use fixed bilingual words; raw exception text is never rendered.
- Adds `SalesWorkspace.tsx` with tabs for point of sale and sales history. The POS component stays mounted while history is selected, preserving the in-memory cart when switching tabs. `SignedInScreen.tsx` now routes the existing sales section to this workspace, and the 4.22 navigation test in `pos-screen.test.ts` follows that routing.
- The list has no sale creation, edit, void, refund or invoice-detail action. Individual invoice detail is deferred to 4.24.4.3. No database/schema, permissions, core business logic or `docs/SPEC.md` changes.
__SIS_42442_ARCH__

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: بصمة docs/SPEC.md تغيّرت قبل التعديل.'; exit 1; }

install_file() {
  local src="$1" dest="$2"
  PENDING_TMP="$(mktemp "${dest}.sis-42442.XXXXXX")"
  cp "$src" "$PENDING_TMP"
  mv "$PENDING_TMP" "$dest"
  PENDING_TMP=""
}
INSTALLED=1
install_file "$STAGE/SalesHistoryScreen.tsx" apps/mobile/src/SalesHistoryScreen.tsx
install_file "$STAGE/SalesWorkspace.tsx" apps/mobile/src/SalesWorkspace.tsx
install_file "$STAGE/SignedInScreen.tsx" apps/mobile/src/SignedInScreen.tsx
install_file "$STAGE/sales-history-screen.test.ts" packages/ui/test/sales-history-screen.test.ts
install_file "$STAGE/pos-screen.test.ts" packages/ui/test/pos-screen.test.ts
install_file "$STAGE/architecture.md" docs/ARCHITECTURE.md

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: docs/SPEC.md تغيّر.'; exit 1; }
git diff --check
run node --experimental-strip-types --test packages/ui/test/sales-history-screen.test.ts packages/ui/test/pos-screen.test.ts
run "${PNPM[@]}" --filter @sis/ui test
run "${PNPM[@]}" --filter @sis/ui typecheck
run "${PNPM[@]}" --filter @sis/core typecheck
run "${PNPM[@]}" --filter @sis/db typecheck
run "${PNPM[@]}" --filter @sis/mobile typecheck
run git diff --check
[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_HASH" ]] || { echo 'ERROR: docs/SPEC.md تغيّر أثناء الفحوصات.'; exit 1; }

git add "${TARGETS[@]}"
actual="$(git diff --cached --name-only | sort)"
expected="$(printf '%s\n' "${TARGETS[@]}" | sort)"
[[ "$actual" == "$expected" ]] || { echo 'ERROR: تغيّرت ملفات خارج نطاق 4.24.4.2:'; printf '%s\n' "$actual"; exit 1; }
git commit -q -m "feat(sales): add mobile sales history list and workspace (4.24.4.2)"
echo 'تم حفظ 4.24.4.2. انتقل إلى 4.24.4.3 فقط بعد نجاح هذا السكربت.'
