// Task 4.22.4. The words and small decisions of the SAVE button of the POS screen: the message for every error of `createSale` (4.21), the words of the saved sale,
// and the figures shown after saving. Pure: nothing here calls the core, the database or the permissions, and nothing throws. The codes are the ones of
// SaleErrorCode of @sis/core; @sis/ui does not import the core, so the list is repeated here and a test compares it with the core file.
//
// Rules kept here:
//  - Every code of the core has its own fixed message, in both languages. A code that is not known (or no code at all) gets the general message (`failed`).
//  - A message is fixed text: never the text of an exception and never a typed value. When the core names the line (its position from 0), the NAME of that cart line is
//    added so the cashier sees which product to fix; the name comes from the cart, not from the error.
//  - The figures after saving are the ones the CORE decided (subtotal, discount, tax, total), never the ones the screen added up.
//  - Not here (on purpose): payments, change and the receipt (4.23, stage 5), the sales log (4.24).
import { formatCashAmount } from "./cash-drawer.ts";
import type { PosCart } from "./pos-cart.ts";
import type { AppLanguage } from "./rtl.ts";

/** Same names as SaleErrorCode of @sis/core (a test compares them). */
export const POS_SALE_ERROR_CODES = [
  "lines_invalid", "line_invalid", "quantity_invalid", "discount_invalid", "tax_invalid", "amount_too_large", "price_not_set",
  "product_not_found", "product_inactive", "unit_not_found", "unit_inactive", "customer_not_found", "customer_inactive",
  "no_open_shift", "invoice_invalid", "invoice_taken", "insufficient_stock", "batch_expired",
  "payment_invalid", "payment_required", "underpaid", "change_not_cash", "conflict", "forbidden", "failed",
] as const;

export type PosSaleErrorCode = (typeof POS_SALE_ERROR_CODES)[number];

const AR = {
  save: "حفظ البيع",
  saved: "تم حفظ البيع.",
  invoice: "رقم الفاتورة",
  subtotal: "إجمالي المنتجات",
  discount: "الخصم",
  tax: "الضريبة",
  total: "الإجمالي النهائي",
  newSale: "بيع جديد",
  errors: {
    lines_invalid: "السلة فارغة أو غير صالحة.",
    line_invalid: "أحد بنود السلة غير صالح.",
    quantity_invalid: "كمية أحد البنود غير صالحة.",
    discount_invalid: "الخصم غير صالح.",
    tax_invalid: "الضريبة غير صالحة.",
    amount_too_large: "المبلغ كبير أكثر من اللازم. خفّض الكميات.",
    price_not_set: "لا يوجد سعر بيع لأحد المنتجات. حدّد سعره أولاً.",
    product_not_found: "أحد المنتجات لم يعد موجوداً. احذفه من السلة.",
    product_inactive: "أحد المنتجات غير مفعّل ولا يمكن بيعه. احذفه من السلة.",
    unit_not_found: "إحدى الوحدات لم تعد موجودة. احذف البند وأضفه من جديد.",
    unit_inactive: "إحدى الوحدات غير مفعّلة. احذف البند وأضفه من جديد.",
    customer_not_found: "العميل غير موجود.",
    customer_inactive: "العميل غير مفعّل.",
    no_open_shift: "لا توجد وردية مفتوحة باسمك. افتح وردية من الشاشة الرئيسية ثم أعد المحاولة. السلة باقية كما هي.",
    invoice_invalid: "رقم الفاتورة غير صالح.",
    invoice_taken: "رقم الفاتورة مستخدم. أعد المحاولة.",
    insufficient_stock: "الكمية المتاحة غير كافية لأحد البنود. خفّض الكمية أو احذف البند.",
    batch_expired: "لا يمكن بيع دفعة منتهية الصلاحية.",
    payment_invalid: "بيانات الدفع غير صالحة. راجع المبالغ وطرق الدفع.",
    payment_required: "لم يُدفع أي مبلغ. أدخل الدفع أو اختر عميلاً للبيع الآجل.",
    underpaid: "المبلغ المدفوع أقل من الإجمالي. أكمل الدفع أو اختر عميلاً للبيع الآجل.",
    change_not_cash: "الزيادة عن الإجمالي لا تُرد إلا من النقد. صحّح المبلغ.",
    conflict: "تغيّرت البيانات أثناء الحفظ. لم يُحفظ شيء. أعد المحاولة.",
    forbidden: "ليس لديك صلاحية حفظ هذا البيع.",
    failed: "تعذّر حفظ البيع. لم يُحفظ شيء. حاول مرة أخرى.",
  } as Record<PosSaleErrorCode, string>,
};

const EN: typeof AR = {
  save: "Save sale",
  saved: "The sale was saved.",
  invoice: "Invoice number",
  subtotal: "Products total",
  discount: "Discount",
  tax: "Tax",
  total: "Final total",
  newSale: "New sale",
  errors: {
    lines_invalid: "The cart is empty or not valid.",
    line_invalid: "One line of the cart is not valid.",
    quantity_invalid: "The quantity of one line is not valid.",
    discount_invalid: "The discount is not valid.",
    tax_invalid: "The tax is not valid.",
    amount_too_large: "The amount is too large. Reduce the quantities.",
    price_not_set: "One product has no selling price. Set its price first.",
    product_not_found: "One product no longer exists. Remove it from the cart.",
    product_inactive: "One product is inactive and cannot be sold. Remove it from the cart.",
    unit_not_found: "One unit no longer exists. Remove the line and add it again.",
    unit_inactive: "One unit is inactive. Remove the line and add it again.",
    customer_not_found: "The customer was not found.",
    customer_inactive: "The customer is inactive.",
    no_open_shift: "You have no open shift. Open one from the home screen, then try again. The cart is kept.",
    invoice_invalid: "The invoice number is not valid.",
    invoice_taken: "The invoice number is already used. Try again.",
    insufficient_stock: "The available stock is not enough for one line. Reduce the quantity or remove the line.",
    batch_expired: "An expired batch cannot be sold.",
    payment_invalid: "The payment details are not valid. Check the amounts and methods.",
    payment_required: "Nothing was paid. Enter the payment, or choose a customer to sell on account.",
    underpaid: "The amount paid is less than the total. Complete the payment, or choose a customer to sell on account.",
    change_not_cash: "Only cash can give change for an overpayment. Correct the amount.",
    conflict: "The data changed while saving. Nothing was saved. Try again.",
    forbidden: "You do not have permission to save this sale.",
    failed: "The sale could not be saved. Nothing was saved. Try again.",
  },
};

export type PosSaveWords = typeof AR;

export function posSaveWords(language: AppLanguage): PosSaveWords {
  return language === "en" ? EN : AR;
}

/** The message for a code; a code that is not known gets the general one (never an empty text). */
export function posSaveMessage(code: string | undefined, language: AppLanguage): string {
  const errors = posSaveWords(language).errors as Record<string, string>;
  // an own key only: "toString" or "__proto__" is not a code
  return (code !== undefined && Object.hasOwn(errors, code) ? errors[code] : undefined) ?? errors["failed"] ?? "";
}

/**
 * The message for what `createSale` threw. Only the `code` and the `line` of the error are read, never its text. When the core names a line that is in the cart,
 * the name of that product is added in brackets.
 */
export function posSaveFailureMessage(error: unknown, cart: PosCart, language: AppLanguage): string {
  const raw = error as { code?: unknown; line?: unknown } | null | undefined;
  const code = typeof raw?.code === "string" ? raw.code : undefined;
  const base = posSaveMessage(code, language);
  const line = typeof raw?.line === "number" && Number.isSafeInteger(raw.line) && raw.line >= 0 ? cart[raw.line] : undefined;
  return line === undefined ? base : `${base} (${line.name})`;
}

export interface PosSavedLike {
  readonly invoiceNo: string;
  readonly totals: { readonly subtotal: number; readonly discount: number; readonly tax: number; readonly total: number };
}
export interface PosSavedRow { readonly label: string; readonly value: string }

/** The figures of a saved sale, as decided by the core. A discount or a tax of 0 is not listed; the invoice number and the total always are. */
export function posSavedRows(saved: PosSavedLike, language: AppLanguage): PosSavedRow[] {
  const words = posSaveWords(language);
  const rows: PosSavedRow[] = [{ label: words.invoice, value: saved.invoiceNo }, { label: words.subtotal, value: formatCashAmount(saved.totals.subtotal) }];
  if (saved.totals.discount !== 0) rows.push({ label: words.discount, value: formatCashAmount(saved.totals.discount) });
  if (saved.totals.tax !== 0) rows.push({ label: words.tax, value: formatCashAmount(saved.totals.tax) });
  rows.push({ label: words.total, value: formatCashAmount(saved.totals.total) });
  return rows;
}
