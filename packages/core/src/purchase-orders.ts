// Task 4.16.2. Storage operations of purchase requests and purchase orders: create, read, edit a draft.
// Status changes and request -> order conversion are 4.16.3. Nothing here touches stock.
// Read needs purchases.view, writing needs purchases.create. The audit event is written in the same transaction.
import { checkExpiryDate } from "./batches.ts";
import { cleanInvoiceNo, computePurchaseTotals, PurchaseError, type PurchaseStore } from "./purchases.ts";
import { orderIsComplete, orderProgress, type OrderLineProgress } from "./purchase-order-receiving.ts";
import { todayText } from "./stock.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
type Reader = Parameters<Parameters<PurchaseStore["read"]>[1]>[0];
type Writer = Parameters<Parameters<PurchaseStore["transaction"]>[1]>[0];
type Kind = "request" | "order";

export type PurchaseOrderErrorCode =
  | "number_invalid" | "number_taken" | "date_invalid" | "date_future" | "expected_date_invalid" | "note_invalid"
  | "supplier_not_found" | "supplier_inactive" | "lines_invalid" | "line_invalid" | "duplicate_line" | "quantity_invalid"
  | "price_invalid" | "discount_invalid" | "tax_invalid" | "amount_too_large" | "product_not_found" | "product_inactive"
  | "unit_not_found" | "unit_inactive" | "not_found" | "not_draft" | "conflict" | "forbidden" | "filter_invalid" | "failed" | "not_approved" | "status_invalid" | "reason_required" | "has_invoice";

export class PurchaseOrderError extends Error {
  readonly code: PurchaseOrderErrorCode;
  constructor(code: PurchaseOrderErrorCode) {
    super(`purchase order error: ${code}`);
    this.name = "PurchaseOrderError";
    this.code = code;
  }
}
const fail = (code: PurchaseOrderErrorCode) => new PurchaseOrderError(code);

export interface PurchaseDocLine {
  productId: string;
  unitId?: string | null | undefined;
  unitQuantity: number;
  /** Orders only. */
  unitPrice?: number | undefined;
  discount?: number | undefined;
  tax?: number | undefined;
  /** Requests only. */
  note?: string | null | undefined;
}
export interface PurchaseDocInput {
  /** Left out: PR-000001 / PO-000001. */
  number?: string | undefined;
  businessDate?: string | undefined;
  /** Required for an order, optional for a request. */
  supplierId?: string | null | undefined;
  note?: string | null | undefined;
  /** Orders only. */
  expectedDate?: string | null | undefined;
  invoiceDiscount?: number | undefined;
  lines: readonly PurchaseDocLine[];
}
export type PurchaseDocChanges = Partial<Omit<PurchaseDocInput, "number">> & { expectedVersion?: number | undefined };

const SPEC = {
  request: { table: "purchase_requests", items: "purchase_request_items", parent: "purchase_request_id", number: "request_no", prefix: "PR", entity: "purchase_request" },
  order: { table: "purchase_orders", items: "purchase_order_items", parent: "purchase_order_id", number: "order_no", prefix: "PO", entity: "purchase_order" },
} as const;

async function all(r: Reader, table: string, where?: Record<string, string>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await r.list(table, { ...(where ? { where } : {}), limit: 1000, offset: rows.length });
    rows.push(...page);
    if (page.length < 1000) return rows;
  }
}

const id = (value: unknown, code: PurchaseOrderErrorCode): string => {
  if (typeof value !== "string" || value === "") throw fail(code);
  return value;
};
function date(value: unknown, code: PurchaseOrderErrorCode): string {
  const d = checkExpiryDate(value);
  if (!d.ok) throw fail(code);
  return d.date;
}
function note(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw fail("note_invalid");
  const text = value.trim();
  if ([...text].length > 500) throw fail("note_invalid");
  return text === "" ? null : text;
}
function totalsOf(lines: readonly Row[], extra: number) {
  try {
    return computePurchaseTotals(lines.map((l) => ({
      unitQuantity: l["unit_quantity"] as number, unitPrice: l["unit_price"] as number, discount: l["discount"] as number, tax: l["tax"] as number,
    })), extra);
  } catch (e) {
    if (e instanceof PurchaseError) throw fail(e.code as PurchaseOrderErrorCode);
    throw e;
  }
}

/** Checks the lines against the database and turns them into item rows (without the parent id). */
async function buildLines(tx: Reader, kind: Kind, value: unknown): Promise<Row[]> {
  if (!Array.isArray(value) || value.length < 1 || value.length > 200) throw fail("lines_invalid");
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const raw of value as unknown[]) {
    if (typeof raw !== "object" || raw === null) throw fail("line_invalid");
    const line = raw as PurchaseDocLine;
    const productId = id(line.productId, "line_invalid");
    const unitId = line.unitId ?? null;
    const count = line.unitQuantity;
    if (!Number.isSafeInteger(count) || count < 1 || count > 1_000_000) throw fail("quantity_invalid");
    const key = `${productId}|${unitId ?? ""}`;
    if (seen.has(key)) throw fail("duplicate_line");
    seen.add(key);
    const product = await tx.get("products", productId);
    if (!product) throw fail("product_not_found");
    if (product["status"] !== "active") throw fail("product_inactive");
    let factor = 1;
    if (unitId !== null) {
      const unit = await tx.get("product_units", id(unitId, "line_invalid"));
      if (!unit || unit["product_id"] !== productId) throw fail("unit_not_found");
      if (unit["status"] !== "active") throw fail("unit_inactive");
      factor = Number(unit["factor"]);
    }
    if (count * factor > 1_000_000_000) throw fail("quantity_invalid");
    const row: Row = { product_id: productId, product_unit_id: unitId, unit_quantity: count, unit_factor: factor, quantity: count * factor };
    if (kind === "request") row["note"] = note(line.note);
    else {
      Object.assign(row, { unit_price: line.unitPrice as number, discount: line.discount ?? 0, tax: line.tax ?? 0 });
      row["line_total"] = totalsOf([row], 0).lineTotals[0] as number;
    }
    rows.push(row);
  }
  return rows;
}

/** Header fields that were given, validated. `undefined` means "not given". */
function header(kind: Kind, c: PurchaseDocChanges, today: string): Row {
  const out: Row = {};
  if (c.businessDate !== undefined) {
    out["business_date"] = date(c.businessDate, "date_invalid");
    if ((out["business_date"] as string) > today) throw fail("date_future");
  }
  if (c.note !== undefined) out["note"] = note(c.note);
  if (c.supplierId !== undefined) out["supplier_id"] = c.supplierId === null && kind === "request" ? null : id(c.supplierId, "supplier_not_found");
  if (kind === "order" && c.expectedDate !== undefined) out["expected_date"] = c.expectedDate === null ? null : date(c.expectedDate, "expected_date_invalid");
  return out;
}

async function checkSupplier(tx: Reader, supplierId: unknown): Promise<void> {
  if (supplierId === null || supplierId === undefined) return;
  const supplier = await tx.get("suppliers", String(supplierId));
  if (!supplier) throw fail("supplier_not_found");
  if (supplier["status"] !== "active") throw fail("supplier_inactive");
}

/** The storage layer wraps what is thrown inside it: keep our own reason. */
async function run<T>(start: (keep: <R>(work: Promise<R>) => Promise<R>) => Promise<T>): Promise<T> {
  let reason: PurchaseOrderError | undefined;
  try {
    return await start((work) => work.catch((e: unknown) => {
      if (e instanceof PurchaseOrderError) reason = e;
      throw e;
    }));
  } catch (error) {
    if (reason) throw reason;
    if (error instanceof PurchaseOrderError) throw error;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "unique" ? "number_taken" : code === "conflict" || code === "forbidden" || code === "not_found" ? code : "failed");
  }
}

async function create(kind: Kind, store: PurchaseStore, scope: Scope, input: PurchaseDocInput, today = todayText()): Promise<{ id: string; number: string }> {
  const s = SPEC[kind];
  return run((keep) => store.transaction(scope, (tx) => keep((async () => {
    tx.require("purchases.create");
    const head = header(kind, { ...input, businessDate: input.businessDate ?? today }, today);
    if (kind === "order" && !head["supplier_id"]) throw fail("supplier_not_found");
    if (head["expected_date"] && (head["expected_date"] as string) < (head["business_date"] as string)) throw fail("expected_date_invalid");
    await checkSupplier(tx, head["supplier_id"]);
    const lines = await buildLines(tx, kind, input.lines);
    const taken = new Set((await all(tx, s.table)).map((r) => String(r[s.number]).toUpperCase()));
    let number: string;
    if (input.number === undefined) {
      let n = taken.size + 1;
      do number = `${s.prefix}-${String(n++).padStart(6, "0")}`; while (taken.has(number));
    } else {
      try { number = cleanInvoiceNo(input.number); } catch { throw fail("number_invalid"); }
      if (taken.has(number.toUpperCase())) throw fail("number_taken");
    }
    if (kind === "order") {
      const t = totalsOf(lines, input.invoiceDiscount ?? 0);
      Object.assign(head, { subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total });
    }
    const docId = await tx.insert(s.table, { ...head, [s.number]: number, status: "draft" });
    for (const line of lines) await tx.insert(s.items, { ...line, [s.parent]: docId });
    await tx.audit({ action: `${s.entity}.create`, entityType: s.entity, entityId: docId, metadata: { lines: String(lines.length) } });
    return { id: docId, number };
  })()), { action: `${s.entity}.create`, entityType: s.entity }));
}

const LINE_KEYS = ["product_id", "product_unit_id", "unit_quantity", "unit_factor", "unit_price", "discount", "tax", "note"];
const signature = (rows: readonly Row[]) => rows.map((r) => JSON.stringify(LINE_KEYS.map((k) => r[k] ?? null))).sort().join();

async function update(kind: Kind, store: PurchaseStore, scope: Scope, docId: string, changes: PurchaseDocChanges, today = todayText()): Promise<{ changed: boolean }> {
  const s = SPEC[kind];
  return run((keep) => store.transaction(scope, (tx) => keep((async () => {
    tx.require("purchases.create");
    const current = await tx.get(s.table, id(docId, "not_found"));
    if (!current) throw fail("not_found");
    if (current["status"] !== "draft") throw fail("not_draft");
    if (changes.expectedVersion !== undefined && changes.expectedVersion !== current["row_version"]) throw fail("conflict");
    const next = header(kind, changes, today);
    const patch: Row = {};
    for (const [k, v] of Object.entries(next)) if (v !== current[k]) patch[k] = v;
    const merged = { ...current, ...patch };
    if (merged["expected_date"] && String(merged["expected_date"]) < String(merged["business_date"])) throw fail("expected_date_invalid");
    if ("supplier_id" in patch) await checkSupplier(tx, patch["supplier_id"]);
    const old = await all(tx, s.items, { [s.parent]: docId });
    const lines = changes.lines === undefined ? undefined : await buildLines(tx, kind, changes.lines);
    const linesChanged = lines !== undefined && signature(lines) !== signature(old);
    if (kind === "order") {
      const kept = Number(current["discount"]) - old.reduce((sum, l) => sum + Number(l["discount"]), 0);
      const t = totalsOf(linesChanged ? lines : old, changes.invoiceDiscount ?? kept);
      for (const [k, v] of Object.entries({ subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total })) if (v !== current[k]) patch[k] = v;
    }
    const fields = Object.keys(patch);
    if (fields.length === 0 && !linesChanged) return { changed: false };
    // An update must set something: rewriting the date still bumps row_version when only the lines changed.
    await tx.update(s.table, docId, fields.length ? patch : { business_date: current["business_date"] as string }, changes.expectedVersion);
    if (linesChanged) {
      for (const item of old) await tx.remove(s.items, String(item["id"]));
      for (const line of lines) {
        const from = old.find((o) => o["product_id"] === line["product_id"] && o["product_unit_id"] === line["product_unit_id"]);
        const link: Row = from?.["request_item_id"] ? { request_item_id: from["request_item_id"] } : {};
        await tx.insert(s.items, { ...line, ...link, [s.parent]: docId });
      }
    }
    await tx.audit({ action: `${s.entity}.update`, entityType: s.entity, entityId: docId, metadata: { fields: [...fields, ...(linesChanged ? ["lines"] : [])].join(",") } });
    return { changed: true };
  })()), { action: `${s.entity}.update`, entityType: s.entity }));
}

async function list(kind: Kind, store: PurchaseStore, scope: Scope, options: { status?: string; limit?: number; offset?: number } = {}): Promise<Row[]> {
  const limit = options.limit ?? 50;
  if (limit > 200) throw fail("filter_invalid");
  return run((keep) => store.read(scope, (r) => keep(r.list(SPEC[kind].table, {
    ...(options.status === undefined ? {} : { where: { status: options.status } }),
    orderBy: [{ column: "business_date", desc: true }, { column: "created_at", desc: true }],
    limit, offset: options.offset ?? 0,
  }))));
}

async function get(kind: Kind, store: PurchaseStore, scope: Scope, docId: string): Promise<{ header: Row; lines: Row[] }> {
  const s = SPEC[kind];
  return run((keep) => store.read(scope, (r) => keep((async () => {
    const head = await r.get(s.table, id(docId, "not_found"));
    if (!head) throw fail("not_found");
    return { header: head, lines: await all(r, s.items, { [s.parent]: docId }) };
  })())));
}

// ---- 4.16.5.3: one document with the names a screen needs.
// The supplier name needs `purchases.view` (the same read that opens the document). Product and unit names need `products.view`:
// without it they are `null` (the screen shows them as hidden, never as an empty or invented name).
export interface PurchaseDocViewLine {
  readonly row: Row;
  readonly productName: string | null;
  readonly baseUnit: string | null;
  /** `null` for the base unit, and when the names are hidden. */
  readonly unitName: string | null;
}
export interface PurchaseDocView {
  readonly header: Row;
  readonly supplierName: string | null;
  readonly namesHidden: boolean;
  readonly lines: readonly PurchaseDocViewLine[];
}

async function view(kind: Kind, store: PurchaseStore, scope: Scope, docId: string): Promise<PurchaseDocView> {
  const s = SPEC[kind];
  return run((keep) => store.read(scope, (r) => keep((async () => {
    const head = await r.get(s.table, id(docId, "not_found"));
    if (!head) throw fail("not_found");
    const items = await all(r, s.items, { [s.parent]: docId });
    const supplierId = head["supplier_id"];
    const supplier = typeof supplierId === "string" && supplierId !== "" ? await r.get("suppliers", supplierId) : undefined;
    const namesHidden = !r.can("products.view");
    const lines: PurchaseDocViewLine[] = [];
    for (const row of items) {
      if (namesHidden) { lines.push({ row, productName: null, baseUnit: null, unitName: null }); continue; }
      const product = await r.get("products", String(row["product_id"]));
      const unitId = row["product_unit_id"];
      const unit = typeof unitId === "string" && unitId !== "" ? await r.get("product_units", unitId) : undefined;
      lines.push({
        row,
        productName: product === undefined ? "" : String(product["name"]),
        baseUnit: product === undefined ? "" : String(product["base_unit"]),
        unitName: unit === undefined ? null : String(unit["name"]),
      });
    }
    return { header: head, supplierName: supplier === undefined ? null : String(supplier["name"]), namesHidden, lines };
  })())));
}

export const getPurchaseRequestView = (store: PurchaseStore, scope: Scope, docId: string) => view("request", store, scope, docId);
export const getPurchaseOrderView = (store: PurchaseStore, scope: Scope, docId: string) => view("order", store, scope, docId);

export const createPurchaseRequest = (store: PurchaseStore, scope: Scope, input: PurchaseDocInput, o: { today?: string } = {}) => create("request", store, scope, input, o.today);
export const updatePurchaseRequest = (store: PurchaseStore, scope: Scope, docId: string, c: PurchaseDocChanges, o: { today?: string } = {}) => update("request", store, scope, docId, c, o.today);
export const listPurchaseRequests = (store: PurchaseStore, scope: Scope, o?: { status?: string; limit?: number; offset?: number }) => list("request", store, scope, o);
export const getPurchaseRequest = (store: PurchaseStore, scope: Scope, docId: string) => get("request", store, scope, docId);
export const createPurchaseOrder = (store: PurchaseStore, scope: Scope, input: PurchaseDocInput, o: { today?: string } = {}) => create("order", store, scope, input, o.today);
export const updatePurchaseOrder = (store: PurchaseStore, scope: Scope, docId: string, c: PurchaseDocChanges, o: { today?: string } = {}) => update("order", store, scope, docId, c, o.today);
export const listPurchaseOrders = (store: PurchaseStore, scope: Scope, o?: { status?: string; limit?: number; offset?: number }) => list("order", store, scope, o);
export const getPurchaseOrder = (store: PurchaseStore, scope: Scope, docId: string) => get("order", store, scope, docId);

// ---- 4.16.3: statuses (draft -> approved -> cancelled) and request -> order conversion.
// Approving and converting need purchases.create; cancelling needs purchases.void. Each step and its audit event share one transaction.

async function move(
  kind: Kind, step: "approve" | "cancel", store: PurchaseStore, scope: Scope, docId: string, reason: string | undefined, expectedVersion: number | undefined,
): Promise<void> {
  const s = SPEC[kind];
  const operation = { action: `${s.entity}.${step}`, entityType: s.entity };
  const why = (reason ?? "").trim();
  if (step === "cancel" && (why === "" || [...why].length > 200)) throw fail("reason_required");
  await run((keep) => store.transaction(scope, (tx) => keep((async () => {
    tx.require(step === "approve" ? "purchases.create" : "purchases.void");
    const current = await tx.get(s.table, id(docId, "not_found"));
    if (!current) throw fail("not_found");
    const status = String(current["status"]);
    if (step === "approve") {
      if (status !== "draft") throw fail("not_draft");
      await checkSupplier(tx, current["supplier_id"]);
      const lines = await all(tx, s.items, { [s.parent]: docId });
      if (lines.length === 0) throw fail("lines_invalid");
      for (const line of lines) {
        if ((await tx.get("products", String(line["product_id"])))?.["status"] !== "active") throw fail("product_inactive");
      }
    } else if (status !== "draft" && status !== "approved") throw fail("status_invalid");
    else if (kind === "order" && (await all(tx, "purchases", { order_id: docId })).some((p) => p["status"] !== "void")) throw fail("has_invoice");
    const patch: Row = step === "approve"
      ? { status: "approved", approved_at: Date.now(), approved_by: scope.userId }
      : { status: "cancelled", cancel_reason: why };
    await tx.update(s.table, docId, patch, expectedVersion);
    await tx.audit({ ...operation, entityId: docId, metadata: { from: status } });
  })()), operation));
}

export const approvePurchaseRequest = (store: PurchaseStore, scope: Scope, docId: string, expectedVersion?: number) => move("request", "approve", store, scope, docId, undefined, expectedVersion);
export const cancelPurchaseRequest = (store: PurchaseStore, scope: Scope, docId: string, reason: string, expectedVersion?: number) => move("request", "cancel", store, scope, docId, reason, expectedVersion);
export const approvePurchaseOrder = (store: PurchaseStore, scope: Scope, docId: string, expectedVersion?: number) => move("order", "approve", store, scope, docId, undefined, expectedVersion);
export const cancelPurchaseOrder = (store: PurchaseStore, scope: Scope, docId: string, reason: string, expectedVersion?: number) => move("order", "cancel", store, scope, docId, reason, expectedVersion);

export interface PurchaseConversion {
  /** Left out: the supplier of the request. */
  supplierId?: string | undefined;
  businessDate?: string | undefined;
  expectedDate?: string | null | undefined;
  invoiceDiscount?: number | undefined;
  /** One price for EVERY line of the request. */
  prices: readonly { requestItemId: string; unitPrice: number; discount?: number | undefined; tax?: number | undefined }[];
  expectedVersion?: number | undefined;
}

/** An approved request becomes one DRAFT order with the same lines; the request is then \`converted\` (final). */
export async function convertRequestToOrder(
  store: PurchaseStore, scope: Scope, requestId: string, input: PurchaseConversion, options: { today?: string } = {},
): Promise<{ id: string; number: string }> {
  const today = options.today ?? todayText();
  const operation = { action: "purchase_request.convert", entityType: "purchase_request" };
  return run((keep) => store.transaction(scope, (tx) => keep((async () => {
    tx.require("purchases.create");
    const request = await tx.get("purchase_requests", id(requestId, "not_found"));
    if (!request) throw fail("not_found");
    if (request["status"] !== "approved") throw fail("not_approved");
    const supplierId = input.supplierId ?? (request["supplier_id"] as string | null);
    if (!supplierId) throw fail("supplier_not_found");
    const head = header("order", { businessDate: input.businessDate ?? today, supplierId, expectedDate: input.expectedDate }, today);
    if (head["expected_date"] && String(head["expected_date"]) < String(head["business_date"])) throw fail("expected_date_invalid");
    await checkSupplier(tx, supplierId);
    const items = await all(tx, "purchase_request_items", { purchase_request_id: requestId });
    const prices = new Map(input.prices.map((p) => [p.requestItemId, p]));
    if (prices.size !== input.prices.length || prices.size !== items.length) throw fail("price_invalid");
    const lines: Row[] = [];
    for (const item of items) {
      const price = prices.get(String(item["id"]));
      if (!price) throw fail("price_invalid");
      if ((await tx.get("products", String(item["product_id"])))?.["status"] !== "active") throw fail("product_inactive");
      const line: Row = {
        request_item_id: item["id"] as string, product_id: item["product_id"] as string, product_unit_id: item["product_unit_id"] as string | null,
        unit_quantity: item["unit_quantity"] as number, unit_factor: item["unit_factor"] as number, quantity: item["quantity"] as number,
        unit_price: price.unitPrice, discount: price.discount ?? 0, tax: price.tax ?? 0,
      };
      line["line_total"] = totalsOf([line], 0).lineTotals[0] as number;
      lines.push(line);
    }
    const t = totalsOf(lines, input.invoiceDiscount ?? 0);
    const taken = new Set((await all(tx, "purchase_orders")).map((r) => String(r["order_no"]).toUpperCase()));
    let n = taken.size + 1;
    let number: string;
    do number = `PO-${String(n++).padStart(6, "0")}`; while (taken.has(number));
    const orderId = await tx.insert("purchase_orders", {
      ...head, order_no: number, request_id: requestId, status: "draft", subtotal: t.subtotal, discount: t.discount, tax: t.tax, total: t.total,
    });
    for (const line of lines) await tx.insert("purchase_order_items", { ...line, purchase_order_id: orderId });
    await tx.update("purchase_requests", requestId, { status: "converted" }, input.expectedVersion);
    await tx.audit({ action: "purchase_order.create", entityType: "purchase_order", entityId: orderId, metadata: { lines: String(lines.length), request: requestId } });
    await tx.audit({ ...operation, entityId: requestId, metadata: { order: orderId } });
    return { id: orderId, number };
  })()), operation));
}

// ---- 4.17: how much of an order has arrived. Needs purchases.view (the same read that opens the order). Writes nothing.
export interface PurchaseOrderReceiving {
  readonly status: string;
  /** Every line has arrived in full. */
  readonly complete: boolean;
  /** Base units, over all lines. */
  readonly orderedQuantity: number;
  readonly receivedQuantity: number;
  readonly lines: readonly OrderLineProgress[];
}

export async function getPurchaseOrderReceiving(store: PurchaseStore, scope: Scope, docId: string): Promise<PurchaseOrderReceiving> {
  return run((keep) => store.read(scope, (r) => keep((async () => {
    const head = await r.get("purchase_orders", id(docId, "not_found"));
    if (!head) throw fail("not_found");
    const lines = await orderProgress(r, docId);
    return {
      status: String(head["status"]), complete: orderIsComplete(lines),
      orderedQuantity: lines.reduce((sum, l) => sum + l.orderedQuantity, 0), receivedQuantity: lines.reduce((sum, l) => sum + l.receivedQuantity, 0), lines,
    };
  })())));
}
