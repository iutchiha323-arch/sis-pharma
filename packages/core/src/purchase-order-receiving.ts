// Task 4.17. Receiving a purchase order in PARTS. No column and no migration: what has arrived is read from the COMPLETED invoices of the order
// (`purchases.order_id`), so it can never disagree with the stock movements those invoices made.
//
// An order line counts as received by the base units of the completed invoices of the same product, filled into the lines of that product in
// the order they were written. A draft or void invoice counts for nothing.
// The discount and the tax of an order line, and the discount of the whole order, are split between the deliveries by the CUMULATIVE share
// (floor of the total x delivered so far / ordered, minus what was already given), so the deliveries always add up to the order, to the last unit.
// Pure: nothing here writes, reads the clock or checks a permission. The callers do.

type Row = Record<string, string | number | null>;
interface ListOptions {
  where?: Record<string, string | number | null>;
  limit?: number;
  offset?: number;
}
/** Anything that can list rows: a read or a write transaction of the storage layer. */
export interface OrderReader {
  list(table: string, options?: ListOptions): Promise<Row[]>;
}

const text = (value: string | number | null | undefined): string => String(value);
const whole = (value: string | number | null | undefined): number => Number(value);
const PAGE = 1000;

async function every(r: OrderReader, table: string, where: Record<string, string | number | null>): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const page = await r.list(table, { where, limit: PAGE, offset: rows.length });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

/** One line of an order and how much of it has arrived. Quantities are in BASE units. */
export interface OrderLineProgress {
  readonly itemId: string;
  readonly productId: string;
  readonly unitId: string | null;
  readonly unitFactor: number;
  /** The count in the unit of the line, as ordered. */
  readonly orderedUnits: number;
  readonly orderedQuantity: number;
  readonly receivedQuantity: number;
  readonly remainingQuantity: number;
  readonly unitPrice: number;
  readonly discount: number;
  readonly tax: number;
}

/** The lines of an order with what the COMPLETED invoices of the order already brought in. */
export async function orderProgress(r: OrderReader, orderId: string): Promise<OrderLineProgress[]> {
  const items = await every(r, "purchase_order_items", { purchase_order_id: orderId });
  items.sort((a, b) => whole(a["created_at"]) - whole(b["created_at"]) || text(a["id"]).localeCompare(text(b["id"])));
  const arrived = new Map<string, number>();
  for (const invoice of await every(r, "purchases", { order_id: orderId, status: "completed" })) {
    for (const line of await every(r, "purchase_items", { purchase_id: text(invoice["id"]) })) {
      arrived.set(text(line["product_id"]), (arrived.get(text(line["product_id"])) ?? 0) + whole(line["quantity"]));
    }
  }
  return items.map((item): OrderLineProgress => {
    const productId = text(item["product_id"]);
    const ordered = whole(item["quantity"]);
    const pool = arrived.get(productId) ?? 0;
    const taken = Math.min(pool, ordered);
    arrived.set(productId, pool - taken);
    return {
      itemId: text(item["id"]), productId, unitId: item["product_unit_id"] === null || item["product_unit_id"] === undefined ? null : text(item["product_unit_id"]),
      unitFactor: whole(item["unit_factor"]), orderedUnits: whole(item["unit_quantity"]), orderedQuantity: ordered,
      receivedQuantity: taken, remainingQuantity: ordered - taken,
      unitPrice: whole(item["unit_price"]), discount: whole(item["discount"]), tax: whole(item["tax"]),
    };
  });
}

/** True when every line of the order has arrived in full. */
export const orderIsComplete = (lines: readonly OrderLineProgress[]): boolean => lines.length > 0 && lines.every((l) => l.remainingQuantity === 0);

/** The part of `total` that belongs to the units from `before` to `after` (of `all`), by cumulative share, so the parts always add up to `total`. */
export function proportionalShare(total: number, before: number, after: number, all: number): number {
  if (total <= 0 || all <= 0 || after <= before) return 0;
  const t = BigInt(total);
  const n = BigInt(all);
  return Number((t * BigInt(after)) / n - (t * BigInt(before)) / n);
}

const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? a : gcd(b, a % b));

/**
 * The part of the discount of the WHOLE order (the amount on top of the line discounts) that belongs to this delivery, by cumulative share of
 * the value. `delivering`: base units arriving now, per order line id.
 */
export function invoiceDiscountShare(lines: readonly OrderLineProgress[], delivering: ReadonlyMap<string, number>, orderInvoiceDiscount: number): number {
  if (orderInvoiceDiscount <= 0) return 0;
  let common = 1n;
  for (const l of lines) {
    const f = BigInt(l.unitFactor);
    common = (common / gcd(common, f)) * f;
  }
  let total = 0n;
  let before = 0n;
  let after = 0n;
  for (const l of lines) {
    const weight = BigInt(l.unitPrice) * (common / BigInt(l.unitFactor)); // the value of one base unit, times `common`
    total += weight * BigInt(l.orderedQuantity);
    before += weight * BigInt(l.receivedQuantity);
    after += weight * BigInt(l.receivedQuantity + (delivering.get(l.itemId) ?? 0));
  }
  if (total === 0n) return 0;
  const t = BigInt(orderInvoiceDiscount);
  return Number((t * after) / total - (t * before) / total);
}
