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
