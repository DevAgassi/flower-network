import { asc, eq } from 'drizzle-orm';
import {
  productVariants,
  variantComponents,
} from '../../catalog/catalog.schema.js';
import type { Database } from '../../database/database.module.js';
import { createAssemblyRequestSchema } from '../../inventory/assemblies.contract.js';
import { backdateStep } from '../backdate.js';
import { localTime } from './clock.js';
import type { DayInfo, SimContext } from './context.js';
import { readLocationStock } from './state.js';

const SECOND_MS = 1000;

export interface StockedKit {
  id: string;
  components: { variantId: string; qty: number }[];
}

/** Stocked kits with their recipes, in a stable order. Read once per run. */
export async function readStockedKits(db: Database): Promise<StockedKit[]> {
  const rows = await db
    .select({
      kitId: variantComponents.kitVariantId,
      variantId: variantComponents.componentVariantId,
      qty: variantComponents.qty,
    })
    .from(variantComponents)
    .innerJoin(
      productVariants,
      eq(productVariants.id, variantComponents.kitVariantId),
    )
    .where(eq(productVariants.kitType, 'stocked'))
    .orderBy(
      asc(variantComponents.kitVariantId),
      asc(variantComponents.position),
    );
  const kits = new Map<string, StockedKit>();
  for (const { kitId, ...component } of rows) {
    const kit = kits.get(kitId) ?? { id: kitId, components: [] };
    kit.components.push(component);
    kits.set(kitId, kit);
  }
  return [...kits.values()];
}

/**
 * How many bouquets of `kit` (at most `wanted`) the stock covers; the stock
 * is not changed.
 */
export function affordableBouquets(
  kit: StockedKit,
  stock: ReadonlyMap<string, number>,
  wanted: number,
): number {
  let n = wanted;
  for (const c of kit.components) {
    n = Math.min(n, Math.floor((stock.get(c.variantId) ?? 0) / c.qty));
  }
  return Math.max(0, n);
}

/**
 * Make-to-stock plan: for each kit in the given (stable) order whose shelf
 * stock is below its target, `target - shelf` bouquets as far as the
 * components allow. A working copy of the stock is lowered by each planned
 * kit, so shared components are counted once.
 */
export function planAssembly(
  kits: readonly StockedKit[],
  kitTargets: ReadonlyMap<string, number>,
  stock: ReadonlyMap<string, number>,
): { variantId: string; qty: number }[] {
  const left = new Map(stock);
  const items: { variantId: string; qty: number }[] = [];
  for (const kit of kits) {
    const missing = (kitTargets.get(kit.id) ?? 0) - (left.get(kit.id) ?? 0);
    if (missing <= 0) continue;
    const qty = affordableBouquets(kit, left, missing);
    if (!qty) continue;
    for (const c of kit.components) {
      left.set(c.variantId, (left.get(c.variantId) ?? 0) - c.qty * qty);
    }
    items.push({ variantId: kit.id, qty });
  }
  return items;
}

/**
 * Assemblies at 15:00 network local time (after the day's receipts and
 * transfers, which arrive by 14:00): every store tops each stocked kit up to
 * its target (`ctx.kitTargets`; a store assembles only the kits it has a target for), as far as the shelf holds the components
 * (planned from the stock in the database). Florists assemble; one document
 * per store per day, only when there is something to assemble. The bouquets
 * stay on the shelf for the counter to sell; unsold ones wilt with their
 * shortest-lived component.
 */
export async function runAssemblies(
  ctx: SimContext,
  day: DayInfo,
  kits: readonly StockedKit[],
): Promise<void> {
  if (!kits.length) return;
  const { db, master, services } = ctx;
  const at = localTime(ctx.timeZone, day.date, 15);
  let sequence = 0;
  for (const store of master.stores) {
    const stock = new Map(await readLocationStock(db, store.id));
    const items = planAssembly(
      kits,
      ctx.kitTargets.get(store.id) ?? new Map(),
      stock,
    );
    if (!items.length) continue;
    const actor = store.florists[day.index % store.florists.length];
    const created = await services.assemblies.create(
      actor,
      createAssemblyRequestSchema.parse({ locationId: store.id, items }),
    );
    await services.assemblies.post(actor, created.assembly.id);
    await backdateStep(db, {
      type: 'assembly',
      id: created.assembly.id,
      at: new Date(at.getTime() + sequence++ * SECOND_MS),
      columns: ['created_at', 'posted_at'],
      movementTypes: ['assembly_consume', 'assembly_produce'],
    });
    ctx.documents++;
  }
}
