import { BadRequestException } from '@nestjs/common';
import type { BatchShare } from './batch-plan.js';

/** `WO-<n>`: the number the API shows for a write-off. */
export function formatWriteOffNumber(n: number): string {
  return `WO-${n}`;
}

/** Cost of the pieces a line took: the sum of `qty * unit_cost` of its shares. */
export function shareCost(shares: readonly BatchShare[]): bigint {
  return shares.reduce((sum, s) => sum + BigInt(s.qty) * s.unitCost, 0n);
}

/** Cost of a document: the sum of its line costs. */
export function writeOffTotal(costs: readonly bigint[]): bigint {
  return costs.reduce((sum, c) => sum + c, 0n);
}

/**
 * Lines in the order they go to the ledger: pinned lines first, then FIFO
 * lines, each group in its given order. A FIFO line of the same key could
 * otherwise eat the batch a pinned line chose.
 */
export function ledgerOrder<T extends { batchId: string | null }>(
  lines: readonly T[],
): T[] {
  return [
    ...lines.filter((l) => l.batchId !== null),
    ...lines.filter((l) => l.batchId === null),
  ];
}

/** Reason `other` needs an explanation: the document note, `400`. */
export function assertNoteForOther(
  lines: readonly { reason: string }[],
  note: string | null | undefined,
): void {
  if (lines.some((l) => l.reason === 'other') && !note?.trim()) {
    throw new BadRequestException('A note is required for the reason "other"');
  }
}
