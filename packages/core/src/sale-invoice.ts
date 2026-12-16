// Task 5.2.1. Read-only data for printing one completed sale invoice. No PDF, no write.
import { getSaleDetail, SaleDetailError, type SaleDetail, type SaleDetailStore } from "./sales-detail.ts";
import {
  DOCUMENT_TEMPLATE_KEY,
  defaultDocumentTemplates,
  normalizeDocumentTemplates,
  type DocumentTemplate,
} from "./pharmacy-documents.ts";

type Scope = { pharmacyId: string; userId: string };

export type SaleInvoiceErrorCode =
  | "invalid_id" | "forbidden" | "not_found" | "sale_not_completed" | "empty_sale"
  | "product_name_unavailable" | "identity_corrupt" | "template_corrupt" | "failed";

export class SaleInvoiceError extends Error {
  readonly code: SaleInvoiceErrorCode;
  constructor(code: SaleInvoiceErrorCode) {
    super(`sale invoice error: ${code}`);
    this.name = "SaleInvoiceError";
    this.code = code;
  }
}
const fail = (code: SaleInvoiceErrorCode): SaleInvoiceError => new SaleInvoiceError(code);

export interface SaleInvoiceData {
  sale: SaleDetail;
  pharmacy: { name: string; address: string | null; phone: string | null; currencyCode: string };
  template: DocumentTemplate;
}

const optional = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== "" ? value.trim() : null;

function storedTemplate(value: unknown): DocumentTemplate {
  if (typeof value !== "string") throw fail("template_corrupt");
  try {
    return normalizeDocumentTemplates(JSON.parse(value) as unknown).templates.sale_invoice;
  } catch {
    throw fail("template_corrupt");
  }
}

/**
 * Requires documents.print plus the sale-detail permissions (seller row scope applies).
 * settings.view is NOT required, so a cashier can print without opening Settings.
 */
export async function getSaleInvoiceData(store: SaleDetailStore, scope: Scope, saleId: string): Promise<SaleInvoiceData> {
  let reason: SaleInvoiceError | undefined;
  try {
    // Permission and settings first: a caller who may not print learns nothing about the sale.
    const context = await store.read(scope, async (reader) => {
      try {
        if (!reader.can("documents.print")) throw fail("forbidden");
        const row = await reader.get("pharmacies", scope.pharmacyId);
        if (!row) throw fail("not_found");
        const name = optional(row["name"]);
        const currencyCode = optional(row["currency_code"]);
        if (name === null || currencyCode === null || !/^[A-Z]{3}$/.test(currencyCode)) throw fail("identity_corrupt");
        const rows = await reader.list("settings", { where: { key: DOCUMENT_TEMPLATE_KEY }, limit: 2 });
        if (rows.length > 1) throw fail("template_corrupt");
        const template = rows.length === 0 ? defaultDocumentTemplates().templates.sale_invoice : storedTemplate(rows[0]?.["value"]);
        return { pharmacy: { name, address: optional(row["address"]), phone: optional(row["phone"]), currencyCode }, template };
      } catch (error) {
        if (error instanceof SaleInvoiceError) reason = error;
        throw error;
      }
    });
    const sale = await getSaleDetail(store, scope, saleId);
    if (sale.status !== "completed") throw fail("sale_not_completed");
    if (sale.lines.length === 0) throw fail("empty_sale");
    if (sale.lines.some((line) => !line.productName?.trim())) throw fail("product_name_unavailable");
    return { sale, ...context };
  } catch (error) {
    if (reason) throw reason;
    if (error instanceof SaleInvoiceError) throw error;
    if (error instanceof SaleDetailError) throw fail(error.code);
    throw fail((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}
