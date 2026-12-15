export interface Batch {
  id: string;
  quantity: number;
  expiryDate: string; // YYYY-MM-DD
}

export interface Allocation {
  batchId: string;
  quantity: number;
}

export class InsufficientStockError extends Error {
  readonly requested: number;
  readonly available: number;
  constructor(requested: number, available: number) {
    super(`Insufficient stock: requested ${requested}, available ${available}`);
    this.name = "InsufficientStockError";
    this.requested = requested;
    this.available = available;
  }
}

/**
 * FEFO: يخصص الكمية المطلوبة من الدفعات الأقرب انتهاءً أولاً.
 * - يتجاهل الدفعات المنتهية (expiryDate < today) ولا يبيعها أبداً.
 * - يرمي InsufficientStockError إن لم تكف الكمية الصالحة.
 * - لا يعدّل المدخلات.
 */
export function allocateFefo(
  batches: readonly Batch[],
  requested: number,
  today: string,
): Allocation[] {
  if (!Number.isInteger(requested) || requested <= 0) {
    throw new RangeError("requested must be a positive integer");
  }
  const valid = batches
    .filter((b) => b.quantity > 0 && b.expiryDate >= today)
    .slice()
    .sort((a, b) =>
      a.expiryDate === b.expiryDate
        ? a.id.localeCompare(b.id)
        : a.expiryDate.localeCompare(b.expiryDate),
    );

  const available = valid.reduce((sum, b) => sum + b.quantity, 0);
  if (available < requested) throw new InsufficientStockError(requested, available);

  const result: Allocation[] = [];
  let remaining = requested;
  for (const b of valid) {
    if (remaining === 0) break;
    const take = Math.min(b.quantity, remaining);
    result.push({ batchId: b.id, quantity: take });
    remaining -= take;
  }
  return result;
}
