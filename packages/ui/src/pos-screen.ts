// Task 4.22.3. The words and the small decisions of the POS screen (شاشة نقطة البيع), with no screen code: who may use it, what the totals show,
// how a cart line is written, and the words of the screen. Pure: nothing here reads the database, the clock or the permissions, and nothing throws.
// The cart is 4.22.1 (`pos-cart.ts`), the search and the scan are 4.22.2 (`pos-search.ts`); the screen (`apps/mobile/src/PosScreen.tsx`) joins them
// and calls the core (`searchProducts`, `findProductByBarcode`, `getProductPackaging`).
//
// Rules kept here:
//  - The screen needs `sales.create` (to sell) and `products.view` (to search; the core checks it again on every read). Without the first nothing is shown but a
//    notice; with only the first the cart exists but the search says why it cannot work.
//  - The PRICES and totals on the screen are for showing only: the core reads the price again and decides discount, tax and stock when the sale is saved (4.21).
//  - Not here (on purpose): the save button and the errors of the core (4.22.4), payments (4.23), the camera and external scanner (11.2, 11.3).
import { formatCashAmount } from "./cash-drawer.ts";
import { posLineGross, posSubtotal, type PosCart, type PosCartLine } from "./pos-cart.ts";
import type { AppLanguage } from "./rtl.ts";

export type PosAccess = "none" | "no_products" | "ok";

/** What the person may do on the screen. `granted` is what the storage layer gives (`permissionsOf`). */
export function posAccess(granted: { readonly has: (code: string) => boolean }): PosAccess {
  if (!granted.has("sales.create")) return "none";
  return granted.has("products.view") ? "ok" : "no_products";
}

/** A failed read is `forbidden` when the core says so, and `failed` for everything else (never the text of the error). */
export function posReadFailure(code: string | undefined): "forbidden" | "failed" {
  return code === "forbidden" ? "forbidden" : "failed";
}

// ---------------------------------------------------------------- the cart as shown

export interface PosLineView {
  readonly key: string;
  readonly title: string;
  readonly unitName: string;
  /** Price of ONE of the unit, for reading (`1,200`). */
  readonly priceText: string;
  /** Quantity x price, or an empty text when the figure is too big to be a valid amount. */
  readonly totalText: string;
  /** The quantity as the field starts: whole digits, never a fraction. */
  readonly quantityText: string;
}

export function posLineView(line: PosCartLine): PosLineView {
  const gross = posLineGross(line);
  return {
    key: line.key, title: line.name, unitName: line.unitName, priceText: formatCashAmount(line.unitPrice),
    totalText: gross === null ? "" : formatCashAmount(gross), quantityText: String(line.quantity),
  };
}

export interface PosTotalsView {
  /** Number of lines of the cart. */
  readonly lines: number;
  /** The sum of the lines before any discount or tax (`1,200`), or empty when it is too big. */
  readonly subtotalText: string;
  /** True when a line or the sum is outside the limits of the core: the cart cannot be saved as it is. */
  readonly tooBig: boolean;
}

export function posTotalsView(cart: PosCart): PosTotalsView {
  const subtotal = posSubtotal(cart);
  return { lines: cart.length, subtotalText: subtotal === null ? "" : formatCashAmount(subtotal), tooBig: subtotal === null };
}

/** A typed quantity that may be kept while the person is still typing: it is only used when it reads as a whole number from 1 up. Returns null otherwise. */
export function posQuantityFromText(text: string): number | null {
  const cleaned = text.normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06f0-\u06f9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\s,\u060c\u066c]/gu, "");
  if (!/^\d{1,16}$/.test(cleaned)) return null;
  const value = Number(cleaned);
  return Number.isSafeInteger(value) && value >= 1 ? value : null;
}

// ---------------------------------------------------------------- words

const AR = {
  title: "نقطة البيع",
  note: "الأسعار والمجاميع هنا للعرض. السعر النهائي والخصم والمخزون يقرّرها النظام عند حفظ البيع.",
  loading: "جارٍ التحميل…",
  searching: "جارٍ البحث…",
  noSalePermission: "ليس لديك صلاحية إجراء البيع.",
  noProductsPermission: "لا تملك صلاحية عرض المنتجات، فلا يمكن البحث عنها هنا.",
  searchFailed: "تعذّر البحث. حاول مرة أخرى.",
  searchForbidden: "لا تملك صلاحية البحث عن المنتجات.",
  scanFailed: "تعذّرت قراءة الباركود. حاول مرة أخرى.",
  unitsFailed: "تعذّر قراءة وحدات هذا المنتج. حاول مرة أخرى.",
  retry: "إعادة المحاولة",
  added: "تمت الإضافة إلى السلة.",
  totalTooBig: "مجموع السلة كبير أكثر من اللازم. خفّض الكميات.",
  confirmClear: "تأكيد تفريغ السلة",
  cancel: "إلغاء",
  noPrice: "بلا سعر",
};

const EN: typeof AR = {
  title: "Point of sale",
  note: "Prices and totals here are for reading. The final price, the discount and the stock are decided by the system when the sale is saved.",
  loading: "Loading…",
  searching: "Searching…",
  noSalePermission: "You do not have permission to make sales.",
  noProductsPermission: "You do not have permission to view products, so they cannot be searched here.",
  searchFailed: "The search failed. Try again.",
  searchForbidden: "You do not have permission to search products.",
  scanFailed: "The barcode could not be read. Try again.",
  unitsFailed: "The units of this product could not be read. Try again.",
  retry: "Try again",
  added: "Added to the cart.",
  totalTooBig: "The cart total is too large. Reduce the quantities.",
  confirmClear: "Confirm clearing the cart",
  cancel: "Cancel",
  noPrice: "No price",
};

export type PosScreenWords = typeof AR;

export function posScreenWords(language: AppLanguage): PosScreenWords {
  return language === "en" ? EN : AR;
}
