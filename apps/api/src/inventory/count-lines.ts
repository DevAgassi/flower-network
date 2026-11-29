/** `SC-<n>`: the number the API shows for a stock count. */
export function formatStockCountNumber(n: number): string {
  return `SC-${n}`;
}

/** `counted - expected`: negative is a shortage, positive a surplus, 0 no change. */
export function difference(line: {
  expectedQty: number;
  countedQty: number;
}): number {
  return line.countedQty - line.expectedQty;
}

/** Lines that need a movement (a difference), in their given order. */
export function movingLines<
  T extends { expectedQty: number; countedQty: number },
>(lines: readonly T[]): T[] {
  return lines.filter((l) => difference(l) !== 0);
}

/** Document totals from the line costs: shortage and surplus, by the sign of the difference. */
export function costTotals(lines: readonly { diff: number; cost: bigint }[]): {
  shortageCost: bigint;
  surplusCost: bigint;
} {
  let shortageCost = 0n;
  let surplusCost = 0n;
  for (const { diff, cost } of lines) {
    if (diff < 0) shortageCost += cost;
    else if (diff > 0) surplusCost += cost;
  }
  return { shortageCost, surplusCost };
}

/** The batch whose cost and date found pieces inherit. */
export interface LatestBatch {
  unitCost: bigint;
  receivedAt: Date;
}

/**
 * Picks the batch for every variant: the latest at the location, else the
 * latest in the network, else cost 0 received `now`.
 */
export function resolveLatestBatches(
  variantIds: readonly string[],
  atLocation: ReadonlyMap<string, LatestBatch>,
  inNetwork: ReadonlyMap<string, LatestBatch>,
  now: Date,
): Map<string, LatestBatch> {
  const result = new Map<string, LatestBatch>();
  for (const id of variantIds) {
    result.set(
      id,
      atLocation.get(id) ??
        inNetwork.get(id) ?? { unitCost: 0n, receivedAt: now },
    );
  }
  return result;
}
