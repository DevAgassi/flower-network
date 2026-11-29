/** Pure helpers of the bouquet assembly screens. */

export const MAX_ASSEMBLY_QTY = 1000;
export const MAX_ASSEMBLY_LINES = 50;

/** Text of a bouquets input → whole number from 1 to the maximum, or null when it is not one (empty included). */
export function parseBouquets(text: string): number | null {
  const value = text.trim();
  if (!/^\d{1,4}$/.test(value)) return null;
  const qty = Number(value);
  return qty >= 1 && qty <= MAX_ASSEMBLY_QTY ? qty : null;
}

export interface ComponentTotal {
  variantId: string;
  sku: string;
  productName: string;
  qty: number;
}

/**
 * Total quantity per component variant over every kit of the assembly (a
 * component shared by two kits is summed), in order of first appearance.
 * `qty` of a component is already multiplied by the bouquets of its kit.
 */
export function summarizeComponents(
  items: readonly {
    components: readonly {
      variantId: string;
      sku: string;
      productName: string;
      qty: number;
    }[];
  }[],
): ComponentTotal[] {
  const totals = new Map<string, ComponentTotal>();
  for (const item of items) {
    for (const component of item.components) {
      const total = totals.get(component.variantId);
      if (total) total.qty += component.qty;
      else
        totals.set(component.variantId, {
          variantId: component.variantId,
          sku: component.sku,
          productName: component.productName,
          qty: component.qty,
        });
    }
  }
  return [...totals.values()];
}

/** Bouquets of an assembly, for the post confirmation. */
export function totalBouquets(items: readonly { qty: number }[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}
