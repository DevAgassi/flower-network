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
const ASSEMBLY_CHANCE_PER_STORE = 0.8;
const MAX_KITS_PER_DOCUMENT = 3;
const MAX_BOUQUETS_PER_KIT = 4;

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
 * Assemblies at 15:00 network local time (after the day's receipts and transfers, which arrive by 14:00):
 * most stores put 1-3 stocked kits together, 1-4 bouquets each, as far as
 * the shelf holds the components (planned from the stock in the database,
 * shared components counted once). Florists assemble; one document per
 * store per day. The bouquets stay on the shelf: nothing sells them.
 */
export async function runAssemblies(
  ctx: SimContext,
  day: DayInfo,
  kits: readonly StockedKit[],
): Promise<void> {
  if (!kits.length) return;
  const random = ctx.random.fork(`day${day.index}:assemblies`);
  const { db, master, services } = ctx;
  const at = localTime(ctx.timeZone, day.date, 15);
  let sequence = 0;
  for (const store of master.stores) {
    if (!random.chance(ASSEMBLY_CHANCE_PER_STORE)) continue;
    const stock = new Map(await readLocationStock(db, store.id));
    const items: { variantId: string; qty: number }[] = [];
    const wantedKits = random.int(1, MAX_KITS_PER_DOCUMENT);
    // A random start in the stable list, so kits take turns.
    const start = random.int(0, kits.length - 1);
    for (let i = 0; i < kits.length && items.length < wantedKits; i++) {
      const kit = kits[(start + i) % kits.length];
      const qty = affordableBouquets(
        kit,
        stock,
        random.int(1, MAX_BOUQUETS_PER_KIT),
      );
      if (!qty) continue;
      for (const c of kit.components) {
        stock.set(c.variantId, (stock.get(c.variantId) ?? 0) - c.qty * qty);
      }
      items.push({ variantId: kit.id, qty });
    }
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
