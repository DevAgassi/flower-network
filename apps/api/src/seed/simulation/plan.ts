import type { Random } from '../random.js';

/** Pieces per pack when ordering from a supplier. */
const PACK_SIZE = { flowers: 10, greenery: 5 } as const;

export interface ReceiptLine {
  variantId: string;
  qty: number;
  /** Kopecks per piece. */
  unitCost: bigint;
}

/**
 * Pure planners of the history simulation: they decide quantities from the
 * state read out of the database and do no I/O, so they are unit-testable.
 */

/**
 * Receipt lines for the variants whose warehouse stock is under its target:
 * `target - stock` rounded up to whole packs, at the base cost times a random
 * factor in `costJitter` (supplier price changes), in whole kopecks.
 */
export function planReceipt(
  variants: readonly { id: string; group: string; baseCost: bigint }[],
  warehouseStock: ReadonlyMap<string, number>,
  warehouseTarget: ReadonlyMap<string, number>,
  random: Random,
  costJitter: readonly [number, number] = [0.9, 1.15],
): ReceiptLine[] {
  const lines: ReceiptLine[] = [];
  for (const variant of variants) {
    const missing =
      (warehouseTarget.get(variant.id) ?? 0) -
      (warehouseStock.get(variant.id) ?? 0);
    if (missing <= 0) continue;
    const pack = PACK_SIZE[variant.group as keyof typeof PACK_SIZE] ?? 1;
    const factor = random.float(costJitter[0], costJitter[1]);
    lines.push({
      variantId: variant.id,
      qty: Math.ceil(missing / pack) * pack,
      unitCost: BigInt(
        Math.max(0, Math.round(Number(variant.baseCost) * factor)),
      ),
    });
  }
  return lines;
}

export interface TransferLine {
  variantId: string;
  qty: number;
}

export interface StorePlan {
  storeId: string;
  lines: TransferLine[];
}

/**
 * Replenishment of stores from one warehouse: per store `min(target - stock,
 * what the warehouse still has)`. The warehouse quantity decreases across the
 * stores of one call, so the plan never ships more than exists. Stores are
 * served in an order that rotates with `dayIndex`, so a shortage does not
 * always hit the same store. Inputs are not changed.
 */
export function planTransfers(
  stores: readonly { id: string }[],
  warehouseAvailable: ReadonlyMap<string, number>,
  storeStock: ReadonlyMap<string, ReadonlyMap<string, number>>,
  storeTarget: ReadonlyMap<string, ReadonlyMap<string, number>>,
  dayIndex: number,
): StorePlan[] {
  if (!stores.length) return [];
  const remaining = new Map(warehouseAvailable);
  const start = ((dayIndex % stores.length) + stores.length) % stores.length;
  const plans: StorePlan[] = [];
  for (let i = 0; i < stores.length; i++) {
    const store = stores[(start + i) % stores.length];
    const stock = storeStock.get(store.id);
    const lines: TransferLine[] = [];
    for (const [variantId, target] of storeTarget.get(store.id) ?? []) {
      const have = remaining.get(variantId) ?? 0;
      const qty = Math.min(target - (stock?.get(variantId) ?? 0), have);
      if (qty <= 0) continue;
      lines.push({ variantId, qty });
      remaining.set(variantId, have - qty);
    }
    if (lines.length) plans.push({ storeId: store.id, lines });
  }
  return plans;
}

export interface ReceivedLine {
  variantId: string;
  qtyReceived: number;
}

/**
 * What the store counts on arrival: with `probability` per transfer one or
 * two lines come up 1-3 pieces short (never below 0).
 */
export function planLosses(
  lines: readonly TransferLine[],
  random: Random,
  probability: number,
): ReceivedLine[] {
  const received = lines.map((l) => ({
    variantId: l.variantId,
    qtyReceived: l.qty,
  }));
  if (!received.length || !random.chance(probability)) return received;
  const count = Math.min(received.length, random.int(1, 2));
  const indexes = received.map((_, i) => i);
  for (const index of random.sample(indexes, count)) {
    const line = received[index];
    line.qtyReceived = Math.max(0, line.qtyReceived - random.int(1, 3));
  }
  return received;
}

export interface OpenBatch {
  id: string;
  variantId: string;
  receivedAt: Date;
  qtyRemaining: number;
}

export interface WiltedLine {
  variantId: string;
  qty: number;
  batchId: string;
  reason: 'wilted';
}

const DAY_MS = 86_400_000;

/**
 * Perishable batches that reached their shelf life at `at`, written off whole
 * and pinned to the batch. Variants with no shelf life never wilt.
 */
export function planWilting(
  openBatches: readonly OpenBatch[],
  shelfLifeOf: (variantId: string) => number | null | undefined,
  at: Date,
): WiltedLine[] {
  const lines: WiltedLine[] = [];
  for (const batch of openBatches) {
    const shelfLife = shelfLifeOf(batch.variantId);
    if (!shelfLife || batch.qtyRemaining <= 0) continue;
    if (at.getTime() - batch.receivedAt.getTime() < shelfLife * DAY_MS)
      continue;
    lines.push({
      variantId: batch.variantId,
      qty: batch.qtyRemaining,
      batchId: batch.id,
      reason: 'wilted',
    });
  }
  return lines;
}

export interface CountLine {
  variantId: string;
  countedQty: number;
  reason?: string;
}

/**
 * A count over a deterministic sample of the variants in stock: 85 % match,
 * 10 % are 1-3 short (never below 0), 5 % are 1-2 over. A reason is given
 * when the count differs.
 */
export function planCount(
  stock: readonly {
    variantId: string;
    physicalQty: number;
    /** Orders the sample; ids differ between runs, a SKU does not. */
    sortKey?: string;
  }[],
  random: Random,
  size: number,
): CountLine[] {
  const key = (s: { variantId: string; sortKey?: string }) =>
    s.sortKey ?? s.variantId;
  const inStock = stock
    .filter((s) => s.physicalQty > 0)
    .sort((a, b) => key(a).localeCompare(key(b)));
  return random.sample(inStock, size).map(({ variantId, physicalQty }) => {
    const roll = random.next();
    if (roll < 0.85) return { variantId, countedQty: physicalQty };
    if (roll < 0.95) {
      return {
        variantId,
        countedQty: Math.max(0, physicalQty - random.int(1, 3)),
        reason: 'Недостача при підрахунку',
      };
    }
    return {
      variantId,
      countedQty: physicalQty + random.int(1, 2),
      reason: 'Лишок при підрахунку',
    };
  });
}
