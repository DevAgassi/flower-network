import type { Shortage } from '#/server/failure';

export interface ShortageLine {
  key: string;
  /** Product name and SKU, or null when the variant is not on the document. */
  name: string | null;
  sku: string | null;
  /** Short id, to show when the variant is unknown. */
  id: string;
  available: number;
  requested: number;
}

/** Names each short variant from the document's lines; unknown ones keep an id prefix. */
export function nameShortages(
  shortages: readonly Shortage[],
  lines: readonly { variantId: string; sku: string; productName: string }[],
): ShortageLine[] {
  return shortages.map((shortage) => {
    const line = lines.find((l) => l.variantId === shortage.variantId);
    return {
      key: shortage.variantId,
      name: line?.productName ?? null,
      sku: line?.sku ?? null,
      id: shortage.variantId.slice(0, 8),
      available: shortage.available,
      requested: shortage.requested,
    };
  });
}
