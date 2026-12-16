#!/usr/bin/env bash
# SIS PHARMA 5.2.3: sales invoice PDF (Android share) / print dialog (Web, Windows) + the button on the invoice detail screen.
set -Eeuo pipefail

die() { printf '\nERROR: %s\n' "$*" >&2; exit 1; }
say() { printf '\n== %s\n' "$*"; }

cd "$(git rev-parse --show-toplevel 2>/dev/null)" || die 'Run inside the repository.'

SRC=packages/ui/src/sale-invoice-pdf.ts
TEST=packages/ui/test/sale-invoice-pdf.test.ts
SCREEN_TEST=packages/ui/test/sale-invoice-screen.test.ts
SCREEN=apps/mobile/src/SalesHistoryScreen.tsx
INDEX=packages/ui/src/index.ts
ARCH=docs/ARCHITECTURE.md
CHECK=docs/SALE-INVOICE-CHECKLIST.md
MOBILE=apps/mobile/package.json
MANIFEST=docs/security/dependency-review.json
DEPDOC=docs/security/DEPENDENCIES.md
LOCK=pnpm-lock.yaml
TRACKED=("$SCREEN" "$INDEX" "$ARCH" "$MOBILE" "$MANIFEST" "$DEPDOC" "$LOCK")
NEWFILES=("$SRC" "$TEST" "$SCREEN_TEST" "$CHECK")

for f in packages/ui/src/sale-invoice.ts packages/core/src/sale-invoice.ts "$SCREEN" "$INDEX" "$ARCH" "$MOBILE" "$MANIFEST" "$DEPDOC" "$LOCK" apps/mobile/src/platform.ts docs/SPEC.md scripts/deps-review.mjs; do
  [[ -f "$f" ]] || die "Missing: $f (are 5.2.1 and 5.2.2 committed?)"
done
for f in "${NEWFILES[@]}"; do
  [[ ! -e "$f" ]] || die "$f already exists (old attempt?). Check: git status"
done
[[ -z "$(git status --porcelain)" ]] || die 'Working tree is not clean (old attempt?). Commit or stash first, then run again.'
git diff --cached --quiet || die 'There are staged changes. Commit or unstage them first.'
command -v pnpm >/dev/null || die 'pnpm not found. Run: corepack enable'
command -v python3 >/dev/null || die 'python3 not found.'

SPEC_BEFORE="$(sha256sum docs/SPEC.md | awk '{print $1}')"
TMP="$(mktemp -d)"
DONE=0
rollback() {
  local code=$?
  rm -rf "$TMP"
  [[ "$DONE" -eq 1 ]] && return
  git reset -q 2>/dev/null || true
  git checkout -q -- "${TRACKED[@]}" 2>/dev/null || true
  rm -f "${NEWFILES[@]}"
  echo "Failed (exit $code): 5.2.3 changes were rolled back. No commit was made." >&2
}
trap rollback EXIT

[[ -d node_modules ]] || pnpm install --frozen-lockfile

# 1) Pure rules: sizes, platform routing, fixed bilingual words. No React Native, no file system.
cat > "$SRC" <<'TS'
// Task 5.2.3. PURE rules to turn the invoice HTML (5.2.2) into a PDF or a print dialog. The native calls arrive through `runtime`.
// Android: make a PDF file in the app cache and open the share sheet (print dialog if sharing is unavailable).
// Web and Windows (Tauri window): the print dialog, where the user picks "Save as PDF". A local file is never shared there.
import type { AppLanguage } from "./rtl.ts";

export type SaleInvoicePaper = "a4" | "receipt_80";
export type SaleInvoicePdfOutcome = "shared" | "print_dialog";

export interface SaleInvoicePdfRuntime {
  printToFile(options: { html: string; width: number; height: number }): Promise<{ uri: string }>;
  isSharingAvailable(): Promise<boolean>;
  sharePdf(uri: string): Promise<void>;
  printHtml(html: string): Promise<void>;
}

const A4 = Object.freeze({ width: 595, height: 842 });
const RECEIPT_WIDTH = 226; // 80 mm in points
const RECEIPT_MIN_HEIGHT = 400;
const RECEIPT_MAX_HEIGHT = 5000;
const RECEIPT_BASE = 300;
const RECEIPT_PER_LINE = 48;

/** Page size in points. A receipt grows with the number of lines (a bounded estimate, never a guess below the minimum). */
export function saleInvoicePageSize(paper: SaleInvoicePaper, lineCount = 0): { width: number; height: number } {
  if (paper === "a4") return { ...A4 };
  const lines = Number.isSafeInteger(lineCount) && lineCount > 0 ? lineCount : 0;
  return { width: RECEIPT_WIDTH, height: Math.min(RECEIPT_MAX_HEIGHT, Math.max(RECEIPT_MIN_HEIGHT, RECEIPT_BASE + RECEIPT_PER_LINE * lines)) };
}

const coded = (code: string): Error => Object.assign(new Error(code), { code });

/**
 * Returns what happened. Throws a coded error (`unsupported_platform`, `failed`) or the native error unchanged;
 * the caller shows only the fixed message of saleInvoiceErrorMessage, never the native text.
 */
export async function runSaleInvoicePdf(
  html: string,
  platform: string | null,
  paper: SaleInvoicePaper,
  runtime: SaleInvoicePdfRuntime,
  lineCount = 0,
): Promise<SaleInvoicePdfOutcome> {
  if (typeof html !== "string" || html.trim() === "") throw coded("failed");
  if (paper !== "a4" && paper !== "receipt_80") throw coded("failed");
  if (platform === "web" || platform === "windows") {
    await runtime.printHtml(html);
    return "print_dialog";
  }
  if (platform === "android") {
    const { width, height } = saleInvoicePageSize(paper, lineCount);
    const file = await runtime.printToFile({ html, width, height });
    if (typeof file?.uri !== "string" || file.uri === "") throw coded("failed");
    if (await runtime.isSharingAvailable()) {
      await runtime.sharePdf(file.uri);
      return "shared";
    }
    await runtime.printHtml(html);
    return "print_dialog";
  }
  throw coded("unsupported_platform");
}

const PDF_WORDS = {
  ar: { printInvoice: "طباعة / حفظ الفاتورة PDF", shareTitle: "مشاركة فاتورة البيع" },
  en: { printInvoice: "Print / save invoice as PDF", shareTitle: "Share sales invoice" },
} as const;
export function saleInvoicePdfWords(language: AppLanguage): { printInvoice: string; shareTitle: string } {
  return language === "en" ? { ...PDF_WORDS.en } : { ...PDF_WORDS.ar };
}

const ERRORS: Record<"ar" | "en", Record<string, string>> = {
  ar: {
    forbidden: "ليست لديك صلاحية طباعة المستندات.",
    not_found: "الفاتورة غير موجودة.",
    invalid_id: "معرّف الفاتورة غير صالح.",
    sale_not_completed: "لا يمكن طباعة إلا فاتورة بيع مكتملة.",
    empty_sale: "الفاتورة لا تحتوي على أصناف.",
    product_name_unavailable: "اسم صنف غير متاح، لذلك لم تُنشأ الفاتورة.",
    identity_corrupt: "بيانات الصيدلية المحفوظة غير صالحة. راجع إعدادات المستندات.",
    template_corrupt: "قالب الفاتورة المحفوظ غير صالح. راجع إعدادات المستندات.",
    unsupported_platform: "هذه المنصة لا تدعم إنشاء ملف PDF.",
    failed: "تعذّر إنشاء الفاتورة. حاول مرة أخرى.",
  },
  en: {
    forbidden: "You do not have permission to print documents.",
    not_found: "The invoice was not found.",
    invalid_id: "The invoice identifier is not valid.",
    sale_not_completed: "Only a completed sales invoice can be printed.",
    empty_sale: "The invoice has no items.",
    product_name_unavailable: "An item name is unavailable, so the invoice was not created.",
    identity_corrupt: "The saved pharmacy identity is not valid. Check the document settings.",
    template_corrupt: "The saved invoice template is not valid. Check the document settings.",
    unsupported_platform: "This platform cannot create a PDF file.",
    failed: "The invoice could not be created. Try again.",
  },
};

/** Fixed text only. An unknown code (including "__proto__") gives the generic message. */
export function saleInvoiceErrorMessage(code: unknown, language: AppLanguage): string {
  const table = ERRORS[language === "en" ? "en" : "ar"];
  return typeof code === "string" && Object.hasOwn(table, code) ? table[code]! : table["failed"]!;
}

/**
 * The code of a thrown value: its `code`, or its message when (and only when) that message is one of our fixed codes
 * (the HTML builder throws plain errors such as `empty_sale`). Native error text is never used.
 */
export function saleInvoiceErrorCodeOf(error: unknown): string {
  const known = (value: unknown): value is string => typeof value === "string" && Object.hasOwn(ERRORS.en, value);
  const code = (error as { code?: unknown } | null)?.code;
  if (known(code)) return code;
  const message = (error as { message?: unknown } | null)?.message;
  return known(message) ? message : "failed";
}

export function saleInvoiceSuccessMessage(outcome: SaleInvoicePdfOutcome, language: AppLanguage): string {
  if (outcome === "shared") return language === "en" ? "The invoice PDF is ready to share." : "ملف PDF للفاتورة جاهز للمشاركة.";
  return language === "en" ? "The print dialog is open. Choose Save as PDF to keep a file." : "فُتح حوار الطباعة. اختر «حفظ كـ PDF» للاحتفاظ بملف.";
}
TS

printf 'export * from "./sale-invoice-pdf.ts";\n' >> "$INDEX"

# 2) Tests of the pure rules.
cat > "$TEST" <<'TS'
// Task 5.2.3. PDF/print routing and fixed words.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  runSaleInvoicePdf, saleInvoiceErrorCodeOf, saleInvoiceErrorMessage, saleInvoicePageSize, saleInvoicePdfWords,
  saleInvoiceSuccessMessage, type SaleInvoicePdfRuntime,
} from "../src/sale-invoice-pdf.ts";

function runtime(overrides: Partial<SaleInvoicePdfRuntime> = {}) {
  const calls: string[] = [];
  const value: SaleInvoicePdfRuntime = {
    printToFile: async ({ width, height }) => { calls.push(`file:${width}x${height}`); return { uri: "file:///cache/invoice.pdf" }; },
    isSharingAvailable: async () => { calls.push("available"); return true; },
    sharePdf: async (uri) => { calls.push(`share:${uri}`); },
    printHtml: async () => { calls.push("print"); },
    ...overrides,
  };
  return { value, calls };
}

test("A4 is fixed; a receipt is 80 mm wide and grows with its lines inside fixed bounds", () => {
  assert.deepEqual(saleInvoicePageSize("a4", 500), { width: 595, height: 842 });
  assert.deepEqual(saleInvoicePageSize("receipt_80", 0), { width: 226, height: 400 });
  assert.deepEqual(saleInvoicePageSize("receipt_80", 10), { width: 226, height: 780 });
  assert.equal(saleInvoicePageSize("receipt_80", 100000).height, 5000);
  assert.equal(saleInvoicePageSize("receipt_80", -3).height, 400);
  assert.equal(saleInvoicePageSize("receipt_80", Number.NaN).height, 400);
});

test("Android makes a PDF file and shares it; without sharing it falls back to the print dialog", async () => {
  const first = runtime();
  assert.equal(await runSaleInvoicePdf("<html/>", "android", "a4", first.value, 2), "shared");
  assert.deepEqual(first.calls, ["file:595x842", "available", "share:file:///cache/invoice.pdf"]);
  const second = runtime({ isSharingAvailable: async () => false });
  assert.equal(await runSaleInvoicePdf("<html/>", "android", "receipt_80", second.value, 2), "print_dialog");
  assert.deepEqual(second.calls, ["file:226x400", "print"]);
});

test("Web and Windows (Tauri) use only the print dialog and never make or share a local file", async () => {
  for (const platform of ["web", "windows"]) {
    const current = runtime();
    assert.equal(await runSaleInvoicePdf("<html/>", platform, "a4", current.value), "print_dialog");
    assert.deepEqual(current.calls, ["print"]);
  }
});

test("unsupported platforms, empty HTML and a bad paper size fail without any native call", async () => {
  for (const platform of ["ios", "", null]) {
    const current = runtime();
    await assert.rejects(runSaleInvoicePdf("<html/>", platform, "a4", current.value), /unsupported_platform/);
    assert.deepEqual(current.calls, []);
  }
  const current = runtime();
  await assert.rejects(runSaleInvoicePdf("  ", "android", "a4", current.value), /failed/);
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a3" as never, current.value), /failed/);
  assert.deepEqual(current.calls, []);
});

test("native failures reach the caller; an empty file location is refused", async () => {
  const failing = runtime({ printToFile: async () => { throw new Error("native failure"); } });
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a4", failing.value), /native failure/);
  const noUri = runtime({ printToFile: async () => ({ uri: "" }) });
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a4", noUri.value), /failed/);
  const failingShare = runtime({ sharePdf: async () => { throw new Error("share cancelled"); } });
  await assert.rejects(runSaleInvoicePdf("<html/>", "android", "a4", failingShare.value), /share cancelled/);
});

test("error codes: own code, or a fixed message code, never native text", () => {
  assert.equal(saleInvoiceErrorCodeOf(Object.assign(new Error("x"), { code: "forbidden" })), "forbidden");
  assert.equal(saleInvoiceErrorCodeOf(new Error("empty_sale")), "empty_sale");
  assert.equal(saleInvoiceErrorCodeOf(new Error("native failure: /data/user/0/secret")), "failed");
  assert.equal(saleInvoiceErrorCodeOf(Object.assign(new Error("x"), { code: "__proto__" })), "failed");
  assert.equal(saleInvoiceErrorCodeOf(null), "failed");
  assert.equal(saleInvoiceErrorCodeOf("forbidden"), "failed");
});

test("Arabic/English words, error messages and success messages are complete and fixed", () => {
  for (const lang of ["ar", "en"] as const) {
    const words = saleInvoicePdfWords(lang);
    assert.ok(words.printInvoice.length > 0 && words.shareTitle.length > 0);
    for (const code of ["forbidden", "not_found", "invalid_id", "sale_not_completed", "empty_sale", "product_name_unavailable", "identity_corrupt", "template_corrupt", "unsupported_platform", "failed"]) {
      assert.ok(saleInvoiceErrorMessage(code, lang).length > 0, `${lang}:${code}`);
    }
    assert.equal(saleInvoiceErrorMessage("__proto__", lang), saleInvoiceErrorMessage("failed", lang));
    assert.equal(saleInvoiceErrorMessage("toString", lang), saleInvoiceErrorMessage("failed", lang));
    assert.equal(saleInvoiceErrorMessage(undefined, lang), saleInvoiceErrorMessage("failed", lang));
    assert.ok(saleInvoiceSuccessMessage("shared", lang).length > 0);
    assert.ok(saleInvoiceSuccessMessage("print_dialog", lang).length > 0);
  }
  assert.notEqual(saleInvoicePdfWords("ar").printInvoice, saleInvoicePdfWords("en").printInvoice);
});
TS

cat > "$SCREEN_TEST" <<'TS'
// Task 5.2.3. Source-level wiring of the invoice button (this does NOT render React Native; see docs/SALE-INVOICE-CHECKLIST.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");

test("the PDF button shows only for completed invoices and users with documents.print", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  assert.match(source, /granted\.has\("documents\.print"\)/);
  assert.match(source, /hasDocumentPrint\s*&&\s*detail\.status\s*===\s*"completed"/);
  assert.match(source, /getSaleInvoiceData\s*\(/);
  assert.match(source, /buildSaleInvoiceHtml\s*\(/);
  assert.match(source, /runSaleInvoicePdf\s*\(/);
  assert.match(source, /Sharing\.shareAsync\s*\(/);
  assert.match(source, /Print\.printToFileAsync\s*\(/);
  assert.match(source, /Print\.printAsync\s*\(/);
});

test("the handler rechecks session and permission, ignores double taps and never changes sales or stock", () => {
  const source = read("apps/mobile/src/SalesHistoryScreen.tsx");
  const start = source.indexOf("async function createInvoicePdf");
  assert.ok(start >= 0);
  const handler = source.slice(start, source.indexOf("const hasMore", start));
  assert.match(handler, /getCurrentSession\s*\(/);
  assert.match(handler, /permissionsOf\s*\(/);
  assert.match(handler, /granted\.has\("documents\.print"\)/);
  assert.match(handler, /invoiceBusyRef\.current/);
  assert.match(handler, /saleInvoiceErrorCodeOf\s*\(/);
  assert.doesNotMatch(handler, /\b(?:createSale|updateSale|voidSale|refundSale|applyStockMovement|createSaleReturn)\s*\(/);
  assert.doesNotMatch(source, /\b(?:error|err|e)\.message\b/);
});

test("5.2.3 exports its UI API and purchase invoices and returns stay out of scope", () => {
  assert.match(read("packages/ui/src/index.ts"), /export \* from "\.\/sale-invoice-pdf\.ts";/);
  const arch = read("docs/ARCHITECTURE.md");
  const section = arch.slice(arch.indexOf("### 5.2.3"));
  assert.ok(section.startsWith("### 5.2.3"));
  assert.doesNotMatch(section, /purchase invoice generation|purchase return PDF/);
});
TS

# 3) Wire the button into the read-only invoice detail screen. Every edit must find its anchor exactly once.
python3 - <<'PY'
from pathlib import Path
p = Path('apps/mobile/src/SalesHistoryScreen.tsx')
s = p.read_text()

def swap(old, new):
    global s
    if s.count(old) != 1:
        raise SystemExit(f'Anchor not found exactly once (screen changed?): {old[:70]!r}')
    s = s.replace(old, new)

swap('import { useEffect, useMemo, useState } from "react";', 'import { useEffect, useMemo, useRef, useState } from "react";')
swap('import { View } from "react-native";\n', 'import { View } from "react-native";\nimport * as Print from "expo-print";\nimport * as Sharing from "expo-sharing";\n')
swap('  getSaleDetail, listSales,\n', '  getSaleDetail, getSaleInvoiceData, listSales,\n')
swap('  SALES_HISTORY_STATUS_FILTERS,\n  HIDDEN_CELL,\n',
     '  SALES_HISTORY_STATUS_FILTERS,\n  HIDDEN_CELL,\n  buildSaleInvoiceHtml,\n  runSaleInvoicePdf,\n  saleInvoiceErrorCodeOf,\n  saleInvoiceErrorMessage,\n  saleInvoicePdfWords,\n  saleInvoiceSuccessMessage,\n')
swap('import { getCurrentSession } from "./session";\n', 'import { getCurrentSession } from "./session";\nimport { currentPlatform } from "./platform";\n')
swap('  const words = salesHistoryWords(language);\n', '  const words = salesHistoryWords(language);\n  const pdfWords = saleInvoicePdfWords(language);\n')
swap('  const [detailAttempt, setDetailAttempt] = useState(0);\n',
     '''  const [detailAttempt, setDetailAttempt] = useState(0);
  const [hasDocumentPrint, setHasDocumentPrint] = useState(false);
  const [invoiceBusy, setInvoiceBusy] = useState(false);
  const [invoiceNotice, setInvoiceNotice] = useState<{ status: "success" | "danger"; text: string } | null>(null);
  const invoiceBusyRef = useRef(false);
''')
swap('        if (active) setShowCustomer(granted.has("customers.view"));\n',
     '        if (active) {\n          setShowCustomer(granted.has("customers.view"));\n          setHasDocumentPrint(granted.has("documents.print"));\n        }\n')
swap('  const retryDetail = () => setDetailAttempt((value) => value + 1);\n',
     '''  const retryDetail = () => setDetailAttempt((value) => value + 1);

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

''')
swap('onPress={() => { setSelected(null); setDetailState(null); }} fullWidth />',
     'onPress={() => { setSelected(null); setDetailState(null); setInvoiceNotice(null); }} fullWidth />')
swap('''        {detail !== null ? (
          <>
            <View style={{ gap: space[2] }}>
''', '''        {detail !== null ? (
          <>
            {hasDocumentPrint && detail.status === "completed" ? (
              <>
                <Button label={pdfWords.printInvoice} loading={invoiceBusy} disabled={invoiceBusy}
                  onPress={() => { void createInvoicePdf(detail.id); }} fullWidth />
                <NoticeCard notice={invoiceNotice} />
              </>
            ) : null}
            <View style={{ gap: space[2] }}>
''')
p.write_text(s)
PY

# 4) Dependencies: install the versions that match this Expo SDK, then register them for review.
say 'Adding expo-print and expo-sharing (versions chosen by Expo for this SDK).'
if ! timeout 240s pnpm --filter @sis/mobile exec expo install expo-print expo-sharing; then
  say 'expo install did not finish; trying the SDK 58 range directly.'
  git checkout -q -- "$MOBILE" "$LOCK"
  timeout 240s pnpm --filter @sis/mobile add 'expo-print@~58.0.0' 'expo-sharing@~58.0.0' || die 'Could not add expo-print and expo-sharing. Check the network and try again.'
fi

node --input-type=module <<'NODE'
import fs from 'node:fs';
const pkg = JSON.parse(fs.readFileSync('apps/mobile/package.json', 'utf8'));
const manifestPath = 'docs/security/dependency-review.json';
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const reasons = {
  'expo-print': 'Creates the sales invoice PDF on Android and opens the print dialog on Web and Windows (task 5.2.3, apps/mobile/src/SalesHistoryScreen.tsx).',
  'expo-sharing': 'Opens the Android share sheet for the generated invoice PDF (task 5.2.3).',
};
for (const name of Object.keys(reasons)) {
  const spec = pkg.dependencies?.[name];
  if (typeof spec !== 'string' || !/^[~^]?58\.\d+\.\d+$/.test(spec)) throw new Error(`Unexpected range for ${name}: ${String(spec)}`);
  let installed;
  try { installed = JSON.parse(fs.readFileSync(`apps/mobile/node_modules/${name}/package.json`, 'utf8')); }
  catch { throw new Error(`${name} is not installed; cannot verify its license.`); }
  if (installed.license !== 'MIT') throw new Error(`${name} declares license ${String(installed.license)}, not MIT. Review it before continuing.`);
  if (manifest.dependencies.some((e) => e.ecosystem === 'npm' && e.name === name)) throw new Error(`${name} is already in the manifest.`);
  manifest.dependencies.push({ ecosystem: 'npm', name, specs: [spec], scope: 'runtime', license: 'MIT', reason: reasons[name] });
}
fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
console.log('Registered:', Object.keys(reasons).map((n) => `${n} ${pkg.dependencies[n]}`).join(', '));
NODE

# 5) Documentation and the manual check list.
cat >> "$ARCH" <<'MD'

### 5.2.3 — sales invoice PDF and screen button
- `packages/ui/src/sale-invoice-pdf.ts` provides `runSaleInvoicePdf`: pure routing with the native calls passed in. Android creates a PDF in the app cache with `expo-print` and opens the share sheet with `expo-sharing`; if sharing is unavailable it opens the print dialog. Web and the Windows (Tauri) window use only the print dialog, where the user chooses Save as PDF; a local file is never shared there. Other platforms fail with `unsupported_platform`. An 80 mm receipt grows with its line count inside fixed limits; A4 is fixed.
- Errors reach the screen only as fixed Arabic/English messages (`saleInvoiceErrorCodeOf` accepts a code or one of our own fixed messages; native error text is never shown).
- `apps/mobile/src/SalesHistoryScreen.tsx` shows the button only for a completed invoice and a user with `documents.print`. The handler rechecks the session and the permission, ignores a second tap while busy, reads through `getSaleInvoiceData` (5.2.1) and `buildSaleInvoiceHtml` (5.2.2), and writes nothing: no sale, payment, stock or cash row changes.
- Dependencies added and reviewed in `docs/security/dependency-review.json`: `expo-print` and `expo-sharing` (MIT). No schema change.
- Not done here: purchase invoices and return documents (5.3), receipts and vouchers (5.4). Real Android, browser and Windows output is unverified until `docs/SALE-INVOICE-CHECKLIST.md` is completed by a person. `docs/SPEC.md` is not modified.
MD

cat > "$CHECK" <<'MD'
# Sales invoice PDF check list (task 5.2.3)

STATUS: NOT RUN. Automated tests cover the routing rules, the fixed messages and the source-level wiring of the button. They do NOT render a PDF and do NOT prove how it looks on a device or browser. Record the build, the target and the result of each item before changing STATUS.

## Android
- [ ] Sign in as a cashier (`sales.view`, `products.view`, `documents.print`). Open a completed invoice and tap the PDF button; the share sheet receives a readable PDF.
- [ ] Open the PDF in a viewer: Arabic letters are joined, text runs right-to-left, and invoice number, date, quantities, prices, discounts, tax and the stored total match the invoice.
- [ ] Check A4 and 80 mm (change it in Settings > documents). On a long invoice nothing is cut off.
- [ ] Address, phone and footer follow the saved `sale_invoice` template.
- [ ] On a device with no sharing app, the print dialog opens instead.
- [ ] An account without `documents.print`: the button does not appear.

## Web browser
- [ ] The button opens the browser print dialog with the invoice. Save as PDF keeps Arabic text and the chosen paper size.

## Windows (Tauri window)
- [ ] The print dialog opens from the window; Save as PDF works for both paper sizes. If the window shows no dialog, record this as FAILED, not PASS.

## Data integrity
- [ ] After printing, the sales, payments, stock movements and cash drawer show the same numbers as before.
- [ ] A draft or void sale offers no button. A missing product name gives the fixed error, not a partial invoice.
MD

# 6) Dependency document with a bounded audit attempt, then all the checks.
say 'Recording dependency audit status (75 seconds per command).'
audit() { # $1 = output file, rest = pnpm audit args
  local out="$1"; shift
  timeout 75s pnpm audit "$@" --json > "$out" 2>/dev/null || true
  node -e 'const f=process.argv[1],fs=require("fs");try{JSON.parse(fs.readFileSync(f,"utf8"))}catch{fs.writeFileSync(f,JSON.stringify({error:{code:"AUDIT_NOT_RUN"}}))}' "$out"
}
audit "$TMP/audit-all.json"
audit "$TMP/audit-prod.json" --prod
node scripts/deps-review.mjs write-doc --date 2026-12-16 --audit-all "$TMP/audit-all.json" --audit-prod "$TMP/audit-prod.json"
pnpm check:deps

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_BEFORE" ]] || die 'docs/SPEC.md changed unexpectedly.'

say 'Typecheck (limit 360 s).'
timeout 360s pnpm -r --workspace-concurrency=1 typecheck || die 'Typecheck failed or timed out.'
say 'Tests (limit 600 s).'
timeout 600s pnpm test || die 'Tests failed or timed out.'
say 'Web export (limit 240 s).'
timeout 240s pnpm --filter @sis/mobile web:export || die 'Web export failed or timed out.'

[[ "$(sha256sum docs/SPEC.md | awk '{print $1}')" == "$SPEC_BEFORE" ]] || die 'docs/SPEC.md changed unexpectedly.'

# 7) Commit exactly this task's files.
git add -- "${TRACKED[@]}" "${NEWFILES[@]}"
git diff --cached --check || die 'Whitespace problems in the staged files.'
git diff --cached --name-only | grep -Fxq 'docs/SPEC.md' && die 'docs/SPEC.md is staged.'
git commit -q -m '5.2.3 — sale invoice PDF and print button'
DONE=1
echo "OK: 5.2.3 committed ($(git rev-parse --short HEAD))."
echo 'Manual Android / Web / Windows checks remain NOT RUN: see docs/SALE-INVOICE-CHECKLIST.md.'
