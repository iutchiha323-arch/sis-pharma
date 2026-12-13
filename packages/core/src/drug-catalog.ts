// Task 4.7.2. Read the global medicine catalog: list, search and details. Read only: adding and editing are task 4.7.3.
// The storage layer checks the permission (`drugs.view` or `products.view`, see ACCESS_POLICY) and refuses without it.
// Nothing here writes, derives or fills in medicine data: only what an entry holds is returned, with its source.
// An inactive entry is hidden unless it is asked for (`status: "inactive" | "all"`) or fetched by its id.
import { foldForSearch } from "./products.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
interface Reader {
  list(table: string, options?: {
    where?: Record<string, string>;
    orderBy?: readonly { column: string }[];
    limit?: number;
    offset?: number;
  }): Promise<Row[]>;
  get(table: string, id: string): Promise<Row | undefined>;
}
/** Same shape as Storage of @sis/db. */
export interface DrugCatalogStore {
  read<T>(scope: Scope, work: (reader: Reader) => Promise<T>): Promise<T>;
}

export const DRUG_PAGE_DEFAULT = 50;
export const DRUG_PAGE_MAX = 200;

export type DrugStatus = "active" | "inactive";
export type DrugStatusFilter = DrugStatus | "all";
export type DrugCatalogErrorCode = "invalid" | "not_found" | "forbidden" | "failed";

export class DrugCatalogError extends Error {
  readonly code: DrugCatalogErrorCode;
  constructor(code: DrugCatalogErrorCode) {
    super(`drug catalog error: ${code}`); // never include the search text or the id
    this.name = "DrugCatalogError";
    this.code = code;
  }
}

export interface DrugSummary {
  id: string;
  brandName: string;
  genericName: string | null;
  activeIngredient: string | null;
  strength: string | null;
  dosageForm: string | null;
  packageSize: string | null;
  manufacturer: string | null;
  barcode: string | null;
  /** Where the entry came from (always known). */
  source: string;
  status: DrugStatus;
}
export interface DrugDetail extends DrugSummary {
  country: string | null;
  classification: string | null;
  /** When the source last updated the entry (Unix time), if the source said. */
  sourceUpdatedAt: number | null;
  /** The version a later edit must quote (task 4.7.3). */
  rowVersion: number;
  createdAt: number;
  updatedAt: number;
}
export interface DrugPage { items: DrugSummary[]; total: number }
export interface DrugSearchOptions {
  query?: string | undefined;
  /** Default "active". */
  status?: DrugStatusFilter | undefined;
  /** 1..200, default 50. */
  limit?: number | undefined;
  offset?: number | undefined;
}

export interface CatalogSearchFields {
  brandName: string;
  genericName?: string | null | undefined;
  activeIngredient?: string | null | undefined;
  strength?: string | null | undefined;
  dosageForm?: string | null | undefined;
  packageSize?: string | null | undefined;
  manufacturer?: string | null | undefined;
  barcode?: string | null | undefined;
}

/** The text stored in `search_text` (written by task 4.7.3): the searchable fields, folded like a product search. */
export function buildCatalogSearchText(fields: CatalogSearchFields): string {
  return foldForSearch(
    [fields.brandName, fields.genericName, fields.activeIngredient, fields.strength, fields.dosageForm,
      fields.packageSize, fields.manufacturer, fields.barcode]
      .filter((v): v is string => typeof v === "string" && v.trim() !== "")
      .join(" "),
  );
}

const text = (row: Row, column: string): string | null => {
  const v = row[column];
  return typeof v === "string" ? v : null;
};
const whole = (row: Row, column: string): number => Number(row[column] ?? 0);

function summary(row: Row): DrugSummary {
  return {
    id: String(row["id"]),
    brandName: String(row["brand_name"]),
    genericName: text(row, "generic_name"),
    activeIngredient: text(row, "active_ingredient"),
    strength: text(row, "strength"),
    dosageForm: text(row, "dosage_form"),
    packageSize: text(row, "package_size"),
    manufacturer: text(row, "manufacturer"),
    barcode: text(row, "barcode"),
    source: String(row["source"]),
    status: row["status"] === "inactive" ? "inactive" : "active",
  };
}

function detail(row: Row): DrugDetail {
  return {
    ...summary(row),
    country: text(row, "country"),
    classification: text(row, "classification"),
    sourceUpdatedAt: row["source_updated_at"] === null || row["source_updated_at"] === undefined ? null : Number(row["source_updated_at"]),
    rowVersion: whole(row, "row_version"),
    createdAt: whole(row, "created_at"),
    updatedAt: whole(row, "updated_at"),
  };
}

const PAGE = 1000;
/** Reads every matching row, a page at a time: the storage layer returns at most 1000 per call. */
async function everything(reader: Reader, status: DrugStatusFilter): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await reader.list("medicine_catalog_entries", {
      ...(status === "all" ? {} : { where: { status } }),
      orderBy: [{ column: "brand_name" }, { column: "id" }],
      limit: PAGE,
      offset: rows.length,
    });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

const failure = (error: unknown): DrugCatalogError =>
  error instanceof DrugCatalogError ? error
    : new DrugCatalogError((error as { code?: unknown } | null)?.code === "forbidden" ? "forbidden" : "failed");

/**
 * Catalog entries by name. Every word of the search must appear in the brand name, generic name, active ingredient,
 * strength, form, package size, manufacturer or barcode (case, Arabic marks, the usual Arabic spellings and Arabic digits
 * do not matter). The search looks at the fields themselves, so it also finds entries whose stored `search_text` is old.
 * Ordered by brand name. `total` counts all matches; `items` holds the page asked for.
 */
export async function searchDrugCatalog(store: DrugCatalogStore, scope: Scope, options: DrugSearchOptions = {}): Promise<DrugPage> {
  const status = options.status ?? "active";
  const limit = options.limit ?? DRUG_PAGE_DEFAULT;
  const offset = options.offset ?? 0;
  const query = options.query ?? "";
  if (
    typeof query !== "string" || !["active", "inactive", "all"].includes(status) ||
    !Number.isInteger(limit) || limit < 1 || limit > DRUG_PAGE_MAX || !Number.isInteger(offset) || offset < 0
  ) throw new DrugCatalogError("invalid");
  const folded = foldForSearch(query);
  const words = folded === "" ? [] : folded.split(" ");
  try {
    return await store.read(scope, async (r) => {
      const rows = await everything(r, status);
      const found = words.length === 0 ? rows : rows.filter((row) => {
        const haystack = foldForSearch([
          row["brand_name"], row["generic_name"], row["active_ingredient"], row["strength"], row["dosage_form"],
          row["package_size"], row["manufacturer"], row["barcode"], row["search_text"],
        ].filter((v) => typeof v === "string").join(" "));
        return words.every((w) => haystack.includes(w));
      });
      return { total: found.length, items: found.slice(offset, offset + limit).map(summary) };
    });
  } catch (error) {
    throw failure(error);
  }
}

/** One entry with everything it holds, active or not. `not_found` when there is no such entry. */
export async function getDrugCatalogEntry(store: DrugCatalogStore, scope: Scope, id: string): Promise<DrugDetail> {
  if (typeof id !== "string" || id.length !== 36) throw new DrugCatalogError("invalid");
  try {
    const row = await store.read(scope, (r) => r.get("medicine_catalog_entries", id));
    if (!row) throw new DrugCatalogError("not_found");
    return detail(row);
  } catch (error) {
    throw failure(error);
  }
}
