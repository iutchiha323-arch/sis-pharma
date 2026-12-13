// Task 4.4. The product list and its search. Read only: adding and editing are task 4.5.
// The storage layer checks `products.view` and never returns the purchase price without its own permission; prices are not read here.

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  list(table: string, options?: {
    where?: Record<string, string>;
    orderBy?: readonly { column: string }[];
    limit?: number;
    offset?: number;
  }): Promise<Row[]>;
}
/** Same shape as Storage of @sis/db. */
export interface ProductStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export interface ProductSummary {
  id: string; sku: string; name: string; baseUnit: string; category: string | null; status: "active" | "inactive";
}
export interface ProductPage { items: ProductSummary[]; total: number }

export class ProductError extends Error {
  readonly code: "forbidden" | "failed";
  constructor(code: "forbidden" | "failed") {
    super(`product error: ${code}`); // never include the search text
    this.name = "ProductError";
    this.code = code;
  }
}

/** Letter case, Arabic marks and the usual spellings (أ إ آ / ا, ة / ه, ى / ي) and Arabic digits do not matter in a search. */
export function foldForSearch(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/gu, " ")
    .trim();
}

const PAGE = 1000;
/** Reads every row, a page at a time: the storage layer returns at most 1000 per call. */
async function everything(reader: Reader, table: string, orderBy?: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list(table, { limit: PAGE, offset: rows.length, ...(orderBy ? { orderBy: [{ column: orderBy }] } : {}) });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/**
 * Products by name. Every word of the search must appear in the name or SKU, or the whole text in an active barcode.
 * `total` counts all matches; `items` holds the first `limit` of them.
 */
export async function searchProducts(store: ProductStore, scope: Scope, query = "", limit = 50): Promise<ProductPage> {
  const text = foldForSearch(query);
  const words = text === "" ? [] : text.split(" ");
  try {
    return await store.read(scope, async (r) => {
      const products = await everything(r, "products", "name");
      const byBarcode = new Set(
        text === "" ? [] : (await everything(r, "product_barcodes"))
          .filter((b) => b["status"] === "active" && foldForSearch(String(b["barcode"])).includes(text))
          .map((b) => String(b["product_id"])),
      );
      const found = products.filter((p) => {
        if (words.length === 0 || byBarcode.has(String(p["id"]))) return true;
        const haystack = foldForSearch(`${String(p["name"])} ${String(p["sku"])}`);
        return words.every((w) => haystack.includes(w));
      });
      const categories = new Map((await everything(r, "categories")).map((c) => [String(c["id"]), String(c["name"])]));
      return {
        total: found.length,
        items: found.slice(0, limit).map((p): ProductSummary => ({
          id: String(p["id"]),
          sku: String(p["sku"]),
          name: String(p["name"]),
          baseUnit: String(p["base_unit"]),
          category: p["category_id"] === null ? null : (categories.get(String(p["category_id"])) ?? null),
          status: p["status"] === "inactive" ? "inactive" : "active",
        })),
      };
    });
  } catch (error) {
    throw new ProductError((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");
  }
}
