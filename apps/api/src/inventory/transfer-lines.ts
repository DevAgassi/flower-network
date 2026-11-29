import type { BatchShare } from './batch-plan.js';
import type { StockMovementLine } from './stock-plan.js';

/** A shipped line of a transfer as it arrives at the receiver. */
export interface ArrivingLine {
  variantId: string;
  qtyReceived: number;
  /** The sender batch shares its `transfer_out` took. */
  shares: readonly BatchShare[];
}

/** Ledger lines of a receipt and what each transfer line lost. */
export interface ReceivePlan {
  lines: StockMovementLine[];
  /** Per arriving line, in input order: lost pieces and their cost. */
  losses: { qtyLost: number; lossCost: bigint }[];
}

/**
 * Turns the shipped shares of every line into the receiver's ledger lines.
 * Each share becomes one `transfer_in` that mirrors it (same unit cost and
 * `received_at`, so age and cost survive the move). The pieces that did not
 * arrive are taken from the line's shares oldest first (FIFO, the rule of
 * every removing movement) as `transfer_loss` lines pinned with `fromLine` to
 * the batch their `transfer_in` creates, so the receiver's own stock is never
 * touched. The plan holds no FIFO line, so the order of pinned lines is safe.
 *
 * `qtyReceived` outside `0 … shipped` is a bug of the caller, which checks
 * the request first: a plain `Error`.
 */
export function planReceive(
  locationId: string,
  arriving: readonly ArrivingLine[],
): ReceivePlan {
  const lines: StockMovementLine[] = [];
  const losses = arriving.map((item) => {
    const shares = [...item.shares].sort(fifo);
    const shipped = shares.reduce((n, s) => n + s.qty, 0);
    const { qtyReceived } = item;
    if (
      !Number.isInteger(qtyReceived) ||
      qtyReceived < 0 ||
      qtyReceived > shipped
    ) {
      throw new Error(
        `Received ${qtyReceived} of ${shipped} shipped pieces of ${item.variantId}`,
      );
    }
    let lost = shipped - qtyReceived;
    let lossCost = 0n;
    for (const share of shares) {
      const inLine = lines.length;
      lines.push({
        locationId,
        variantId: item.variantId,
        type: 'transfer_in',
        qty: share.qty,
        batch: { unitCost: share.unitCost, receivedAt: share.receivedAt },
      });
      const take = Math.min(lost, share.qty);
      if (take === 0) continue;
      lines.push({
        locationId,
        variantId: item.variantId,
        type: 'transfer_loss',
        qty: -take,
        fromLine: inLine,
      });
      lost -= take;
      lossCost += BigInt(take) * share.unitCost;
    }
    return { qtyLost: shipped - qtyReceived, lossCost };
  });
  return { lines, losses };
}

function fifo(a: BatchShare, b: BatchShare): number {
  const byDate = a.receivedAt.getTime() - b.receivedAt.getTime();
  if (byDate !== 0) return byDate;
  return a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0;
}
