import type { BatchShare } from './batch-plan.js';
import type { StockMovementLine } from './stock-plan.js';

/** One component of a kit's recipe: pieces per bouquet. */
export interface RecipeComponent {
  variantId: string;
  qty: number;
}

/** A line of an assembly: how many bouquets of one stocked kit to make. */
export interface AssemblyLine {
  variantId: string;
  qty: number;
}

/** Where each assembly line landed in the ledger call. */
export interface AssemblyLayout {
  /** Index of the `assembly_produce` line of the kit. */
  produce: number;
  /** Indexes of the `assembly_consume` lines, in recipe order. */
  components: number[];
}

export function assemblyNumber(n: number): string {
  return `AS-${n}`;
}

/**
 * The ledger lines of one assembly, all at one location: per assembly line,
 * one `assembly_consume` per recipe component (`recipe qty × bouquets`, FIFO)
 * followed by one `assembly_produce` of the kit, whose batch costs what the
 * consumed pieces cost (`costOfLines`). The kit's components never include a
 * kit (no nesting, CAT-06), so a produce line never feeds a consume line of
 * the same call. A kit without a recipe is a bug of the caller.
 */
export function assemblyLedgerLines(
  locationId: string,
  items: readonly AssemblyLine[],
  recipes: ReadonlyMap<string, readonly RecipeComponent[]>,
): { lines: StockMovementLine[]; layout: AssemblyLayout[] } {
  const lines: StockMovementLine[] = [];
  const layout = items.map((item): AssemblyLayout => {
    const recipe = recipes.get(item.variantId);
    if (!recipe?.length) {
      throw new Error(`No recipe for kit ${item.variantId}`);
    }
    const components = recipe.map((c) => {
      lines.push({
        locationId,
        variantId: c.variantId,
        type: 'assembly_consume',
        qty: -(c.qty * item.qty),
      });
      return lines.length - 1;
    });
    lines.push({
      locationId,
      variantId: item.variantId,
      type: 'assembly_produce',
      qty: item.qty,
      batch: { costOfLines: components },
    });
    return { produce: lines.length - 1, components };
  });
  return { lines, layout };
}

/** Minor units: the sum of `qty × unitCost` over the shares. */
export function sharesCost(shares: readonly BatchShare[]): bigint {
  return shares.reduce((sum, s) => sum + BigInt(s.qty) * s.unitCost, 0n);
}
