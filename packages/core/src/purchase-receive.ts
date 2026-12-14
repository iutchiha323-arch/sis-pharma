// Task 4.15. Receiving the goods of a purchase invoice: the draft of 4.14 becomes `completed` and its quantities go onto the shelf.
//
// One operation, `receivePurchase` (needs `purchases.receive`), in ONE transaction:
//  - the invoice must be a draft with at least one line (`not_draft` otherwise: a received or cancelled invoice is never received again);
//  - every line is received IN FULL: one `purchase_receive` movement per line, through `applyStockMovement` of 4.10 (the one door stock goes
//    through), for the BASE quantity of the line (`unitQuantity x unitFactor`, already kept on the line), into the chosen location;
//  - the invoice becomes `completed`. After that its lines and amounts can never change (the database refuses it too).
//  An invoice of a purchase order may bring in a PART of the order (4.17): the order then becomes `partially_received`, and `received` once every
//  line has arrived in full. Purchase orders are 4.16; returns are 4.26.
//
// Rules kept here (docs/SPEC.md):
//  - Expired medicine is never brought in as sellable stock by mistake: a line whose batch has expired since the draft was written refuses the
//    WHOLE receipt (`batch_expired`). An inactive product or batch refuses it too. Nothing is written for a refused receipt (rule 9, rule 12).
//  - Every movement carries `reference_type = purchase` and the invoice id, so a balance can always be explained by its documents.
//  - Prices and costs are NOT touched here: the cost of a batch was set when the batch was created (4.14) and an existing batch keeps its cost.
//    Money entries and supplier balances are 5.9 and 5.12.
//  - A stale copy is refused (`conflict`). The audit event holds numbers only: lines and units, never an invoice number, batch or amount.
//    What is thrown inside a transaction is wrapped by the storage layer: our own reason is kept, as customers.ts does.
import { expiryOf } from "./batches.ts";
import { orderProgress } from "./purchase-order-receiving.ts";
import { applyStockMovement, StockError, todayText } from "./stock.ts";

type Row = Record<string, string | number | null>;
type Scope = { pharmacyId: string; userId: string };
type Condition = string | number | null | { op: "in"; value: readonly string[] };
interface ListOptions {
  where?: Record<string, Condition>;
  orderBy?: readonly { column: string; desc?: boolean }[];
  limit?: number;
  offset?: number;
}
interface Reader {
  get(table: string, id: string): Promise<Row | undefined>;
  list(table: string, options?: ListOptions): Promise<Row[]>;
  can(permission: string): boolean;
  require(permission: string): void;
}
interface Writer extends Reader {
  insert(table: string, values: Row): Promise<string>;
  update(table: string, id: string, patch: Row, expectedVersion?: number): Promise<void>;
  audit(event: { action: string; entityType: string; entityId: string; metadata?: Record<string, string> }): Promise<unknown>;
}
/** Same shape as Storage of @sis/db. */
export interface PurchaseReceiveStore {
  transaction<T>(scope: Scope, work: (tx: Writer) => Promise<T>, operation?: { action: string; entityType: string }): Promise<T>;
}

export const RECEIVE_PERMISSION = "purchases.receive";
export const RECEIVE_REFERENCE_TYPE = "purchase";

export type PurchaseReceiveErrorCode =
  | "purchase_invalid" | "location_invalid" | "purchase_not_found" | "not_draft" | "no_lines" | "product_not_found" | "product_inactive"
  | "batch_not_found" | "batch_mismatch" | "batch_inactive" | "batch_expired" | "location_not_found" | "location_inactive" | "quantity_invalid"
  | "conflict" | "forbidden" | "failed" | "order_not_open" | "order_mismatch" | "order_over_received";

export class PurchaseReceiveError extends Error {
  readonly code: PurchaseReceiveErrorCode;
  constructor(code: PurchaseReceiveErrorCode) {
    super(`purchase receive error: ${code}`); // never include typed values
    this.name = "PurchaseReceiveError";
    this.code = code;
  }
}
const fail = (code: PurchaseReceiveErrorCode): PurchaseReceiveError => new PurchaseReceiveError(code);

const FROM_STOCK: Readonly<Record<string, PurchaseReceiveErrorCode>> = {
  product_not_found: "product_not_found", batch_not_found: "batch_not_found", batch_mismatch: "batch_mismatch",
  location_not_found: "location_not_found", quantity_invalid: "quantity_invalid", conflict: "conflict", forbidden: "forbidden",
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (today: string | undefined): string => (today !== undefined && DATE.test(today) ? today : todayText());
const text = (value: string | number | null | undefined): string => String(value);
const whole = (value: string | number | null | undefined): number => Number(value);

export interface ReceiveOptions {
  /** Where the goods are put (a storage location id). `null` or left out: no location. One location for the whole receipt. */
  locationId?: string | null | undefined;
  /** The `version` of the invoice the person saw (from `getPurchase`). If it changed since, nothing is saved (`conflict`). */
  expectedVersion?: number | undefined;
}
export interface ReceivedLine { itemId: string; productId: string; batchId: string; movementId: string; quantity: number; quantityAfter: number }
export interface PurchaseReceiveResult {
  purchaseId: string;
  lines: ReceivedLine[];
  /** Base units brought in, over all lines. */
  units: number;
}

const PAGE = 1000;
async function items(tx: Reader, purchaseId: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await tx.list("purchase_items", { where: { purchase_id: purchaseId }, limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/**
 * Receives a draft invoice in full, in one transaction. Needs `purchases.receive`. Refused (nothing written) when: the invoice is not found
 * or is not a draft, has no lines, a product or batch is inactive, a batch has expired, a location does not exist, or the copy is stale.
 * `today` is for tests.
 */
export async function receivePurchase(
  store: PurchaseReceiveStore, scope: Scope, purchaseId: string, options: ReceiveOptions = {}, extra: { today?: string } = {},
): Promise<PurchaseReceiveResult> {
  if (typeof purchaseId !== "string" || purchaseId === "") throw fail("purchase_invalid");
  const locationId = options.locationId ?? null;
  if (locationId !== null && (typeof locationId !== "string" || locationId === "")) throw fail("location_invalid");
  const version = options.expectedVersion;
  if (version !== undefined && (typeof version !== "number" || !Number.isSafeInteger(version))) throw fail("conflict");
  const today = dayOf(extra.today);
  let reason: PurchaseReceiveError | undefined;
  try {
    return await store.transaction(scope, async (tx) => {
      try {
        tx.require(RECEIVE_PERMISSION);
        const purchase = await tx.get("purchases", purchaseId);
        if (purchase === undefined) throw fail("purchase_not_found");
        if (purchase["status"] !== "draft") throw fail("not_draft");
        if ((await tx.list("inventory_movements", { where: { reference_type: RECEIVE_REFERENCE_TYPE, reference_id: purchaseId }, limit: 1 })).length > 0) throw fail("not_draft");
        const lines = await items(tx, purchaseId);
        if (lines.length === 0) throw fail("no_lines");
        lines.sort((a, b) => text(a["id"]).localeCompare(text(b["id"])));

        // pass 1: check every line, write nothing
        for (const line of lines) {
          const product = await tx.get("products", text(line["product_id"]));
          if (product === undefined) throw fail("product_not_found");
          if (product["status"] !== "active") throw fail("product_inactive");
          const batch = await tx.get("batches", text(line["batch_id"]));
          if (batch === undefined) throw fail("batch_not_found");
          if (batch["status"] !== "active") throw fail("batch_inactive");
          if (expiryOf(text(batch["expiry_date"]), today).state === "expired") throw fail("batch_expired");
        }
        if (locationId !== null) {
          const place = (await tx.list("storage_locations", { where: { id: locationId }, limit: 1 }))[0];
          if (place === undefined) throw fail("location_not_found");
          if (place["status"] !== "active") throw fail("location_inactive");
        }

        // 4.17: an invoice of an order may bring in a PART of what was ordered, never more than is still waiting (the invoices already
        // received count). A product that is not in the order is refused (`order_mismatch`).
        const orderId = purchase["order_id"] ? text(purchase["order_id"]) : null;
        let orderDone = false;
        if (orderId !== null) {
          const state = (await tx.get("purchase_orders", orderId))?.["status"];
          if (state !== "approved" && state !== "partially_received") throw fail("order_not_open");
          const waiting = new Map<string, number>(); // base units still to come, per product
          for (const l of await orderProgress(tx, orderId)) waiting.set(l.productId, (waiting.get(l.productId) ?? 0) + l.remainingQuantity);
          const arriving = new Map<string, number>();
          for (const l of lines) arriving.set(text(l["product_id"]), (arriving.get(text(l["product_id"])) ?? 0) + whole(l["quantity"]));
          for (const [productId, units] of arriving) {
            const left = waiting.get(productId);
            if (left === undefined) throw fail("order_mismatch");
            if (units > left) throw fail("order_over_received");
          }
          orderDone = [...waiting].every(([productId, left]) => (arriving.get(productId) ?? 0) === left);
        }

        // pass 2: the invoice first (a stale copy stops here), then one movement per line
        await tx.update("purchases", purchaseId, { status: "completed" }, version);
        const received: ReceivedLine[] = [];
        for (const line of lines) {
          const quantity = whole(line["quantity"]);
          const moved = await applyStockMovement(tx, {
            productId: text(line["product_id"]), batchId: text(line["batch_id"]), locationId, type: "purchase_receive", quantity,
            referenceType: RECEIVE_REFERENCE_TYPE, referenceId: purchaseId,
          }, { today });
          received.push({ itemId: text(line["id"]), productId: text(line["product_id"]), batchId: text(line["batch_id"]), movementId: moved.movementId, quantity, quantityAfter: moved.quantityAfter });
        }
        if (orderId !== null) {
          const next = orderDone ? "received" : "partially_received";
          await tx.update("purchase_orders", orderId, { status: next });
          await tx.audit({ action: "purchase_order.receive", entityType: "purchase_order", entityId: orderId, metadata: { purchase: purchaseId, status: next } });
        }
        const units = received.reduce((sum, l) => sum + l.quantity, 0);
        await tx.audit({ action: "purchase.receive", entityType: "purchase", entityId: purchaseId, metadata: { lines: String(received.length), units: String(units) } });
        return { purchaseId, lines: received, units };
      } catch (error) {
        if (error instanceof PurchaseReceiveError) reason = error;
        else if (error instanceof StockError) reason = fail(FROM_STOCK[error.code] ?? "failed");
        throw error;
      }
    }, { action: "purchase.receive", entityType: "purchase" });
  } catch (error) {
    if (reason) throw reason;
    const code = (error as { code?: unknown } | null)?.code;
    throw fail(code === "conflict" ? "conflict" : code === "forbidden" ? "forbidden" : code === "not_found" ? "purchase_not_found" : "failed");
  }
}
