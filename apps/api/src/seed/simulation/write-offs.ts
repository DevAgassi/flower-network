import type { AuthenticatedUser } from '../../identity/authenticated-user.js';
import { createWriteOffRequestSchema } from '../../inventory/write-offs.contract.js';
import { backdateStep } from '../backdate.js';
import { localTime } from './clock.js';
import { chunk, type DayInfo, type SimContext } from './context.js';
import type { StockableVariant } from '../seed-types.js';
import type { StockedKit } from './assemblies.js';
import { planWilting } from './plan.js';
import { readLocationStock, readOpenBatches } from './state.js';

const DAY_MS = 86_400_000;
const SECOND_MS = 1000;
const DAMAGED_CHANCE_PER_STORE = 0.05;

interface WriteOffLine {
  variantId: string;
  qty: number;
  reason: 'wilted' | 'damaged';
  batchId?: string;
}

/**
 * Shelf life per variant, plus per stocked kit: the shortest shelf life among
 * its perishable components (null when it has none).
 */
export function kitShelfLifeLookup(
  variantById: ReadonlyMap<string, Pick<StockableVariant, 'shelfLifeDays'>>,
  kits: readonly StockedKit[],
): (variantId: string) => number | null {
  const lives = new Map<string, number | null>();
  for (const [id, v] of variantById) lives.set(id, v.shelfLifeDays);
  for (const kit of kits) {
    const days = kit.components
      .map((c) => variantById.get(c.variantId)?.shelfLifeDays)
      .filter((n): n is number => typeof n === 'number');
    lives.set(kit.id, days.length ? Math.min(...days) : null);
  }
  return (variantId) => lives.get(variantId) ?? null;
}

/**
 * Write-offs at 20:00 network local time, one document per location per day (split by
 * `maxLinesPerDocument`): perishable batches that reached their shelf life as
 * `wilted`, pinned to the batch, and now and then 1-2 pieces of a durable
 * item as `damaged` (FIFO). Stores post as a florist, warehouses as the admin.
 * The open batches are read after the receipts and transfers of the day.
 */
export async function runWriteOffs(
  ctx: SimContext,
  day: DayInfo,
): Promise<void> {
  const random = ctx.random.fork(`day${day.index}:write-offs`);
  const { db, master, services } = ctx;
  const at = localTime(ctx.timeZone, day.date, 20);
  // A stocked kit lives as long as its shortest component, so the shortest
  // life among the variants bounds the kits too.
  const shelfLives = [...ctx.variantById.values()]
    .map((v) => v.shelfLifeDays)
    .filter((n): n is number => n !== null);
  const shortestShelfLife = shelfLives.length ? Math.min(...shelfLives) : null;

  const locations: { id: string; actor: AuthenticatedUser; store: boolean }[] =
    [
      ...master.warehouses.map((w) => ({
        id: w.id,
        actor: master.admin,
        store: false,
      })),
      ...master.stores.map((s) => ({
        id: s.id,
        actor: s.florists[day.index % s.florists.length],
        store: true,
      })),
    ];
  let sequence = 0;
  for (const location of locations) {
    const lines: WriteOffLine[] = [];
    if (shortestShelfLife !== null) {
      const batches = await readOpenBatches(
        db,
        location.id,
        new Date(at.getTime() - shortestShelfLife * DAY_MS),
      );
      lines.push(...planWilting(batches, ctx.shelfLifeOf, at));
    }
    if (location.store && random.chance(DAMAGED_CHANCE_PER_STORE)) {
      const stock = await readLocationStock(db, location.id);
      const candidates = [...stock]
        .flatMap(([variantId, qty]) => {
          const variant = ctx.variantById.get(variantId);
          return variant && !variant.perishable && qty >= 2
            ? [{ variantId, sku: variant.sku }]
            : [];
        })
        .sort((a, b) => a.sku.localeCompare(b.sku));
      if (candidates.length) {
        lines.push({
          variantId: random.pick(candidates).variantId,
          qty: random.int(1, 2),
          reason: 'damaged',
        });
      }
    }
    for (const part of chunk(lines, ctx.profile.maxLinesPerDocument)) {
      const created = await services.writeOffs.create(
        location.actor,
        createWriteOffRequestSchema.parse({
          locationId: location.id,
          items: part,
        }),
      );
      await services.writeOffs.post(location.actor, created.writeOff.id);
      await backdateStep(db, {
        type: 'write_off',
        id: created.writeOff.id,
        at: new Date(at.getTime() + sequence++ * SECOND_MS),
        columns: ['created_at', 'posted_at'],
        movementTypes: ['write_off'],
      });
      ctx.documents++;
    }
  }
}
