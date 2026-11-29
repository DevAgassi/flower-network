import type { Shortage } from '#/server/failure';

export interface ShortageLine {
  key: string;
  /** Product name and SKU, or null when the variant is not on the document. */
  name: string | null;
  sku: string | null;
  /** Short id, to show when the variant (or batch) is unknown. */
  id: string;
  /** True for a pinned-batch shortage. */
  isBatch: boolean;
  /** ISO receipt date of the short batch, when the caller knows it. */
  receivedAt: string | null;
  available: number;
  requested: number;
}

/**
 * Names each short variant from the document's lines; unknown ones keep an id
 * prefix. A batch shortage is named from the line with the same `batchId`;
 * `batchDates` (batch id → ISO receipt date) adds the date when the caller has it.
 */
export function nameShortages(
  shortages: readonly Shortage[],
  lines: readonly {
    variantId: string;
    sku: string;
    productName: string;
    batchId?: string | null;
  }[],
  batchDates: Readonly<Record<string, string>> = {},
): ShortageLine[] {
  return shortages.map((shortage) => {
    const batchId = shortage.batchId;
    const line = batchId
      ? lines.find((l) => l.batchId === batchId)
      : lines.find((l) => l.variantId === shortage.variantId);
    const id = batchId ?? shortage.variantId ?? '';
    return {
      key: id,
      name: line?.productName ?? null,
      sku: line?.sku ?? null,
      id: id.slice(0, 8),
      isBatch: batchId !== undefined,
      receivedAt: (batchId && batchDates[batchId]) || null,
      available: shortage.available,
      requested: shortage.requested,
    };
  });
}
