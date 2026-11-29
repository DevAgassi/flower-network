import type { AuthenticatedUser } from '../../identity/authenticated-user.js';
import { createStockCountRequestSchema } from '../../inventory/stock-counts.contract.js';
import { backdateStep } from '../backdate.js';
import { localTime } from './clock.js';
import { chunk, type DayInfo, type SimContext } from './context.js';
import { planCount } from './plan.js';
import { readLocationStock } from './state.js';

const SECOND_MS = 1000;
/** A full warehouse count is entered as documents of this many lines. */
const FULL_COUNT_LINES = 500;
/** The last week keeps one count as a draft. */
const DRAFT_WINDOW_DAYS = 7;

/**
 * Stock counts at 21:00 network local time: every store on Sunday (a sample of 20-40
 * variants, up to 60 at volume) and every warehouse on the 1st of the month
 * (all variants in stock, 20:30). Posted by a florist or the admin; the first
 * store's count on the last Sunday stays a draft.
 */
export async function runCounts(ctx: SimContext, day: DayInfo): Promise<void> {
  const random = ctx.random.fork(`day${day.index}:counts`);
  const { db, master, services } = ctx;
  let sequence = 0;

  const count = async (
    locationId: string,
    actor: AuthenticatedUser,
    lines: { variantId: string; countedQty: number; reason?: string }[],
    at: Date,
    draft: boolean,
  ) => {
    const created = await services.counts.create(
      actor,
      createStockCountRequestSchema.parse({ locationId, items: lines }),
    );
    const id = created.count.id;
    const when = new Date(at.getTime() + sequence++ * SECOND_MS);
    if (draft) {
      await backdateStep(db, {
        type: 'stock_count',
        id,
        at: when,
        columns: ['created_at', 'counted_at'],
      });
    } else {
      await services.counts.post(actor, id);
      await backdateStep(db, {
        type: 'stock_count',
        id,
        at: when,
        columns: ['created_at', 'counted_at', 'posted_at'],
        movementTypes: ['count_adjustment'],
      });
    }
    ctx.documents++;
  };

  const entries = (stock: Map<string, number>) =>
    [...stock].map(([variantId, physicalQty]) => ({
      variantId,
      physicalQty,
      sortKey: ctx.variantById.get(variantId)?.sku,
    }));

  if (day.date.getUTCDate() === 1) {
    const at = localTime(ctx.timeZone, day.date, 20, 30);
    for (const warehouse of master.warehouses) {
      const stock = entries(await readLocationStock(db, warehouse.id));
      const lines = planCount(stock, random, stock.length);
      for (const part of chunk(lines, FULL_COUNT_LINES)) {
        await count(warehouse.id, master.admin, part, at, false);
      }
    }
  }

  if (day.weekday === 7) {
    const at = localTime(ctx.timeZone, day.date, 21);
    const volume = ctx.profile.name === 'volume';
    for (const [i, store] of master.stores.entries()) {
      const stock = entries(await readLocationStock(db, store.id));
      const lines = planCount(stock, random, random.int(20, volume ? 60 : 40));
      if (!lines.length) continue;
      const draft = i === 0 && day.daysLeft < DRAFT_WINDOW_DAYS;
      await count(
        store.id,
        store.florists[day.index % store.florists.length],
        lines,
        at,
        draft,
      );
    }
  }
}
