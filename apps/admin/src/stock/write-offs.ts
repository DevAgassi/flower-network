/** Pure helpers of the write-off screens. */

export const MAX_WRITE_OFF_QTY = 1_000_000;
export const MAX_WRITE_OFF_LINES = 500;

export const WRITE_OFF_REASONS = [
  'wilted',
  'damaged',
  'supplier_defect',
  'lost',
  'internal_use',
  'other',
] as const;

export type WriteOffReason = (typeof WRITE_OFF_REASONS)[number];

/** Text of a quantity input → whole number from 1 to the maximum, or null when it is not one (empty included). */
export function parseWriteOffQty(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,7}$/.test(value)) return null;
  const qty = Number(value);
  return qty >= 1 && qty <= MAX_WRITE_OFF_QTY ? qty : null;
}

/** "Other" on any line makes the document note required. */
export function noteRequired(reasons: readonly string[]): boolean {
  return reasons.includes('other');
}

/**
 * Indexes of lines that repeat an earlier `(variant, batch, reason)`: the API
 * refuses the same triple twice. A line without a batch is FIFO.
 */
export function duplicateLines(
  lines: readonly {
    variantId: string;
    batchId: string | null;
    reason: string;
  }[],
): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  lines.forEach((line, index) => {
    const key = `${line.variantId}/${line.batchId ?? ''}/${line.reason}`;
    if (seen.has(key)) duplicates.push(index);
    seen.add(key);
  });
  return duplicates;
}

/** Pieces and line count of a write-off, for the post confirmation. */
export function summarizeWriteOff(lines: readonly { qty: number }[]): {
  pieces: number;
  lines: number;
} {
  return {
    pieces: lines.reduce((sum, line) => sum + line.qty, 0),
    lines: lines.length,
  };
}
