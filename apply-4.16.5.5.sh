#!/usr/bin/env bash
# Task 4.16.5.5: converting an approved purchase request into a draft purchase order (a price for every line), the "Convert" button on the request details,
# and the wiring of the list section (the section was already mounted in SignedInScreen by 4.16.5.2: that file is NOT changed, a test checks it).
# The core and the database are NOT changed. Safe to run twice. It never exits your terminal: run it with `bash`, as the paste block does.
set -euo pipefail

ROOT="$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
cd "$ROOT"
need() { [ -f "$1" ] || { echo "ERROR: $1 not found. $2"; exit 1; }; }
need packages/core/src/purchase-orders.ts "Finish and commit 4.16.3 first."
need packages/ui/src/purchase-doc-form.ts "Finish and commit 4.16.5.4 first."
need apps/mobile/src/PurchaseDocForm.tsx "Finish and commit 4.16.5.4 first."
need apps/mobile/src/PurchaseDocDetails.tsx "Finish and commit 4.16.5.3 first."
need apps/mobile/src/PurchaseDocsSection.tsx "Finish and commit 4.16.5.2 first."
need packages/ui/src/index.ts "Are you in the repo root?"
echo "== writing files"
cat > packages/ui/src/purchase-convert.ts <<'SIS_4_16_5_5_FILE_0_EOF'
// Task 4.16.5.5. Converting an APPROVED purchase request into a draft purchase order: its words (Arabic and English), the form values
// (one price for every line of the request), how typed text becomes the values the core takes, and which field an error belongs to.
// Pure: nothing here reads the database, the clock or the permissions. The core (convertRequestToOrder) checks every rule again.
import { parseWholeNumber } from "./product-form.ts";
import type { PurchaseFormSource } from "./purchase-doc-form.ts";
import type { AppLanguage } from "./rtl.ts";

const AR = {
  title: "تحويل الطلب إلى أمر شراء",
  note: "يُنشأ أمر شراء مسودة بأسطر الطلب نفسها، ويُغلق الطلب ولا يمكن إعادته. لا يتغيّر المخزون.",
  pricesTitle: "أسعار الأسطر",
  priceHint: "عدد صحيح بأصغر وحدة من عملة الصيدلية.",
  orderDateHint: "سنة-شهر-يوم. اتركه فارغاً لتاريخ اليوم.",
  submit: "إنشاء أمر الشراء",
  confirmText: "سيُنشأ أمر شراء مسودة ويُغلق الطلب نهائياً. هل تريد المتابعة؟",
  cancel: "رجوع دون تحويل",
  loading: "جارٍ فتح التحويل…",
  loadFailed: "تعذّر فتح التحويل. لم يتغيّر أي شيء في بياناتك.",
  needPermission: "التحويل يحتاج صلاحية إنشاء مستندات الشراء وصلاحية عرض المنتجات.",
  countLine: "العدد المطلوب",
};

const EN: typeof AR = {
  title: "Convert the request to a purchase order",
  note: "A draft purchase order is created with the same lines as the request, and the request is closed and cannot be reopened. Stock does not change.",
  pricesTitle: "Prices of the lines",
  priceHint: "A whole number in the smallest unit of the pharmacy currency.",
  orderDateHint: "Year-month-day. Leave it empty for today's date.",
  submit: "Create the purchase order",
  confirmText: "A draft purchase order will be created and the request will be closed for good. Continue?",
  cancel: "Back without converting",
  loading: "Opening the conversion…",
  loadFailed: "The conversion could not be opened. Nothing in your data was changed.",
  needPermission: "Converting needs the permission to create purchase documents and the permission to view products.",
  countLine: "Requested count",
};

export type PurchaseConvertWords = typeof AR;

export function purchaseConvertWords(language: AppLanguage): PurchaseConvertWords {
  return language === "en" ? EN : AR;
}

/** One line of the request as the form shows it. `requestItemId` is the id of the line of the request (the core pairs the prices by it). */
export interface ConvertFormLine {
  readonly requestItemId: string;
  readonly productName: string;
  readonly baseUnit: string;
  /** null: the base unit. */
  readonly unitName: string | null;
  /** The count of the request; it is not edited here. */
  readonly unitQuantity: string;
  readonly unitPrice: string;
  readonly discount: string;
  readonly tax: string;
}

export interface ConvertFormValues {
  readonly supplierId: string | null;
  readonly supplierName: string | null;
  readonly businessDate: string;
  readonly expectedDate: string;
  readonly invoiceDiscount: string;
  readonly lines: readonly ConvertFormLine[];
}

const text = (value: string | number | null | undefined): string => (value === null || value === undefined ? "" : String(value));

/** The request as the conversion form: its supplier is kept (it can be changed), every price is empty, discount and tax are 0. */
export function convertFormFrom(source: PurchaseFormSource): ConvertFormValues {
  const supplier = source.header["supplier_id"];
  return {
    supplierId: typeof supplier === "string" && supplier !== "" ? supplier : null,
    supplierName: source.supplierName,
    businessDate: "",
    expectedDate: "",
    invoiceDiscount: "",
    lines: source.lines.map((l) => ({
      requestItemId: text(l.row["id"]),
      productName: l.productName ?? "",
      baseUnit: l.baseUnit ?? "",
      unitName: l.unitName,
      unitQuantity: text(l.row["unit_quantity"]),
      unitPrice: "",
      discount: "0",
      tax: "0",
    })),
  };
}

export function patchConvertLine(
  lines: readonly ConvertFormLine[], requestItemId: string, patch: Partial<Pick<ConvertFormLine, "unitPrice" | "discount" | "tax">>,
): readonly ConvertFormLine[] {
  return lines.map((l) => (l.requestItemId === requestItemId ? { ...l, ...patch } : l));
}

/** Same shape as PurchaseConversion of @sis/core (a test compares them). */
export interface ParsedConversion {
  supplierId: string;
  businessDate?: string;
  expectedDate: string | null;
  invoiceDiscount: number;
  prices: { requestItemId: string; unitPrice: number; discount: number; tax: number }[];
}

export type ConvertFormField = "businessDate" | "supplier" | "expectedDate" | "invoiceDiscount" | "lines";
export type ConvertFormResult =
  | { readonly ok: true; readonly value: ParsedConversion }
  | { readonly ok: false; readonly code: string; readonly field?: ConvertFormField; readonly line?: number };

const bad = (code: string, where: { field?: ConvertFormField; line?: number }): ConvertFormResult => ({ ok: false, code, ...where });

/**
 * Text to values, in the order of the screen: the supplier, the invoice discount, then the lines from the first.
 * A supplier is required (the order needs one). Every line needs a price (0 or more); an empty discount or tax is 0. An empty date is left out
 * (the core uses today's date). The date text is the core's to read.
 */
export function parseConvertForm(values: ConvertFormValues): ConvertFormResult {
  if (values.supplierId === null) return bad("supplier_not_found", { field: "supplier" });
  const value: ParsedConversion = { supplierId: values.supplierId, expectedDate: null, invoiceDiscount: 0, prices: [] };
  const date = values.businessDate.trim();
  if (date !== "") value.businessDate = date;
  const expected = values.expectedDate.trim();
  value.expectedDate = expected === "" ? null : expected;
  if (values.invoiceDiscount.trim() !== "") {
    const extra = parseWholeNumber(values.invoiceDiscount);
    if (extra === undefined) return bad("discount_invalid", { field: "invoiceDiscount" });
    value.invoiceDiscount = extra;
  }
  if (values.lines.length < 1) return bad("lines_invalid", { field: "lines" });
  for (const [index, l] of values.lines.entries()) {
    const price = parseWholeNumber(l.unitPrice);
    if (price === undefined) return bad("price_invalid", { line: index });
    const discount = l.discount.trim() === "" ? 0 : parseWholeNumber(l.discount);
    if (discount === undefined) return bad("discount_invalid", { line: index });
    const tax = l.tax.trim() === "" ? 0 : parseWholeNumber(l.tax);
    if (tax === undefined) return bad("tax_invalid", { line: index });
    value.prices.push({ requestItemId: l.requestItemId, unitPrice: price, discount, tax });
  }
  return { ok: true, value };
}

/** The header field an error of the core belongs to; undefined for an error of the whole form or of a line. */
export function convertErrorField(code: string): ConvertFormField | undefined {
  switch (code) {
    case "date_invalid": case "date_future": return "businessDate";
    case "expected_date_invalid": return "expectedDate";
    case "supplier_not_found": case "supplier_inactive": return "supplier";
    case "lines_invalid": return "lines";
    default: return undefined;
  }
}
SIS_4_16_5_5_FILE_0_EOF
cat > packages/ui/test/purchase-convert.test.ts <<'SIS_4_16_5_5_FILE_1_EOF'
// Task 4.16.5.5. Converting an approved purchase request into a draft purchase order: words, prices typed per line, error fields,
// and the wiring of the screens (the details button, the list section, the signed-in screen).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  convertErrorField, convertFormFrom, parseConvertForm, patchConvertLine, purchaseConvertWords, purchaseDocActions, purchaseDocFormWords, purchaseOrderWords,
  type ConvertFormValues, type PurchaseFormSource,
} from "../src/index.ts";

const core = readFileSync(new URL("../../core/src/purchase-orders.ts", import.meta.url), "utf8");
const read = (p: string) => readFileSync(new URL(`../../../apps/mobile/src/${p}`, import.meta.url), "utf8");
const noComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

const source = (): PurchaseFormSource => ({
  header: { id: "r1", status: "approved", supplier_id: "s1", row_version: 3 },
  supplierName: "مورد الشمال",
  lines: [
    { row: { id: "i1", product_id: "p1", product_unit_id: null, unit_quantity: 4, note: "عاجل" }, productName: "بنادول", baseUnit: "علبة", unitName: null },
    { row: { id: "i2", product_id: "p2", product_unit_id: "u9", unit_quantity: 2, note: null }, productName: "أموكسيل", baseUnit: "شريط", unitName: "كرتون" },
  ],
});
const priced = (patch: Partial<ConvertFormValues> = {}): ConvertFormValues => {
  const base = convertFormFrom(source());
  return { ...base, lines: base.lines.map((l, i) => ({ ...l, unitPrice: i === 0 ? "1500" : "٢٥٠٠" })), ...patch };
};

test("both languages have the same convert words, none empty, and they differ", () => {
  const ar = purchaseConvertWords("ar");
  const en = purchaseConvertWords("en");
  assert.deepEqual(Object.keys(en), Object.keys(ar));
  for (const text of [...Object.values(ar), ...Object.values(en)]) assert.ok(text.length > 0);
  assert.notEqual(ar.title, en.title);
});

test("the request becomes the form: supplier kept, one empty price per line, counts copied, discount and tax 0", () => {
  const form = convertFormFrom(source());
  assert.equal(form.supplierId, "s1");
  assert.equal(form.supplierName, "مورد الشمال");
  assert.equal(form.lines.length, 2);
  assert.deepEqual(form.lines.map((l) => l.requestItemId), ["i1", "i2"]);
  assert.deepEqual(form.lines.map((l) => l.unitPrice), ["", ""]);
  assert.deepEqual(form.lines.map((l) => l.unitQuantity), ["4", "2"]);
  assert.deepEqual(form.lines.map((l) => [l.discount, l.tax]), [["0", "0"], ["0", "0"]]);
  assert.equal(form.lines[1]?.unitName, "كرتون");
  const none = convertFormFrom({ ...source(), header: { id: "r1", status: "approved", supplier_id: null }, supplierName: null });
  assert.equal(none.supplierId, null);
});

test("typed text becomes the numbers the core takes (Arabic digits too); an empty date is left out; empty discount and tax are 0", () => {
  const form = priced({ invoiceDiscount: "٥٠", expectedDate: " 2026-12-30 " });
  const base = form.lines[0]!;
  const result = parseConvertForm({ ...form, lines: [{ ...base, discount: "", tax: "10" }, form.lines[1]!] });
  assert.deepEqual(result, { ok: true, value: {
    supplierId: "s1", expectedDate: "2026-12-30", invoiceDiscount: 50,
    prices: [
      { requestItemId: "i1", unitPrice: 1500, discount: 0, tax: 10 },
      { requestItemId: "i2", unitPrice: 2500, discount: 0, tax: 0 },
    ],
  } });
  const dated = parseConvertForm(priced({ businessDate: " 2026-12-01 " }));
  assert.ok(dated.ok && dated.value.businessDate === "2026-12-01");
  const today = parseConvertForm(priced());
  assert.ok(today.ok && !("businessDate" in today.value) && today.value.expectedDate === null && today.value.invoiceDiscount === 0);
});

test("a supplier and a price for EVERY line are required; each problem names its field or line", () => {
  assert.deepEqual(parseConvertForm(priced({ supplierId: null, supplierName: null })), { ok: false, code: "supplier_not_found", field: "supplier" });
  assert.deepEqual(parseConvertForm(convertFormFrom(source())), { ok: false, code: "price_invalid", line: 0 });
  const second = priced();
  assert.deepEqual(parseConvertForm({ ...second, lines: [second.lines[0]!, { ...second.lines[1]!, unitPrice: "" }] }), { ok: false, code: "price_invalid", line: 1 });
  assert.deepEqual(parseConvertForm({ ...second, lines: [{ ...second.lines[0]!, unitPrice: "12.5" }, second.lines[1]!] }), { ok: false, code: "price_invalid", line: 0 });
  assert.deepEqual(parseConvertForm({ ...second, lines: [{ ...second.lines[0]!, discount: "-1" }, second.lines[1]!] }), { ok: false, code: "discount_invalid", line: 0 });
  assert.deepEqual(parseConvertForm({ ...second, lines: [second.lines[0]!, { ...second.lines[1]!, tax: "x" }] }), { ok: false, code: "tax_invalid", line: 1 });
  assert.deepEqual(parseConvertForm(priced({ invoiceDiscount: "abc" })), { ok: false, code: "discount_invalid", field: "invoiceDiscount" });
  assert.deepEqual(parseConvertForm(priced({ lines: [] })), { ok: false, code: "lines_invalid", field: "lines" });
  // a price of 0 is allowed (the core accepts it)
  const free = priced();
  assert.equal(parseConvertForm({ ...free, lines: [{ ...free.lines[0]!, unitPrice: "0" }, free.lines[1]!] }).ok, true);
});

test("patching a price touches only its line", () => {
  const form = convertFormFrom(source());
  const next = patchConvertLine(form.lines, "i2", { unitPrice: "900" });
  assert.equal(next[0]?.unitPrice, "");
  assert.equal(next[1]?.unitPrice, "900");
  assert.equal(form.lines[1]?.unitPrice, "");
});

test("errors of the core go to their header field; the rest are shown for the whole form", () => {
  assert.equal(convertErrorField("date_invalid"), "businessDate");
  assert.equal(convertErrorField("date_future"), "businessDate");
  assert.equal(convertErrorField("expected_date_invalid"), "expectedDate");
  assert.equal(convertErrorField("supplier_inactive"), "supplier");
  assert.equal(convertErrorField("supplier_not_found"), "supplier");
  assert.equal(convertErrorField("lines_invalid"), "lines");
  for (const code of ["price_invalid", "not_approved", "conflict", "product_inactive", "forbidden", "failed"]) assert.equal(convertErrorField(code), undefined);
});

test("every error the conversion can show has a message in both languages, and the core really raises them", () => {
  for (const language of ["ar", "en"] as const) {
    const words = purchaseOrderWords(language);
    for (const code of ["not_approved", "not_found", "conflict", "supplier_not_found", "supplier_inactive", "date_invalid", "date_future", "expected_date_invalid",
      "price_invalid", "discount_invalid", "tax_invalid", "product_inactive", "amount_too_large", "forbidden", "failed"]) {
      assert.ok(words.errors[code], `${language} ${code}`);
    }
    assert.ok(words.converted.length > 0 && words.convert.length > 0 && words.convertPricesHint.length > 0);
  }
  const start = core.indexOf("export async function convertRequestToOrder");
  assert.ok(start > 0);
  const body = core.slice(start);
  for (const code of ["not_approved", "supplier_not_found", "price_invalid", "product_inactive", "expected_date_invalid"]) assert.match(body, new RegExp(`fail\\("${code}"\\)`), code);
});

test("the shape of the conversion is the one of the core (the same keys)", () => {
  const block = /export interface PurchaseConversion \{([\s\S]*?)\n\}/.exec(core)?.[1] ?? "";
  for (const key of ["supplierId", "businessDate", "expectedDate", "invoiceDiscount", "prices", "expectedVersion"]) assert.match(block, new RegExp(`\\b${key}\\??:`), key);
  for (const key of ["requestItemId", "unitPrice", "discount", "tax"]) assert.match(block, new RegExp(`\\b${key}\\??:`), key);
  assert.match(core, /async function convertRequestToOrder\(\s*store: PurchaseStore, scope: Scope, requestId: string, input: PurchaseConversion/);
});

test("the button to convert follows purchaseDocActions: an approved request and purchases.create only", () => {
  assert.equal(purchaseDocActions("request", "approved", ["purchases.create"]).convert, true);
  assert.equal(purchaseDocActions("request", "approved", ["purchases.void"]).convert, false);
  assert.equal(purchaseDocActions("request", "draft", ["purchases.create"]).convert, false);
  assert.equal(purchaseDocActions("request", "converted", ["purchases.create"]).convert, false);
  assert.equal(purchaseDocActions("order", "approved", ["purchases.create"]).convert, false);
});

test("every word the conversion screen uses exists, in both languages", () => {
  const c = noComments(read("PurchaseConvertForm.tsx"));
  const sets: Record<string, (language: "ar" | "en") => Record<string, unknown>> = {
    words: (l) => purchaseOrderWords(l) as unknown as Record<string, unknown>,
    form: (l) => purchaseDocFormWords(l) as unknown as Record<string, unknown>,
    convert: (l) => purchaseConvertWords(l) as unknown as Record<string, unknown>,
  };
  let count = 0;
  for (const [name, get] of Object.entries(sets)) {
    for (const m of c.matchAll(new RegExp(`\\b${name}\\.([a-zA-Z]+)`, "g"))) {
      count += 1;
      for (const language of ["ar", "en"] as const) assert.ok((m[1] as string) in get(language), `${language} ${name}.${m[1]}`);
    }
  }
  assert.ok(count >= 20);
});

test("only the conversion screen converts; it asks first, passes the version it opened, and never touches the database itself", () => {
  const c = noComments(read("PurchaseConvertForm.tsx"));
  assert.equal((c.match(/\bconvertRequestToOrder\(/g) ?? []).length, 1);
  assert.match(c, /convertRequestToOrder\(storage, scope, requestId, \{ \.\.\.parsed\.value, expectedVersion: version \}\)/);
  assert.match(c, /row_version/);
  assert.match(c, /getPurchaseRequestView/);
  assert.match(c, /"approved"/);
  assert.match(c, /purchases\.create/);
  assert.match(c, /products\.view/);
  // the conversion starts only from the confirmation button, and nothing is pressed twice
  assert.equal((c.match(/void submit\(\)/g) ?? []).length, 1);
  assert.match(c, /confirming \? \([\s\S]*convert\.confirmText[\s\S]*void submit\(\)/);
  assert.match(c, /if \(busy\) return;/);
  assert.doesNotMatch(c, /\.insert\(|\.update\(|\.transaction\(|\.remove\(/);
  for (const file of ["PurchaseDocDetails.tsx", "PurchaseDocsSection.tsx", "SignedInScreen.tsx"]) {
    assert.doesNotMatch(noComments(read(file)), /\bconvertRequestToOrder\b/, file);
  }
});

test("old answers are kept out, no exception text is shown, no console, and no Arabic of its own", () => {
  const c = noComments(read("PurchaseConvertForm.tsx"));
  assert.match(c, /let active = true/);
  assert.match(c, /return \(\) => \{ active = false; \};/);
  assert.doesNotMatch(c, /\bconsole\./);
  assert.doesNotMatch(c, /\b(?:error|err|e)\.message\b/);
  assert.doesNotMatch(c, /[\u0621-\u064A]/);
});

test("the screens are wired: details button -> conversion form -> the new order opens with a notice; the section is in the signed-in screen", () => {
  const details = noComments(read("PurchaseDocDetails.tsx"));
  assert.match(details, /actions\.convert && onConvert !== undefined/);
  assert.match(details, /words\.convert\b/);
  assert.match(details, /"converted"/);
  const list = noComments(read("PurchaseDocsSection.tsx"));
  assert.match(list, /import \{ PurchaseConvertForm \} from "\.\/PurchaseConvertForm";/);
  assert.match(list, /<PurchaseConvertForm storage=\{storage\} requestId=\{converting\}/);
  assert.match(list, /onConvert=\{\(\) => \{ setConverting\(open\.id\); setOpen\(null\); \}\}/);
  assert.match(list, /onConverted=\{\(orderId\) => \{[^}]*setOpen\(\{ kind: "order", id: orderId, notice: "converted" \}\)/);
  assert.match(list, /setKind\("order"\)/);
  // cancelling the conversion goes back to the request
  assert.match(list, /setConverting\(null\); setOpen\(\{ kind: "request", id \}\)/);
  assert.match(read("SignedInScreen.tsx"), /<PurchaseDocsSection storage=\{storage\} \/>/);
});
SIS_4_16_5_5_FILE_1_EOF
cat > apps/mobile/src/PurchaseConvertForm.tsx <<'SIS_4_16_5_5_FILE_2_EOF'
// Task 4.16.5.5. Converting an APPROVED purchase request into a draft purchase order: the person writes a price for EVERY line of the request
// (and may change the supplier, the date, the expected date and the discount on the whole document), confirms, and the core creates the order,
// closes the request and writes both audit events in ONE transaction. Nothing here touches stock.
// The text is turned into values in @sis/ui (parseConvertForm); the core checks every rule and the permissions again.
// The form needs `purchases.create` and `products.view` (to show the names of the lines). Nothing typed is shown in an error or logged.
import { useEffect, useState } from "react";
import { View } from "react-native";
import { convertRequestToOrder, getPurchaseRequestView } from "@sis/core";
import type { Storage } from "@sis/db";
import {
  convertErrorField, convertFormFrom, errorCodeOf, layout, parseConvertForm, patchConvertLine, purchaseConvertWords, purchaseDocFormWords,
  purchaseLineErrorField, purchaseLineHeading, purchaseOrderWords, type ConvertFormField, type ConvertFormLine, type ConvertFormValues,
} from "@sis/ui";
import { NoticeCard } from "./auth/Notice";
import { Button } from "./components/Button";
import { Card, CardText } from "./components/Card";
import { TextField } from "./components/TextField";
import { PurchaseSupplierPicker } from "./PurchaseSupplierPicker";
import { useLanguage } from "./language";
import { getCurrentSession } from "./session";

export interface PurchaseConvertFormProps {
  readonly storage: Storage;
  /** The id of the approved request. */
  readonly requestId: string;
  /** The order was created: the screen opens it. */
  readonly onConverted: (orderId: string) => void;
  readonly onCancel: () => void;
}

type Load =
  | { readonly name: "loading" }
  | { readonly name: "blocked"; readonly text: string }
  | { readonly name: "ready"; readonly initial: ConvertFormValues; readonly version: number };

export function PurchaseConvertForm({ storage, requestId, onConverted, onCancel }: PurchaseConvertFormProps) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const convert = purchaseConvertWords(language);
  const [load, setLoad] = useState<Load>({ name: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true; // an older, slower read must not replace a newer one
    const show = (next: Load) => { if (active) setLoad(next); };
    (async () => {
      try {
        show({ name: "loading" });
        const check = await getCurrentSession(storage);
        if (!check.ok) return show({ name: "blocked", text: words.errors["forbidden"] ?? words.failed });
        const { pharmacyId, userId } = check.session;
        const granted = await storage.permissionsOf(pharmacyId, userId);
        if (!granted.has("purchases.create") || !granted.has("products.view")) return show({ name: "blocked", text: convert.needPermission });
        const view = await getPurchaseRequestView(storage, { pharmacyId, userId }, requestId);
        if (String(view.header["status"]) !== "approved") return show({ name: "blocked", text: words.errors["not_approved"] ?? words.failed });
        show({ name: "ready", initial: convertFormFrom(view), version: Number(view.header["row_version"]) });
      } catch (error) {
        const code = errorCodeOf(error);
        show({ name: "blocked", text: (code === undefined ? undefined : words.errors[code]) ?? convert.loadFailed }); // fixed words only
      }
    })();
    return () => { active = false; };
  }, [storage, requestId, attempt, words, convert]);

  if (load.name !== "ready") {
    return (
      <Card>
        <CardText role="label">{convert.title}</CardText>
        {load.name === "loading" ? <CardText role="bodySmall">{convert.loading}</CardText> : null}
        {load.name === "blocked" ? (
          <>
            <NoticeCard notice={{ status: "danger", text: load.text }} />
            <Button label={words.retry} variant="secondary" onPress={() => setAttempt((n) => n + 1)} fullWidth />
          </>
        ) : null}
        <Button label={convert.cancel} variant="secondary" onPress={onCancel} fullWidth />
      </Card>
    );
  }
  return <FormBody storage={storage} requestId={requestId} initial={load.initial} version={load.version} onConverted={onConverted} onCancel={onCancel} />;
}

interface Problem {
  readonly code: string;
  readonly field?: ConvertFormField | undefined;
  readonly line?: number | undefined;
}

function FormBody({ storage, requestId, initial, version, onConverted, onCancel }: {
  readonly storage: Storage;
  readonly requestId: string;
  readonly initial: ConvertFormValues;
  readonly version: number;
  readonly onConverted: (orderId: string) => void;
  readonly onCancel: () => void;
}) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const form = purchaseDocFormWords(language);
  const convert = purchaseConvertWords(language);
  const [values, setValues] = useState<ConvertFormValues>(initial);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickingSupplier, setPickingSupplier] = useState(false);
  const change = (patch: Partial<ConvertFormValues>) => { setConfirming(false); setValues((v) => ({ ...v, ...patch })); };
  const message = problem === null ? undefined : (words.lineErrors[problem.code] ?? words.errors[problem.code] ?? words.errors["failed"]);
  const field = problem === null ? undefined : (problem.field ?? (problem.line === undefined ? convertErrorField(problem.code) : undefined));
  const shown = (name: ConvertFormField): string | undefined => (field === name ? message : undefined);
  const wholeForm = problem !== null && message !== undefined && field === undefined && problem.line === undefined;

  function ask(): void {
    if (busy) return;
    const parsed = parseConvertForm(values);
    if (!parsed.ok) { setConfirming(false); setProblem({ code: parsed.code, field: parsed.field, line: parsed.line }); return; }
    setProblem(null);
    setConfirming(true);
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const parsed = parseConvertForm(values);
    if (!parsed.ok) { setConfirming(false); setProblem({ code: parsed.code, field: parsed.field, line: parsed.line }); return; }
    setProblem(null);
    setBusy(true);
    try {
      const check = await getCurrentSession(storage);
      if (!check.ok) { setConfirming(false); setProblem({ code: "forbidden" }); return; }
      const scope = { pharmacyId: check.session.pharmacyId, userId: check.session.userId };
      const made = await convertRequestToOrder(storage, scope, requestId, { ...parsed.value, expectedVersion: version });
      onConverted(made.id);
    } catch (error) {
      setConfirming(false);
      setProblem({ code: errorCodeOf(error) ?? "failed" }); // fixed words only: the typed values are never shown or logged
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardText role="label">{convert.title}</CardText>
      <CardText role="bodySmall">{convert.note}</CardText>
      <CardText role="bodySmall">{words.convertPricesHint}</CardText>
      <View style={{ gap: layout.itemGap }}>
        <TextField label={words.businessDate} value={values.businessDate} contentLanguage="en" disabled={busy} hint={convert.orderDateHint}
          error={shown("businessDate")} onChangeText={(businessDate) => change({ businessDate })} />
        <CardText role="label">{words.supplier}</CardText>
        <CardText role="bodySmall">{values.supplierId === null ? words.noSupplier : (values.supplierName ?? "")}</CardText>
        {shown("supplier") !== undefined ? <NoticeCard notice={{ status: "danger", text: shown("supplier") ?? "" }} /> : null}
        {pickingSupplier ? (
          <PurchaseSupplierPicker storage={storage} busy={busy} onClose={() => setPickingSupplier(false)}
            onPick={(supplier) => { change({ supplierId: supplier.id, supplierName: supplier.name }); setPickingSupplier(false); }} />
        ) : (
          <Button label={values.supplierId === null ? form.pickSupplier : form.changeSupplier} variant="secondary" disabled={busy}
            onPress={() => setPickingSupplier(true)} fullWidth />
        )}
        <TextField label={words.expectedDate} value={values.expectedDate} contentLanguage="en" disabled={busy} hint={form.expectedDateHint}
          error={shown("expectedDate")} onChangeText={(expectedDate) => change({ expectedDate })} />
        <TextField label={words.invoiceDiscount} value={values.invoiceDiscount} kind="integer" disabled={busy} hint={form.invoiceDiscountHint}
          error={shown("invoiceDiscount")} onChangeText={(invoiceDiscount) => change({ invoiceDiscount })} />
      </View>
      <CardText role="label">{convert.pricesTitle}</CardText>
      {values.lines.map((line, index) => (
        <PriceLine key={line.requestItemId} line={line} number={index + 1} busy={busy}
          problemCode={problem !== null && problem.line === index ? problem.code : null}
          onPatch={(patch) => change({ lines: patchConvertLine(values.lines, line.requestItemId, patch) })} />
      ))}
      {field === "lines" && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {wholeForm && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
      {confirming ? (
        <View style={{ gap: layout.itemGap }}>
          <CardText role="bodySmall">{convert.confirmText}</CardText>
          <Button label={words.confirm} onPress={() => { void submit(); }} loading={busy} fullWidth />
          <Button label={words.back} variant="secondary" disabled={busy} onPress={() => setConfirming(false)} fullWidth />
        </View>
      ) : (
        <Button label={convert.submit} onPress={ask} disabled={busy} fullWidth />
      )}
      <Button label={convert.cancel} variant="secondary" disabled={busy} onPress={onCancel} fullWidth />
    </Card>
  );
}

function PriceLine({ line, number, busy, problemCode, onPatch }: {
  readonly line: ConvertFormLine;
  readonly number: number;
  readonly busy: boolean;
  readonly problemCode: string | null;
  readonly onPatch: (patch: Partial<Pick<ConvertFormLine, "unitPrice" | "discount" | "tax">>) => void;
}) {
  const { language } = useLanguage();
  const words = purchaseOrderWords(language);
  const convert = purchaseConvertWords(language);
  const unit = line.unitName ?? line.baseUnit;
  const field = problemCode === null ? undefined : purchaseLineErrorField(problemCode);
  const message = problemCode === null ? undefined : (words.lineErrors[problemCode] ?? words.errors[problemCode] ?? words.errors["failed"]);
  const shown = (key: "unitPrice" | "discount" | "tax"): string | undefined => (field === key ? message : undefined);

  return (
    <Card elevation="none">
      <CardText role="label">{`${purchaseLineHeading(number, language)}: ${line.productName}`}</CardText>
      <CardText role="bodySmall" muted>{`${convert.countLine}: ${line.unitQuantity} · ${unit}`}</CardText>
      <TextField label={words.colUnitPrice} value={line.unitPrice} kind="integer" disabled={busy} hint={convert.priceHint} error={shown("unitPrice")}
        onChangeText={(unitPrice) => onPatch({ unitPrice })} />
      <TextField label={words.colDiscount} value={line.discount} kind="integer" disabled={busy} error={shown("discount")}
        onChangeText={(discount) => onPatch({ discount })} />
      <TextField label={words.colTax} value={line.tax} kind="integer" disabled={busy} error={shown("tax")}
        onChangeText={(tax) => onPatch({ tax })} />
      {problemCode !== null && field === undefined && message !== undefined ? <NoticeCard notice={{ status: "danger", text: message }} /> : null}
    </Card>
  );
}
SIS_4_16_5_5_FILE_2_EOF
PATCH_FILE="${TMPDIR:-/tmp}/sis-patch-4.16.5.5.mjs"
cat > "$PATCH_FILE" <<'SIS_4_16_5_5_PATCH_EOF'
// Task 4.16.5.5: small exact edits of two existing screens. Safe to run twice. Fails loudly when an anchor is missing.
import { readFileSync, writeFileSync } from "node:fs";

function edit(file, steps) {
  let text = readFileSync(file, "utf8");
  for (const [marker, from, to] of steps) {
    if (text.includes(marker)) continue; // already applied
    const first = text.indexOf(from);
    if (first === -1 || text.indexOf(from, first + 1) !== -1) {
      console.error(`ERROR: ${file}: the place to edit was not found exactly once:\n${from.slice(0, 120)}`);
      process.exit(1);
    }
    text = text.replace(from, () => to);
  }
  writeFileSync(file, text);
  console.log(`patched ${file}`);
}

edit("apps/mobile/src/PurchaseDocDetails.tsx", [
  ["onConvert?:",
    "  readonly onEdit?: (() => void) | undefined;\n",
    "  readonly onEdit?: (() => void) | undefined;\n  /** Opens the conversion of an approved request into an order (task 4.16.5.5); the button shows only for a request the person may convert. */\n  readonly onConvert?: (() => void) | undefined;\n"],
  ["\"unchanged\" | \"converted\" | undefined",
    "readonly initialNotice?: \"saved\" | \"unchanged\" | undefined;",
    "readonly initialNotice?: \"saved\" | \"unchanged\" | \"converted\" | undefined;"],
  ["onEdit, onConvert, initialNotice",
    "({ storage, kind, id, onBack, onEdit, initialNotice }: PurchaseDocDetailsProps)",
    "({ storage, kind, id, onBack, onEdit, onConvert, initialNotice }: PurchaseDocDetailsProps)"],
  ["\"unchanged\" | \"converted\" | null>",
    "useState<\"approved\" | \"cancelled\" | \"saved\" | \"unchanged\" | null>",
    "useState<\"approved\" | \"cancelled\" | \"saved\" | \"unchanged\" | \"converted\" | null>"],
  ["actions.convert &&",
    "          {actions.approve ? <Button label={words.approve}",
    "          {actions.convert && onConvert !== undefined ? <Button label={words.convert} onPress={onConvert} fullWidth /> : null}\n          {actions.approve ? <Button label={words.approve}"],
]);

edit("apps/mobile/src/PurchaseDocsSection.tsx", [
  ["PurchaseConvertForm }",
    "import { PurchaseDocForm } from \"./PurchaseDocForm\";",
    "import { PurchaseConvertForm } from \"./PurchaseConvertForm\";\nimport { PurchaseDocForm } from \"./PurchaseDocForm\";"],
  ["\"unchanged\" | \"converted\" } | null>",
    "readonly notice?: \"saved\" | \"unchanged\" } | null>(null);",
    "readonly notice?: \"saved\" | \"unchanged\" | \"converted\" } | null>(null);"],
  ["setConverting] =",
    "  const retry = useCallback",
    "  /** The conversion of an approved request into an order (task 4.16.5.5): the id of the request. */\n  const [converting, setConverting] = useState<string | null>(null);\n  const retry = useCallback"],
  ["<PurchaseConvertForm storage",
    "  if (editing !== null) {",
    "  if (converting !== null) {\n    return (\n      <PurchaseConvertForm storage={storage} requestId={converting}\n        onConverted={(orderId) => { setConverting(null); setKind(\"order\"); setStatus(\"all\"); setQuery(\"\"); setLimit(STEP); setOpen({ kind: \"order\", id: orderId, notice: \"converted\" }); retry(); }}\n        onCancel={() => { const id = converting; setConverting(null); setOpen({ kind: \"request\", id }); }} />\n    );\n  }\n  if (editing !== null) {"],
  ["onConvert={() =>",
    "onEdit={() => { setEditing({ kind: open.kind, id: open.id }); setOpen(null); }} initialNotice={open.notice} />",
    "onEdit={() => { setEditing({ kind: open.kind, id: open.id }); setOpen(null); }}\n        onConvert={() => { setConverting(open.id); setOpen(null); }} initialNotice={open.notice} />"],
]);
SIS_4_16_5_5_PATCH_EOF
echo "== editing the details and list screens"
node "$PATCH_FILE"
rm -f "$PATCH_FILE"
grep -q 'purchase-convert.ts' packages/ui/src/index.ts || echo 'export * from "./purchase-convert.ts";' >> packages/ui/src/index.ts
echo "== checking"
LOG_DIR="${TMPDIR:-/tmp}"
NEW_LOG="$LOG_DIR/ui-purchase-convert-4.16.5.5.log"
ALL_LOG="$LOG_DIR/ui-all-4.16.5.5.log"
UI_TSC_LOG="$LOG_DIR/typecheck-ui-4.16.5.5.log"
APP_TSC_LOG="$LOG_DIR/typecheck-mobile-4.16.5.5.log"
OK_NEW="NO"; OK_ALL="NO"; OK_UI="NO"; OK_APP="NO"

echo "== 1/4 new tests (purchase-convert)"
( cd packages/ui && timeout 120 node --experimental-strip-types --test test/purchase-convert.test.ts > "$NEW_LOG" 2>&1 ) && NEW_EXIT=0 || NEW_EXIT=$?
echo "exit: $NEW_EXIT"; grep -E "^# (tests|pass|fail) " "$NEW_LOG" | tail -n 3 || true
[ "$NEW_EXIT" -eq 0 ] && OK_NEW="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$NEW_LOG" | head -n 10 || true; echo "(details: $NEW_LOG)"; }

echo "== 2/4 all @sis/ui tests"
( cd packages/ui && timeout 250 node --experimental-strip-types --test test/*.test.ts > "$ALL_LOG" 2>&1 ) && ALL_EXIT=0 || ALL_EXIT=$?
echo "exit: $ALL_EXIT"; grep -E "^# (tests|pass|fail) " "$ALL_LOG" | tail -n 3 || true
[ "$ALL_EXIT" -eq 0 ] && OK_ALL="YES" || { echo "--- failing tests:"; grep -E "^not ok" "$ALL_LOG" | head -n 10 || true; echo "(details: $ALL_LOG)"; }

echo "== 3/4 typecheck @sis/ui"
if [ -d node_modules ]; then
  ( timeout 250 pnpm --filter @sis/ui typecheck > "$UI_TSC_LOG" 2>&1 ) && OK_UI="YES" || { echo "typecheck FAILED. First lines:"; head -n 15 "$UI_TSC_LOG" || true; echo "(details: $UI_TSC_LOG)"; }
  [ "$OK_UI" = "YES" ] && echo "typecheck OK"
else
  OK_UI="SKIPPED"; echo "SKIPPED: node_modules not found. Run 'pnpm install', then 'pnpm typecheck'."
fi

echo "== 4/4 typecheck @sis/mobile (the new conversion screen)"
if [ -d node_modules ]; then
  ( timeout 280 pnpm --filter @sis/mobile typecheck > "$APP_TSC_LOG" 2>&1 ) && OK_APP="YES" || { echo "typecheck FAILED. First lines:"; head -n 20 "$APP_TSC_LOG" || true; echo "(details: $APP_TSC_LOG)"; }
  [ "$OK_APP" = "YES" ] && echo "typecheck OK"
else
  OK_APP="SKIPPED"; echo "SKIPPED: node_modules not found."
fi

echo
echo "RESULT 4.16.5.5: new tests=$OK_NEW | all ui tests=$OK_ALL | typecheck ui=$OK_UI | typecheck mobile=$OK_APP"
if [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_UI" = "YES" ] && [ "$OK_APP" = "YES" ]; then
  echo "Everything passed. Save with:"
  echo '  git add -A && git commit -m "4.16.5.5: convert an approved purchase request to a purchase order (prices per line)"'
elif [ "$OK_NEW" = "YES" ] && [ "$OK_ALL" = "YES" ] && [ "$OK_UI" = "SKIPPED" ]; then
  echo "Tests passed. Run: pnpm install && pnpm typecheck. If it passes, save with:"
  echo '  git add -A && git commit -m "4.16.5.5: convert an approved purchase request to a purchase order (prices per line)"'
else
  echo "Not finished. Do NOT commit. Copy the lines above (or the log files) into the chat."
fi
